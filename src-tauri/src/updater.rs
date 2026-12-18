//! Atualização automática do próprio aplicativo (tauri-plugin-updater) e
//! abertura do repositório público no navegador.
//!
//! O repositório é público, então o endpoint é o `latest.json` direto do
//! GitHub Releases (ver `plugins.updater` no tauri.conf.json), sem token:
//! quem garante a origem do instalador é a assinatura conferida com a
//! chave pública embutida, não o transporte.
//!
//! As notas exibidas vêm do texto da release publicada (API pública do
//! GitHub, tag da versão detectada), não do `notes` do `latest.json`:
//! esse campo carrega o texto genérico que o workflow grava ao criar o
//! draft, enquanto o texto da release é o que o mantenedor edita antes
//! de publicar. Falha nessa busca nunca aparece na tela — cai para as
//! notas do `latest.json` (ver `release_notes.rs`).
//!
//! Erros para a UI vão codificados (`err:<codigo>|<detalhe>`, ver
//! `error_code` do a50-protocol); o progresso vai como código estável
//! em `message` ("update-downloading", "update-installing",
//! "update-installed-restarting") para o frontend traduzir. Log em
//! arquivo segue em português (idioma único de diagnóstico).

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

use a50_protocol::UiErrorCode;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::{Update, UpdaterExt};

pub const REPOSITORY_URL: &str = "https://github.com/wyrdwrks/astro-a50-updater";

/// Notas da release: timeout curto e teto de bytes porque é um enfeite
/// do check silencioso da abertura — nunca pode atrasar nem quebrar a
/// detecção da atualização. O JSON da release (com a lista de arquivos)
/// fica bem abaixo do teto; passar dele vira fallback.
const RELEASE_NOTES_TIMEOUT: Duration = Duration::from_secs(5);
const RELEASE_NOTES_MAX_BYTES: u64 = 512 * 1024;

// ------------------------------------------------------------ DTOs IPC ---

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub version: String,
    pub body: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AppUpdateProgress {
    /// `null` quando o servidor não informa o tamanho do download:
    /// percentual inventado seria pior que nenhum.
    percent: Option<f64>,
    /// Código estável traduzido pelo frontend ("update-downloading",
    /// "update-downloading|<versão>", "update-installing",
    /// "update-installed-restarting") ou `err:<codigo>|<detalhe>`.
    message: String,
}

// --------------------------------------------------------------- estado ---

/// Atualização encontrada no check, aguardando o install: o plugin não
/// guarda esse objeto entre chamadas, então ele vive aqui.
#[derive(Default)]
pub struct PendingUpdate {
    update: Mutex<Option<Update>>,
    installing: AtomicBool,
}

impl PendingUpdate {
    /// Download/instalação em andamento (o polling do Estado pausa).
    pub(crate) fn is_installing(&self) -> bool {
        self.installing.load(Ordering::SeqCst)
    }
}

fn lock_pending(pending: &PendingUpdate) -> MutexGuard<'_, Option<Update>> {
    // Lock envenenado aqui só significaria um panic anterior segurando o
    // mutex; recuperar o conteúdo é melhor que travar o updater para sempre.
    pending
        .update
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn emit_progress(app: &AppHandle, percent: Option<f64>, message: impl Into<String>) {
    let _ = app.emit(
        "app-update-progress",
        AppUpdateProgress {
            percent,
            message: message.into(),
        },
    );
}

fn log(app: &AppHandle, line: &str) {
    if let Some(state) = app.try_state::<crate::AppState>() {
        state.logger.log(line);
    }
}

/// Busca o texto da release da versão detectada na API pública do
/// GitHub (sem token) e devolve as notas já limpas. Bloqueante: quem
/// chama roda em `spawn_blocking`. Qualquer erro aqui é só motivo de
/// fallback para as notas do `latest.json`, nunca erro visível.
fn fetch_release_notes(version: &str) -> Result<String, String> {
    let url = crate::release_notes::release_api_url(version)
        .ok_or_else(|| format!("versão fora do formato esperado: {version}"))?;
    let bytes = crate::http_get_bytes_with(
        &url,
        RELEASE_NOTES_MAX_BYTES,
        RELEASE_NOTES_TIMEOUT,
        Some("application/vnd.github+json"),
        "api.github.com",
    )
    .map_err(|e| e.to_string())?;
    crate::release_notes::parse_release_notes(&bytes)
        .ok_or_else(|| "release sem texto aproveitável".to_string())
}

/// Notas para a tela: texto da release quando a busca funciona, senão
/// as notas do `latest.json`. O motivo do fallback fica no log.
async fn release_notes(app: &AppHandle, version: &str, fallback: Option<&str>) -> Option<String> {
    let version = version.to_string();
    let fetched = tauri::async_runtime::spawn_blocking(move || fetch_release_notes(&version)).await;
    let release_notes = match fetched {
        Ok(Ok(notes)) => Some(notes),
        Ok(Err(e)) => {
            log(
                app,
                &format!("check_app_update: notas da release indisponíveis ({e}); usando as do latest.json"),
            );
            None
        }
        Err(e) => {
            log(
                app,
                &format!("check_app_update: busca das notas da release falhou ({e}); usando as do latest.json"),
            );
            None
        }
    };
    crate::release_notes::resolve_notes(release_notes, fallback)
}

// ------------------------------------------------------------- comandos ---

#[tauri::command]
pub async fn check_app_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<Option<AppUpdateInfo>, String> {
    // Erro vai codificado para a UI: quem decide o silêncio é o
    // frontend (check automático ao abrir ignora; o manual mostra).
    // Antes o backend engolia tudo em `Ok(None)` e o check manual
    // offline parecia "já está na versão mais recente".
    let updater = match app.updater() {
        Ok(updater) => updater,
        Err(e) => {
            log(
                &app,
                &format!("check_app_update: updater indisponível: {e}"),
            );
            return Err(UiErrorCode::UpdateCheckFailed.coded(&format!("updater indisponível: {e}")));
        }
    };
    match updater.check().await {
        Ok(Some(update)) => {
            // Notas do texto da release publicada; o `body` do
            // latest.json é só o fallback silencioso.
            let body = release_notes(&app, &update.version, update.body.as_deref()).await;
            let info = AppUpdateInfo {
                version: update.version.clone(),
                body,
            };
            log(
                &app,
                &format!("check_app_update: atualização {} disponível", info.version),
            );
            *lock_pending(&pending) = Some(update);
            Ok(Some(info))
        }
        Ok(None) => {
            *lock_pending(&pending) = None;
            Ok(None)
        }
        Err(e) => {
            log(
                &app,
                &format!("check_app_update: falha na verificação: {e}"),
            );
            Err(UiErrorCode::UpdateCheckFailed.coded(&e.to_string()))
        }
    }
}

#[tauri::command]
pub async fn install_app_update(
    app: AppHandle,
    pending: State<'_, PendingUpdate>,
) -> Result<bool, String> {
    if pending.installing.swap(true, Ordering::SeqCst) {
        let message =
            UiErrorCode::UpdateInstallFailed.coded("já existe uma atualização em andamento");
        emit_progress(&app, None, message.clone());
        return Err(message);
    }
    let result = install_pending(&app, &pending).await;
    pending.installing.store(false, Ordering::SeqCst);
    match result {
        Ok(()) => {
            emit_progress(&app, Some(100.0), "update-installed-restarting");
            // No Windows o instalador costuma encerrar o processo antes
            // de o download_and_install retornar; o restart cobre os
            // casos em que ele retorna.
            app.restart();
            #[allow(unreachable_code)]
            Ok(true)
        }
        Err(message) => {
            log(&app, &format!("install_app_update: {message}"));
            emit_progress(&app, None, message.clone());
            Err(message)
        }
    }
}

async fn install_pending(app: &AppHandle, pending: &PendingUpdate) -> Result<(), String> {
    // Sem pendente (install chamado sem check, ou o check silencioso da
    // abertura falhou), verifica de novo em vez de desistir. O take sai
    // do lock antes do await: segurar o guard durante a verificação
    // travaria um check concorrente.
    let pending_update = lock_pending(pending).take();
    let update = match pending_update {
        Some(update) => update,
        None => {
            let updater = app.updater().map_err(|e| {
                UiErrorCode::UpdateInstallFailed.coded(&format!("updater indisponível: {e}"))
            })?;
            match updater.check().await {
                Ok(Some(update)) => update,
                Ok(None) => {
                    return Err(UiErrorCode::NoPendingUpdate
                        .coded("nenhuma atualização disponível: já está na versão mais recente"))
                }
                Err(e) => {
                    return Err(UiErrorCode::UpdateCheckFailed
                        .coded(&format!("não consegui verificar atualizações: {e}")))
                }
            }
        }
    };

    log(
        app,
        &format!("install_app_update: baixando a versão {}", update.version),
    );
    emit_progress(app, None, format!("update-downloading|{}", update.version));

    let app_progress = app.clone();
    let mut downloaded: u64 = 0;
    let mut last_percent: i64 = -1;
    let result = update
        .download_and_install(
            move |chunk_length, content_length| {
                downloaded += chunk_length as u64;
                let percent = content_length
                    .filter(|total| *total > 0)
                    .map(|total| (downloaded as f64 * 100.0 / total as f64).min(100.0));
                // Só emite quando o percentual inteiro muda: os chunks são
                // pequenos e a UI não precisa de centenas de eventos.
                let bucket = percent.map(|p| p.floor() as i64).unwrap_or(-2);
                if bucket != last_percent {
                    last_percent = bucket;
                    // Percentual vai no campo próprio; a mensagem é
                    // só o código que o frontend traduz.
                    emit_progress(&app_progress, percent, "update-downloading");
                }
            },
            {
                let app_finish = app.clone();
                move || emit_progress(&app_finish, Some(100.0), "update-installing")
            },
        )
        .await;

    match result {
        Ok(()) => Ok(()),
        Err(e) => {
            // Devolve a pendente para a UI poder tentar de novo sem um
            // novo check (ex.: rede caiu no meio do download).
            let mut slot = lock_pending(pending);
            if slot.is_none() {
                *slot = Some(update);
            }
            Err(UiErrorCode::UpdateInstallFailed.coded(&format!("a atualização falhou: {e}")))
        }
    }
}

/// Abre a página da release da versão detectada (notas na íntegra
/// quando o texto trunca no Sobre). A URL é montada no Rust a partir
/// da versão validada — a UI só passa a versão, nunca um endereço.
#[tauri::command]
pub fn open_release_notes(app: AppHandle, version: String) -> Result<(), String> {
    let url = crate::release_notes::release_page_url(&version)
        .ok_or_else(|| UiErrorCode::OpenRepoFailed.coded("versão inválida para a release"))?;
    app.opener().open_url(url, None::<&str>).map_err(|e| {
        log(&app, &format!("open_release_notes: {e}"));
        UiErrorCode::OpenRepoFailed.coded(&e.to_string())
    })
}

#[tauri::command]
pub fn open_repository(app: AppHandle) -> Result<(), String> {
    // URL fixa no Rust: a UI não escolhe o destino, então este comando
    // não vira um abridor genérico de links.
    app.opener()
        .open_url(REPOSITORY_URL, None::<&str>)
        .map_err(|e| {
            log(&app, &format!("open_repository: {e}"));
            UiErrorCode::OpenRepoFailed.coded(&e.to_string())
        })
}
