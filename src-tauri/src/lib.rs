//! Backend Tauri 2 do Astro A50 Updater.
//!
//! Contrato IPC (serde camelCase): `read_state`, `list_packages`,
//! `read_live_state` (polling leve de 1 s), `parse_afw`
//! (guarda os bins p/ escrita), `start_write` (thread; emite
//! `write-progress`/`write-log`/`write-finished`), `fetch_latest_firmware`
//! (feed oficial do modelo, id "online"), `request_stop` (parada segura),
//! `check_app_update`/`install_app_update` (atualização do próprio app;
//! emite `app-update-progress`) e `open_repository` (ver `updater.rs`).
//! Component ids: "tx_mcu", "tx_radio", "rx_mcu", "rx_radio".
//! Package ids: "acc" (recuperação Gen 4 lida do ASTRO Command
//! Center instalado, ver `packages.rs`; só aparece se validar),
//! "online", "custom".
//!
//! Internacionalização: erro que chega à UI vai codificado
//! (`err:<codigo>|<detalhe técnico curto>`, ver `error_code` do
//! a50-protocol) e o frontend traduz o código; sucesso da gravação
//! vai `ok:write-complete|<componentes>`. Log em arquivo e linhas
//! do Registro (`write-log`) ficam em português de propósito:
//! idioma único de diagnóstico. `stage` do progresso é código
//! estável (preparing/preparing-dfu/initiate/transfer/finalize/
//! reset/done/stopped/failed).

mod logging;
mod packages;
mod release_notes;
mod transport;
mod updater;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use a50_protocol::{
    afw_error_code, read_live, read_versions, session::read_allowlist, session::write_allowlist,
    transport_open_error_code, validate_confirmation, validate_write_selection, write_components,
    Component, FirmwarePackage as ProtocolPackage, Model, Session, Targets, UiErrorCode,
    WriteConfig, WriteEvent,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use logging::FileLogger;
use transport::HidTransport;

// ------------------------------------------------------------ DTOs IPC ---

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceState {
    pub connected: bool,
    /// "mimas" | "europa" | null (não detectado).
    pub model: Option<String>,
    pub model_label: Option<String>,
    /// Gravação habilitada (Europa exige confirmação extra na UI).
    pub write_allowed: bool,
    pub base_main: Option<u32>,
    pub base_radio: Option<u32>,
    pub headset_main: Option<u32>,
    pub headset_radio: Option<u32>,
    /// Percentual da bateria, sempre em 0–100.
    pub battery: Option<u32>,
    /// `true` quando o headset está carregando na base.
    pub battery_charging: Option<bool>,
    /// Headset presente (encaixado ou ligado no sem fio), segundo o
    /// status da base — bateria/rádio cacheados não contam.
    pub headset_responding: bool,
    /// Encaixado na base / ligado, quando o modelo informa (Gen 4).
    pub headset_docked: Option<bool>,
    pub headset_on: Option<bool>,
    pub interface_info: Option<String>,
    pub error: Option<String>,
}

impl DeviceState {
    fn disconnected(error: String) -> Self {
        DeviceState {
            connected: false,
            model: None,
            model_label: None,
            write_allowed: false,
            base_main: None,
            base_radio: None,
            headset_main: None,
            headset_radio: None,
            battery: None,
            battery_charging: None,
            headset_responding: false,
            headset_docked: None,
            headset_on: None,
            interface_info: None,
            error: Some(error),
        }
    }
}

/// Polling leve: só o que muda com o aparelho parado.
/// Versões principais ficam da última leitura completa.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveState {
    pub connected: bool,
    /// Gravando firmware ou instalando atualização do app: a UI ignora
    /// (não é falha de leitura nem desconexão).
    pub busy: bool,
    pub model: Option<String>,
    pub model_label: Option<String>,
    pub write_allowed: bool,
    pub headset_radio: Option<u32>,
    pub battery: Option<u32>,
    pub battery_charging: Option<bool>,
    pub headset_responding: bool,
    pub headset_docked: Option<bool>,
    pub headset_on: Option<bool>,
    pub interface_info: Option<String>,
    pub error: Option<String>,
}

impl LiveState {
    fn busy() -> Self {
        LiveState {
            connected: false,
            busy: true,
            model: None,
            model_label: None,
            write_allowed: false,
            headset_radio: None,
            battery: None,
            battery_charging: None,
            headset_responding: false,
            headset_docked: None,
            headset_on: None,
            interface_info: None,
            error: None,
        }
    }

    fn disconnected(error: String, interface_info: Option<String>) -> Self {
        LiveState {
            connected: false,
            busy: false,
            model: None,
            model_label: None,
            write_allowed: false,
            headset_radio: None,
            battery: None,
            battery_charging: None,
            headset_responding: false,
            headset_docked: None,
            headset_on: None,
            interface_info,
            error: Some(error),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetsDto {
    pub tx_mcu: u32,
    pub tx_radio: u32,
    pub rx_mcu: u32,
    pub rx_radio: u32,
}

impl From<Targets> for TargetsDto {
    fn from(t: Targets) -> Self {
        TargetsDto {
            tx_mcu: t.tx_mcu,
            tx_radio: t.tx_radio,
            rx_mcu: t.rx_mcu,
            rx_radio: t.rx_radio,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirmwarePackageDto {
    pub id: String,
    pub label: String,
    /// "mimas" | "europa" — pacote nunca é oferecido ao outro modelo.
    pub model: String,
    pub targets: TargetsDto,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteRequest {
    pub package_id: String,
    pub components: Vec<String>,
    /// Confirmação extra do Europa (não testado), além da palavra.
    #[serde(default)]
    pub europa_acknowledged: bool,
    /// Palavra digitada na confirmação (GRAVAR/WRITE conforme o
    /// locale), validada no backend. `default` é só compatibilidade
    /// de formato: vazio nunca passa na validação.
    #[serde(default)]
    pub confirmation_word: String,
    /// Locale da UI ("pt-BR", "en", …); desconhecido = en/WRITE.
    #[serde(default)]
    pub locale: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteProgress {
    component: String,
    stage: String,
    percent: u8,
    chunk: usize,
    chunks: usize,
    message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteLog {
    line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct WriteFinished {
    success: bool,
    message: String,
    state: Option<DeviceState>,
}

// --------------------------------------------------------------- estado ---

pub struct AppState {
    custom_package: Mutex<Option<(String, ProtocolPackage)>>,
    online_package: Mutex<Option<(String, ProtocolPackage)>>,
    writing: AtomicBool,
    stop: Arc<AtomicBool>,
    /// Um acesso HID por vez: leitura (completa ou polling) e gravação
    /// nunca abrem o aparelho ao mesmo tempo.
    device_access: Arc<Mutex<()>>,
    /// Última assinatura logada do polling (sem spam a cada segundo).
    poll_log: Arc<Mutex<Option<String>>>,
    pub(crate) logger: Arc<FileLogger>,
}

// ------------------------------------------------------------- comandos ---

/// Presença do headset: no Gen 4 o status da base (0x54) manda —
/// bateria/rádio respondem com valor cacheado com ele desligado.
/// No Gen 3 a semântica do byte não foi validada, então vale o
/// comportamento anterior (respondeu bateria/rádio/versão).
fn headset_presence(
    model: Model,
    status: Option<a50_protocol::HeadsetStatus>,
    fallback_responding: bool,
) -> (bool, Option<bool>, Option<bool>) {
    match (model, status) {
        (Model::Mimas, Some(status)) => (status.present(), Some(status.docked), Some(status.on)),
        _ => (fallback_responding, None, None),
    }
}

fn read_state_blocking(logger: &FileLogger, device_access: &Mutex<()>) -> DeviceState {
    let _guard = device_access
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let transport = match HidTransport::open() {
        Ok(t) => t,
        Err(e) => {
            logger.log(&format!("read_state: {e}"));
            return DeviceState::disconnected(transport_open_error_code(&e).coded(&e.to_string()));
        }
    };
    let model = transport.model();
    let interface_info = a50_protocol::Transport::interface_info(&transport);
    let mut session = Session::new(transport, read_allowlist());
    let versions = read_versions(&mut session, Duration::from_secs(3), &mut |line| {
        logger.log(&line);
    });
    logger.log(&format!("read_state: {}", versions.summary()));
    if versions.any_ok {
        let (headset_responding, headset_docked, headset_on) = headset_presence(
            model,
            versions.headset_status,
            versions.headset_main.is_some()
                || versions.headset_radio.is_some()
                || versions.battery.is_some(),
        );
        // Desligado fora da base: bateria cacheada não é exibida.
        let battery = if headset_responding {
            versions.battery
        } else {
            None
        };
        DeviceState {
            connected: true,
            model: Some(model.id().to_string()),
            model_label: Some(model.label().to_string()),
            write_allowed: model.write_allowed(),
            base_main: versions.base_main,
            base_radio: versions.base_radio,
            headset_main: versions.headset_main,
            headset_radio: versions.headset_radio,
            battery: battery.map(|b| b.percent),
            battery_charging: battery.map(|b| b.charging),
            headset_responding,
            headset_docked,
            headset_on,
            interface_info,
            error: None,
        }
    } else {
        DeviceState {
            connected: false,
            model: None,
            model_label: None,
            write_allowed: false,
            base_main: None,
            base_radio: None,
            headset_main: None,
            headset_radio: None,
            battery: None,
            battery_charging: None,
            headset_responding: false,
            headset_docked: None,
            headset_on: None,
            interface_info,
            error: Some(UiErrorCode::DeviceNotFound.coded(
                "interface HID aberta, mas o aparelho não respondeu às leituras \
                 (base ligada? headset encaixado?)",
            )),
        }
    }
}

#[tauri::command]
async fn read_state(app: AppHandle) -> DeviceState {
    let state = app.state::<AppState>();
    let logger = state.logger.clone();
    let device_access = state.device_access.clone();
    tauri::async_runtime::spawn_blocking(move || read_state_blocking(&logger, &device_access))
        .await
        .unwrap_or_else(|e| {
            DeviceState::disconnected(
                UiErrorCode::Internal.coded(&format!("read_state falhou: {e}")),
            )
        })
}

// ------------------------------------------------------- polling leve ---

/// Timeout por comando do polling: curto para a cadência de 1 s não
/// virar fila quando o headset está desligado (a leitura completa usa
/// 3 s). Sem resposta nesse prazo conta como não respondendo; a UI
/// tolera falhas seguidas antes de marcar desconectado.
const POLL_TIMEOUT: Duration = Duration::from_millis(1200);

fn read_live_blocking(
    logger: &FileLogger,
    device_access: &Mutex<()>,
    poll_log: &Mutex<Option<String>>,
) -> LiveState {
    let _guard = device_access
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let live = match HidTransport::open() {
        Ok(transport) => {
            let model = transport.model();
            let interface_info = a50_protocol::Transport::interface_info(&transport);
            let mut session = Session::new(transport, read_allowlist());
            // Log detalhado só na transição (ver assinatura abaixo):
            // erro de comando a cada segundo encheria o arquivo.
            let mut lines: Vec<String> = Vec::new();
            let versions = read_live(&mut session, POLL_TIMEOUT, &mut |line| lines.push(line));
            if versions.any_ok {
                let (headset_responding, headset_docked, headset_on) = headset_presence(
                    model,
                    versions.headset_status,
                    versions.battery.is_some() || versions.headset_radio.is_some(),
                );
                let battery = if headset_responding {
                    versions.battery
                } else {
                    None
                };
                LiveState {
                    connected: true,
                    busy: false,
                    model: Some(model.id().to_string()),
                    model_label: Some(model.label().to_string()),
                    write_allowed: model.write_allowed(),
                    headset_radio: versions.headset_radio,
                    battery: battery.map(|b| b.percent),
                    battery_charging: battery.map(|b| b.charging),
                    headset_responding,
                    headset_docked,
                    headset_on,
                    interface_info,
                    error: None,
                }
            } else {
                for line in lines {
                    logger.log(&line);
                }
                LiveState::disconnected(
                    UiErrorCode::DeviceNotFound.coded(
                        "interface HID aberta, mas o aparelho não respondeu às leituras \
                         (base ligada? headset encaixado?)",
                    ),
                    interface_info,
                )
            }
        }
        Err(e) => {
            LiveState::disconnected(transport_open_error_code(&e).coded(&e.to_string()), None)
        }
    };
    // Uma linha por transição de estado, não uma por segundo.
    let signature = format!(
        "conectado={} modelo={} headset={} erro={}",
        live.connected,
        live.model.as_deref().unwrap_or("-"),
        live.headset_responding,
        live.error.as_deref().unwrap_or("-")
    );
    let mut last = poll_log
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if last.as_deref() != Some(signature.as_str()) {
        logger.log(&format!("polling: {signature}"));
        *last = Some(signature);
    }
    live
}

#[tauri::command]
async fn read_live_state(app: AppHandle) -> LiveState {
    // Nunca durante gravação de firmware nem download/instalação do
    // app: a mesma trava que separa os dois vale para o polling.
    let state = app.state::<AppState>();
    let installing = app
        .try_state::<updater::PendingUpdate>()
        .map(|pending| pending.is_installing())
        .unwrap_or(false);
    if state.writing.load(Ordering::SeqCst) || installing {
        return LiveState::busy();
    }
    let logger = state.logger.clone();
    let device_access = state.device_access.clone();
    let poll_log = state.poll_log.clone();
    tauri::async_runtime::spawn_blocking(move || {
        read_live_blocking(&logger, &device_access, &poll_log)
    })
    .await
    .unwrap_or_else(|e| {
        LiveState::disconnected(
            UiErrorCode::Internal.coded(&format!("read_live_state falhou: {e}")),
            None,
        )
    })
}

/// Pacotes oferecidos sem download: só o de recuperação do ACC
/// instalado (id "acc"), e só se o arquivo existir e validar
/// agora. Sem ACC, lista vazia — o frontend busca o online e/ou
/// explica o caminho manual. O label vai como o próprio id: quem
/// traduz é o frontend, pelo id.
#[tauri::command]
async fn list_packages(app: AppHandle) -> Vec<FirmwarePackageDto> {
    // IO + parse do .afw fora da thread da UI, como read_state.
    let logger = app.state::<AppState>().logger.clone();
    tauri::async_runtime::spawn_blocking(move || match packages::find_acc_package() {
        Ok(acc) => {
            for line in &acc.log_lines {
                logger.log(line);
            }
            vec![FirmwarePackageDto {
                id: packages::ACC_PACKAGE_ID.to_string(),
                label: packages::ACC_PACKAGE_ID.to_string(),
                model: acc.package.model.id().to_string(),
                targets: acc.package.targets.into(),
            }]
        }
        Err(e) => {
            logger.log(&format!("list_packages: sem pacote do ACC ({e})"));
            Vec::new()
        }
    })
    .await
    .unwrap_or_default()
}

/// Teto do .afw aceito (o real tem ~0,5 MB; o download online usa
/// o mesmo limite): acima disso é `afw-too-large`, sem parsear.
const MAX_AFW_BYTES: usize = packages::MAX_AFW_BYTES;

#[tauri::command]
async fn parse_afw(
    state: State<'_, AppState>,
    bytes: Vec<u8>,
    filename: String,
) -> Result<FirmwarePackageDto, String> {
    if bytes.len() > MAX_AFW_BYTES {
        return Err(UiErrorCode::AfwTooLarge.coded(&format!(
            "{filename}: {} bytes (limite {MAX_AFW_BYTES})",
            bytes.len()
        )));
    }
    let logger = state.logger.clone();
    let filename_for_parse = filename.clone();
    let parsed = tauri::async_runtime::spawn_blocking(move || {
        a50_protocol::parse_afw(&bytes, Some(&filename_for_parse))
    })
    .await
    .map_err(|e| UiErrorCode::Internal.coded(&format!("parse_afw falhou: {e}")))?
    .map_err(|e| {
        logger.log(&format!("parse_afw({filename}): {e}"));
        afw_error_code(&e).coded(&e.to_string())
    })?;

    let dto = FirmwarePackageDto {
        id: "custom".to_string(),
        label: format!("Personalizado ({filename})"),
        model: parsed.model.id().to_string(),
        targets: parsed.targets.into(),
    };
    logger.log(&format!(
        "parse_afw({filename}): ok — alvos tx_mcu={} tx_radio={} rx_mcu={} rx_radio={}",
        parsed.targets.tx_mcu,
        parsed.targets.tx_radio,
        parsed.targets.rx_mcu,
        parsed.targets.rx_radio
    ));
    if let Some(notes) = &parsed.notes {
        let first = notes.lines().next().unwrap_or("");
        logger.log(&format!("afw_notes.txt: {first}"));
    }
    *state
        .custom_package
        .lock()
        .map_err(|_| UiErrorCode::Internal.coded("estado interno envenenado"))? =
        Some((filename, parsed));
    Ok(dto)
}

fn feed_url(model: Model) -> String {
    format!(
        "https://update.astrogaming.com/devices/{}",
        model.feed_name()
    )
}

/// Falha de GET: quem chama decide o código da UI (feed × download
/// × notas da release, que nem chegam à tela). O texto é detalhe/log.
#[derive(Debug)]
#[allow(dead_code)] // ReadFailed só é construída no build Windows
pub(crate) enum HttpError {
    /// Sem conexão/resposta do serviço (inclui build sem rede).
    Unreachable(String),
    /// Respondeu, mas o corpo não pôde ser lido (ou passou do teto).
    ReadFailed(String),
}

impl std::fmt::Display for HttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            HttpError::Unreachable(m) | HttpError::ReadFailed(m) => write!(f, "{m}"),
        }
    }
}

/// GET do feed oficial de firmware: timeout folgado porque baixa o
/// `.afw` inteiro; erro nomeia o serviço no detalhe.
fn http_get_bytes(url: &str, max_bytes: u64) -> Result<Vec<u8>, HttpError> {
    http_get_bytes_with(
        url,
        max_bytes,
        Duration::from_secs(20),
        None,
        "update.astrogaming.com",
    )
}

#[cfg(not(windows))]
pub(crate) fn http_get_bytes_with(
    _url: &str,
    _max_bytes: u64,
    _timeout: Duration,
    _accept: Option<&str>,
    _service: &str,
) -> Result<Vec<u8>, HttpError> {
    Err(HttpError::Unreachable(
        "busca online disponível só no Windows".into(),
    ))
}

/// GET HTTPS com limite de bytes, timeout e `Accept` opcionais.
/// Compartilhado entre o feed de firmware e as notas da release do
/// GitHub (`updater.rs`, timeout curto para não atrasar o check).
#[cfg(windows)]
pub(crate) fn http_get_bytes_with(
    url: &str,
    max_bytes: u64,
    timeout: Duration,
    accept: Option<&str>,
    service: &str,
) -> Result<Vec<u8>, HttpError> {
    // Só native-tls (SChannel) compilado: sem selecionar o provider
    // (padrão do ureq é Rustls), a 1ª chamada HTTPS entra em panic.
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .tls_config(
            ureq::tls::TlsConfig::builder()
                .provider(ureq::tls::TlsProvider::NativeTls)
                .build(),
        )
        .timeout_global(Some(timeout))
        .build()
        .into();
    let mut request = agent.get(url).header("User-Agent", "astro-a50-updater");
    if let Some(accept) = accept {
        request = request.header("Accept", accept);
    }
    let mut resp = request
        .call()
        .map_err(|e| HttpError::Unreachable(format!("sem conexão com {service}: {e}")))?;
    resp.body_mut()
        .with_config()
        .limit(max_bytes)
        .read_to_vec()
        .map_err(|e| HttpError::ReadFailed(format!("falha lendo resposta de {url}: {e}")))
}

#[tauri::command]
async fn fetch_latest_firmware(
    state: State<'_, AppState>,
    model: String,
) -> Result<FirmwarePackageDto, String> {
    let model = match model.as_str() {
        "mimas" => Model::Mimas,
        "europa" => Model::Europa,
        other => return Err(UiErrorCode::Internal.coded(&format!("modelo desconhecido: {other}"))),
    };
    let logger = state.logger.clone();
    let (filename, parsed) = tauri::async_runtime::spawn_blocking(move || {
        let xml_bytes = http_get_bytes(&feed_url(model), 64 * 1024)
            .map_err(|e| UiErrorCode::FeedUnreachable.coded(&e.to_string()))?;
        let xml = String::from_utf8_lossy(&xml_bytes);
        let latest =
            a50_protocol::parse_update_xml(&xml).map_err(|e| UiErrorCode::FeedInvalid.coded(&e))?;
        logger.log(&format!(
            "feed oficial: {} (tm-{} tr-{} rm-{} rr-{})",
            latest.filename,
            latest.targets.tx_mcu,
            latest.targets.tx_radio,
            latest.targets.rx_mcu,
            latest.targets.rx_radio
        ));
        let afw_bytes = http_get_bytes(&latest.url, 4 * 1024 * 1024)
            .map_err(|e| UiErrorCode::DownloadFailed.coded(&e.to_string()))?;
        let parsed = a50_protocol::parse_afw(&afw_bytes, Some(&latest.filename))
            .map_err(|e| afw_error_code(&e).coded(&format!("o .afw baixado não validou: {e}")))?;
        if parsed.targets != latest.targets {
            return Err(
                UiErrorCode::FeedInvalid.coded("versões do .afw baixado divergem do nome no feed")
            );
        }
        if latest.model != model || parsed.model != model {
            return Err(UiErrorCode::PackageModelMismatch.coded(&format!(
                "o feed retornou um pacote que não é {}; abortando",
                model.codename()
            )));
        }
        parsed
            .bins
            .validate_sizes_for(model)
            .map_err(|e| afw_error_code(&e).coded(&e.to_string()))?;
        logger.log(&format!(
            "firmware atual baixado e validado: {} ({} bytes)",
            latest.filename,
            afw_bytes.len()
        ));
        Ok::<_, String>((latest.filename, parsed))
    })
    .await
    .map_err(|e| UiErrorCode::Internal.coded(&format!("fetch_latest_firmware falhou: {e}")))??;

    let dto = FirmwarePackageDto {
        id: "online".to_string(),
        label: "Atual (online)".to_string(),
        model: parsed.model.id().to_string(),
        targets: parsed.targets.into(),
    };
    *state
        .online_package
        .lock()
        .map_err(|_| UiErrorCode::Internal.coded("estado interno envenenado"))? =
        Some((filename, parsed));
    Ok(dto)
}

#[tauri::command]
fn request_stop(state: State<'_, AppState>) {
    state.stop.store(true, Ordering::SeqCst);
    state.logger.log("parada segura solicitada pelo usuário");
}

#[tauri::command]
fn start_write(
    app: AppHandle,
    state: State<'_, AppState>,
    request: WriteRequest,
) -> Result<(), String> {
    // Palavra de confirmação validada no backend antes de qualquer
    // outra trava: pt-BR exige GRAVAR, en (e locale desconhecido)
    // exige WRITE. Divergência não grava nada.
    if let Err(code) = validate_confirmation(&request.locale, &request.confirmation_word) {
        state.logger.log(&format!(
            "start_write recusado: palavra de confirmação divergente (locale={})",
            request.locale
        ));
        return Err(code.coded(&format!("locale={}", request.locale)));
    }
    // Componentes válidos, sem duplicados (a ordem fixa é do protocolo).
    let mut components: Vec<Component> = Vec::new();
    for id in &request.components {
        let component = Component::from_id(id).ok_or_else(|| {
            UiErrorCode::UnknownComponent.coded(&format!("componente desconhecido: {id}"))
        })?;
        if !components.contains(&component) {
            components.push(component);
        }
    }
    if components.is_empty() {
        return Err(UiErrorCode::NoComponents.coded("nenhum componente selecionado"));
    }
    let detected = HidTransport::detect_model();
    // Europa (Gen 3) não testado em hardware: exige confirmação extra.
    if detected == Some(Model::Europa) && !request.europa_acknowledged {
        return Err(UiErrorCode::EuropaNotAcknowledged.coded(
            "aparelho Europa (Gen 3): o suporte a este modelo não foi testado \
             em hardware real; confirme o aviso de risco para continuar",
        ));
    }

    // "acc": relê e revalida o arquivo do ACC instalado agora
    // (nunca cópia/cache nosso). Custom/online: já parseados.
    let (label, bins, package_model) = match request.package_id.as_str() {
        packages::ACC_PACKAGE_ID => {
            let acc = packages::find_acc_package().map_err(|e| {
                state
                    .logger
                    .log(&format!("start_write recusado (pacote do ACC): {e}"));
                e.code().coded(e.detail())
            })?;
            for line in &acc.log_lines {
                state.logger.log(line);
            }
            (
                format!(
                    "Recuperação (ASTRO Command Center) — {}",
                    packages::ACC_AFW_FILENAME
                ),
                acc.package.bins,
                acc.package.model,
            )
        }
        "custom" | "online" => {
            let slot = if request.package_id == "online" {
                &state.online_package
            } else {
                &state.custom_package
            };
            let guard = slot
                .lock()
                .map_err(|_| UiErrorCode::Internal.coded("estado interno envenenado"))?;
            let (filename, pkg) = guard.as_ref().ok_or_else(|| {
                UiErrorCode::InvalidPackage.coded("nenhum pacote .afw foi lido ainda para este id")
            })?;
            pkg.bins
                .validate_sizes_for(pkg.model)
                .map_err(|e| afw_error_code(&e).coded(&e.to_string()))?;
            (
                if request.package_id == "online" {
                    format!("Atual (online) — {filename}")
                } else {
                    format!("Personalizado ({filename})")
                },
                pkg.bins.clone(),
                pkg.model,
            )
        }
        id => {
            return Err(UiErrorCode::InvalidPackage.coded(&format!("pacote desconhecido: {id}")));
        }
    };

    // Trava modelo × pacote: nunca gravar pacote de um modelo no outro.
    if let Some(model) = detected {
        if model != package_model {
            return Err(UiErrorCode::PackageModelMismatch.coded(&format!(
                "pacote {} não pode ser gravado num aparelho {}: modelos diferentes",
                package_model.label(),
                model.label()
            )));
        }
    }
    let model = detected.unwrap_or(package_model);
    if model == Model::Europa {
        state.logger.log(
            "AVISO: gravação Europa (Gen 3) confirmada pelo usuário; suporte \
             não testado em hardware real",
        );
    }

    if state
        .writing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(UiErrorCode::WriteInProgress.coded("já existe uma gravação em andamento"));
    }
    state.stop.store(false, Ordering::SeqCst);

    let logger = state.logger.clone();
    let stop = state.stop.clone();
    // A flag `writing` é liberada pela thread ao terminar, via AppState.
    let app_for_thread = app.clone();
    std::thread::spawn(move || {
        run_write(app_for_thread, logger, stop, model, label, components, bins);
    });
    Ok(())
}

fn run_write(
    app: AppHandle,
    logger: Arc<FileLogger>,
    stop: Arc<AtomicBool>,
    model: Model,
    label: String,
    components: Vec<Component>,
    bins: a50_protocol::Bins,
) {
    // Espera uma leitura/polling em andamento terminar (no máximo o
    // timeout dela) e segura o aparelho até o fim da gravação.
    let device_access = app.state::<AppState>().device_access.clone();
    let _device_guard = device_access
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let emit_log = |app: &AppHandle, logger: &FileLogger, line: String| {
        logger.log(&line);
        let _ = app.emit("write-log", WriteLog { line });
    };

    emit_log(
        &app,
        &logger,
        format!(
            "Iniciando gravação do pacote {label}: {}",
            components
                .iter()
                .map(|c| c.code())
                .collect::<Vec<_>>()
                .join(", ")
        ),
    );
    if let Some(path) = &logger.path {
        emit_log(&app, &logger, format!("log em arquivo: {}", path.display()));
    }

    let finish = |app: &AppHandle, success: bool, message: String, state: Option<DeviceState>| {
        if let Some(app_state) = app.try_state::<AppState>() {
            app_state.writing.store(false, Ordering::SeqCst);
        }
        let _ = app.emit(
            "write-finished",
            WriteFinished {
                success,
                message,
                state,
            },
        );
    };

    let transport = match HidTransport::open() {
        Ok(t) => t,
        Err(e) => {
            // Registro/log em pt; destaque da UI codificado.
            let message = format!("não consegui abrir o aparelho: {e}");
            emit_log(&app, &logger, message.clone());
            finish(
                &app,
                false,
                transport_open_error_code(&e).coded(&message),
                None,
            );
            return;
        }
    };
    if let Some(info) = a50_protocol::Transport::interface_info(&transport) {
        emit_log(&app, &logger, format!("interface: {info}"));
    }
    if transport.model() != model {
        let message = format!(
            "o aparelho aberto é {}, mas o pacote é {}; abortando sem gravar",
            transport.model().label(),
            model.label()
        );
        emit_log(&app, &logger, message.clone());
        finish(
            &app,
            false,
            UiErrorCode::PackageModelMismatch.coded(&message),
            None,
        );
        return;
    }

    let mut session = Session::new(transport, write_allowlist(&components));

    // Presença revalidada no início da gravação (não só na seleção):
    // sem headset, só a base grava. A UI já esconde os componentes do
    // headset; isto é a defesa no backend. Europa não bloqueia (sinal
    // de presença não validado em hardware Gen 3).
    if model == Model::Mimas && components.iter().any(|c| c.is_headset()) {
        let live = read_live(&mut session, Duration::from_secs(2), &mut |line| {
            logger.log(&line);
        });
        let present = live.headset_status.map(|status| status.present());
        if let Err(message) = validate_write_selection(model, present, &components) {
            emit_log(&app, &logger, message.clone());
            finish(
                &app,
                false,
                UiErrorCode::HeadsetNotConnected.coded(&message),
                None,
            );
            return;
        }
    }

    let app_events = app.clone();
    let logger_events = logger.clone();
    let outcome = write_components(
        model,
        &mut session,
        &components,
        &bins,
        &stop,
        &WriteConfig::default(),
        &mut move |event| match event {
            WriteEvent::Log(line) => {
                logger_events.log(&line);
                let _ = app_events.emit("write-log", WriteLog { line });
            }
            WriteEvent::Progress {
                component,
                stage,
                percent,
                chunk,
                chunks,
                message,
            } => {
                let _ = app_events.emit(
                    "write-progress",
                    WriteProgress {
                        component: component.id().to_string(),
                        stage,
                        percent,
                        chunk,
                        chunks,
                        message,
                    },
                );
            }
        },
    );

    // Releitura final na mesma sessão (leituras estão na allowlist).
    emit_log(
        &app,
        &logger,
        "relendo o estado do aparelho após a gravação…".into(),
    );
    std::thread::sleep(Duration::from_secs(2));
    let mut final_state = None;
    for attempt in 1..=5 {
        let versions = read_versions(&mut session, Duration::from_secs(3), &mut |line| {
            logger.log(&line);
        });
        emit_log(
            &app,
            &logger,
            format!(
                "estado após gravação (tentativa {attempt}): {}",
                versions.summary()
            ),
        );
        if versions.any_ok {
            let (headset_responding, headset_docked, headset_on) = headset_presence(
                model,
                versions.headset_status,
                versions.headset_main.is_some()
                    || versions.headset_radio.is_some()
                    || versions.battery.is_some(),
            );
            let battery = if headset_responding {
                versions.battery
            } else {
                None
            };
            final_state = Some(DeviceState {
                connected: true,
                model: Some(model.id().to_string()),
                model_label: Some(model.label().to_string()),
                write_allowed: model.write_allowed(),
                base_main: versions.base_main,
                base_radio: versions.base_radio,
                headset_main: versions.headset_main,
                headset_radio: versions.headset_radio,
                battery: battery.map(|b| b.percent),
                battery_charging: battery.map(|b| b.charging),
                headset_responding,
                headset_docked,
                headset_on,
                interface_info: a50_protocol::Transport::interface_info(&session.transport),
                error: None,
            });
            break;
        }
        std::thread::sleep(Duration::from_secs(2));
    }

    // Texto completo em pt só para o Registro/log; o destaque da UI
    // vai codificado (err:<codigo>|<detalhe> ou ok:write-complete).
    let log_message = match &final_state {
        Some(s) => format!(
            "{} Estado agora: base {}.{} | headset {}.{}",
            outcome.message,
            s.base_main.map(|v| v.to_string()).unwrap_or("?".into()),
            s.base_radio.map(|v| v.to_string()).unwrap_or("?".into()),
            s.headset_main.map(|v| v.to_string()).unwrap_or("?".into()),
            s.headset_radio.map(|v| v.to_string()).unwrap_or("?".into()),
        ),
        None => format!(
            "{} Não consegui reler o estado depois (aparelho ainda reiniciando?); \
             use \"Ler estado\" em alguns segundos.",
            outcome.message
        ),
    };
    emit_log(&app, &logger, log_message);
    let ui_message = if outcome.success {
        let completed = outcome
            .completed
            .iter()
            .map(|c| c.code())
            .collect::<Vec<_>>()
            .join(",");
        if final_state.is_some() {
            format!("ok:write-complete|{completed}")
        } else {
            format!("ok:write-complete|{completed};final-state-unread")
        }
    } else {
        let code = outcome.error_code.unwrap_or(UiErrorCode::WriteFailed);
        if final_state.is_some() {
            code.coded(&outcome.message)
        } else {
            code.coded(&format!("{};final-state-unread", outcome.message))
        }
    };
    finish(&app, outcome.success, ui_message, final_state);
}

// ----------------------------------------------------------------- run ---

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .manage(updater::PendingUpdate::default())
        .setup(|app| {
            let mut dirs: Vec<std::path::PathBuf> = Vec::new();
            if let Ok(dir) = app.path().app_log_dir() {
                dirs.push(dir);
            }
            if let Ok(exe) = std::env::current_exe() {
                if let Some(parent) = exe.parent() {
                    dirs.push(parent.join("logs"));
                }
            }
            dirs.push(std::env::temp_dir().join("astro-a50-updater-logs"));
            let logger = Arc::new(FileLogger::new(dirs));
            if let Some(path) = &logger.path {
                logger.log(&format!("log em arquivo: {}", path.display()));
            }
            app.manage(AppState {
                custom_package: Mutex::new(None),
                online_package: Mutex::new(None),
                writing: AtomicBool::new(false),
                stop: Arc::new(AtomicBool::new(false)),
                device_access: Arc::new(Mutex::new(())),
                poll_log: Arc::new(Mutex::new(None)),
                logger,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            read_state,
            read_live_state,
            list_packages,
            parse_afw,
            fetch_latest_firmware,
            start_write,
            request_stop,
            updater::check_app_update,
            updater::install_app_update,
            updater::open_repository,
            updater::open_release_notes
        ])
        .run(tauri::generate_context!())
        .expect("erro ao executar o Astro A50 Updater");
}
