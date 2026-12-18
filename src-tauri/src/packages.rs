//! Pacote de recuperação do Gen 4 (Mimas) lido do ASTRO Command
//! Center clássico já instalado na máquina do usuário — nenhum
//! firmware é embutido, copiado ou cacheado por este app.
//!
//! O ACC instala em `assets\forced_fw\` o `.afw` oficial de
//! recuperação ([`ACC_AFW_FILENAME`]). Este módulo localiza esse
//! arquivo (caminhos padrão de instalação e, no Windows, o registro
//! de desinstalação), lê os bytes na hora — na listagem e de novo na
//! gravação — e só oferece o pacote (id `"acc"`) se ele validar por
//! inteiro: parse do `.afw`, modelo Mimas, versões-alvo, tamanhos
//! exatos dos bins e SHA-256 de cada bin igual ao do pacote oficial
//! conhecido (só os hashes ficam no código, nunca os bins).
//! Divergência em qualquer ponto = pacote não oferecido / gravação
//! recusada sem enviar nada.
//!
//! Sem ACC instalado (ou sem o arquivo), não há pacote `"acc"`:
//! restam o pacote online (feed oficial) e um `.afw` próprio do
//! usuário. Cache local do pacote online não existe de propósito.

use std::fmt;
use std::path::{Path, PathBuf};

use a50_protocol::{parse_afw, FirmwarePackage, Model, Targets, UiErrorCode, WRITE_ORDER};
use sha2::{Digest, Sha256};

/// Id IPC do pacote de recuperação vindo do ACC instalado.
pub const ACC_PACKAGE_ID: &str = "acc";

/// `.afw` de recuperação (forced_fw) que o ACC clássico instala.
/// Só Gen 4 (Mimas): não existe equivalente para o Europa aqui.
pub const ACC_AFW_FILENAME: &str = "mimas_190705151435_tm-35155_tr-43_rm-34843_rr-43.afw";

/// Teto do `.afw` aceito (o real tem ~0,5 MB; o download online e o
/// arquivo próprio usam o mesmo limite).
pub const MAX_AFW_BYTES: usize = 4 * 1024 * 1024;

/// Versões-alvo do pacote de recuperação; o parse já cruza com o
/// nome do arquivo, isto fixa o pacote esperado mesmo assim.
const ACC_TARGETS: Targets = Targets {
    tx_mcu: 35155,
    tx_radio: 43,
    rx_mcu: 34843,
    rx_radio: 43,
};

/// SHA-256 de cada bin do pacote oficial, na ordem de WRITE_ORDER.
/// Hash não é firmware: é a impressão digital que permite conferir
/// o arquivo do ACC sem distribuir cópia nenhuma dele.
const ACC_BIN_SHA256: [&str; 4] = [
    // TX_MCU mimastx_v35155
    "a95d94ec9ef3737cedb9e100555d2105aaa58d91c52f3c6d103bd09ae4d863bf",
    // TX_RADIO avneratx_v43
    "d1fc02b51000e8cda6b731fa4e192c448284bf9863d9660d46075cb7be282e06",
    // RX_MCU mimasrx_v34843
    "9f0f2f871f013db5b927e9aca17f36c8165efbbebf9099e01f17fb0c1d9f05d9",
    // RX_RADIO avnerarx_v43
    "3a7bb1ee3bb2440acf99f07dff17de42dd7123995d56e3372807f901e7e030f5",
];

/// Pacote do ACC localizado, lido e validado neste instante.
/// Origem (caminho) e SHA-256 do `.afw` vivem só em `log_lines`:
/// é o único lugar que os consome (log/Registro), então não há
/// campos separados duplicando a mesma informação.
#[derive(Debug)]
pub struct AccPackage {
    pub package: FirmwarePackage,
    /// Linhas de diagnóstico (origem + hashes) p/ log/Registro.
    pub log_lines: Vec<String>,
}

/// Por que não há pacote `"acc"` utilizável agora. O código vai à UI
/// (frontend traduz); o detalhe é diagnóstico em português.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccError {
    /// Nenhum candidato existia (ACC ausente ou sem o forced_fw).
    NotFound(String),
    /// Algum candidato existia, mas nenhum validou.
    Invalid(String),
}

impl AccError {
    pub fn code(&self) -> UiErrorCode {
        match self {
            AccError::NotFound(_) => UiErrorCode::AccPackageNotFound,
            AccError::Invalid(_) => UiErrorCode::AccPackageInvalid,
        }
    }

    pub fn detail(&self) -> &str {
        match self {
            AccError::NotFound(d) | AccError::Invalid(d) => d,
        }
    }
}

impl fmt::Display for AccError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.detail())
    }
}

impl std::error::Error for AccError {}

/// Localiza, lê e valida o pacote de recuperação do ACC instalado.
/// Chamado na listagem e de novo na gravação: nunca reaproveita
/// bytes de uma chamada anterior.
pub fn find_acc_package() -> Result<AccPackage, AccError> {
    find_in_candidates(&candidate_paths(), &ACC_BIN_SHA256)
}

/// Candidatos em ordem de preferência: instalação padrão primeiro,
/// depois o que o registro de desinstalação indicar (instalação em
/// pasta customizada). Sem duplicados.
fn candidate_paths() -> Vec<PathBuf> {
    let mut paths = default_candidate_paths();
    for path in registry_candidate_paths() {
        push_unique(&mut paths, path);
    }
    paths
}

fn push_unique(paths: &mut Vec<PathBuf>, path: PathBuf) {
    // Windows não distingue maiúsculas no caminho; comparar assim
    // evita reler o mesmo arquivo vindo de duas fontes.
    let key = path.to_string_lossy().to_lowercase();
    if !paths
        .iter()
        .any(|p| p.to_string_lossy().to_lowercase() == key)
    {
        paths.push(path);
    }
}

/// `<Program Files (x86)|Program Files>\Astro Gaming\ASTRO Command
/// Center\assets\forced_fw\<arquivo>`, a partir das variáveis de
/// ambiente do Windows (a unidade nem sempre é C:).
fn default_candidate_paths() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for var in ["ProgramFiles(x86)", "ProgramFiles", "ProgramW6432"] {
        if let Some(value) = std::env::var_os(var) {
            if !value.is_empty() {
                push_unique(&mut roots, PathBuf::from(value));
            }
        }
    }
    if roots.is_empty() {
        // Fora do Windows (ou ambiente quebrado): os caminhos
        // canônicos simplesmente não existem e nada é oferecido.
        roots.push(PathBuf::from(r"C:\Program Files (x86)"));
        roots.push(PathBuf::from(r"C:\Program Files"));
    }
    roots.iter().map(|root| acc_afw_under(root)).collect()
}

/// Caminho do `.afw` a partir da raiz de Program Files.
fn acc_afw_under(program_files: &Path) -> PathBuf {
    program_files
        .join("Astro Gaming")
        .join("ASTRO Command Center")
        .join("assets")
        .join("forced_fw")
        .join(ACC_AFW_FILENAME)
}

/// Caminho do `.afw` a partir da pasta de instalação do ACC
/// (o que o registro guarda em InstallLocation).
#[cfg(any(windows, test))]
fn acc_afw_in_install_dir(install_dir: &Path) -> PathBuf {
    install_dir
        .join("assets")
        .join("forced_fw")
        .join(ACC_AFW_FILENAME)
}

/// Registro de desinstalação do Windows: entradas cujo DisplayName
/// é o ASTRO Command Center, nas visões 32 e 64 bits de HKLM e
/// HKCU (o ACC clássico é 32 bits: a entrada dele mora na visão
/// WOW64). Só leitura; qualquer falha vira "sem candidato extra".
#[cfg(windows)]
fn registry_candidate_paths() -> Vec<PathBuf> {
    use winreg::enums::{KEY_READ, KEY_WOW64_32KEY, KEY_WOW64_64KEY};
    use winreg::{HKCU, HKLM};

    const UNINSTALL: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall";
    let mut paths = Vec::new();
    for hive in [HKLM, HKCU] {
        for view in [KEY_WOW64_32KEY, KEY_WOW64_64KEY] {
            let Ok(uninstall) = hive.open_subkey_with_flags(UNINSTALL, KEY_READ | view) else {
                continue;
            };
            for name in uninstall.enum_keys().filter_map(Result::ok) {
                let Ok(entry) = uninstall.open_subkey_with_flags(&name, KEY_READ | view) else {
                    continue;
                };
                if !is_acc_display_name(&registry_string(&entry, "DisplayName")) {
                    continue;
                }
                if let Some(dir) = install_dir_from_entry(&entry) {
                    push_unique(&mut paths, acc_afw_in_install_dir(&dir));
                }
            }
        }
    }
    paths
}

#[cfg(not(windows))]
fn registry_candidate_paths() -> Vec<PathBuf> {
    Vec::new()
}

/// É a entrada do ASTRO Command Center? (não confundir com outros
/// produtos Astro/Logitech que também registram desinstalação).
#[cfg(windows)]
fn is_acc_display_name(display_name: &str) -> bool {
    let name = display_name.to_lowercase();
    name.contains("astro") && name.contains("command center")
}

#[cfg(windows)]
fn registry_string(entry: &winreg::RegKey, value: &str) -> String {
    entry.get_value::<String, _>(value).unwrap_or_default()
}

/// Pasta de instalação da entrada: InstallLocation; sem ele, a
/// pasta do executável de DisplayIcon/UninstallString.
#[cfg(windows)]
fn install_dir_from_entry(entry: &winreg::RegKey) -> Option<PathBuf> {
    let location = registry_string(entry, "InstallLocation");
    let location = location.trim().trim_matches('"').trim();
    if !location.is_empty() {
        return Some(PathBuf::from(location));
    }
    for value in ["DisplayIcon", "UninstallString"] {
        if let Some(dir) = exe_parent_dir(&registry_string(entry, value)) {
            return Some(dir);
        }
    }
    None
}

/// `"C:\...\ASTRO Command Center.exe",0` → pasta do executável.
#[cfg(windows)]
fn exe_parent_dir(raw: &str) -> Option<PathBuf> {
    let raw = raw.trim();
    let exe = if let Some(rest) = raw.strip_prefix('"') {
        rest.split('"').next().unwrap_or("")
    } else {
        // Sem aspas: corta no índice do ícone (",0") ou em espaço.
        raw.split([',', ' ']).next().unwrap_or("")
    };
    let exe = exe.trim();
    if exe.is_empty() {
        return None;
    }
    Path::new(exe).parent().map(Path::to_path_buf)
}

/// Tenta cada candidato: o primeiro que existir e validar vence.
/// Candidato existente mas inválido não esconde um válido depois
/// dele; se nenhum validar, o erro distingue "não achei" de
/// "achei, mas não validou".
fn find_in_candidates(
    candidates: &[PathBuf],
    expected_bin_sha256: &[&str; 4],
) -> Result<AccPackage, AccError> {
    let mut invalid: Vec<String> = Vec::new();
    for path in candidates {
        match read_and_validate(path, expected_bin_sha256) {
            Ok(package) => return Ok(package),
            Err(AccError::NotFound(_)) => {}
            Err(AccError::Invalid(detail)) => invalid.push(detail),
        }
    }
    if invalid.is_empty() {
        Err(AccError::NotFound(format!(
            "pacote de recuperação do ASTRO Command Center não localizado \
             ({ACC_AFW_FILENAME} em assets\\forced_fw da instalação do ACC)"
        )))
    } else {
        Err(AccError::Invalid(format!(
            "pacote de recuperação do ASTRO Command Center localizado, \
             mas não validou: {}",
            invalid.join("; ")
        )))
    }
}

/// Lê um candidato e valida tudo. Arquivo ausente é `NotFound`
/// (segue para o próximo); qualquer outro problema é `Invalid`.
fn read_and_validate(path: &Path, expected_bin_sha256: &[&str; 4]) -> Result<AccPackage, AccError> {
    let invalid = |detail: String| AccError::Invalid(format!("{}: {detail}", path.display()));
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_file() => {
            if meta.len() > MAX_AFW_BYTES as u64 {
                return Err(invalid(format!(
                    "{} bytes (limite {MAX_AFW_BYTES}); não é o .afw esperado",
                    meta.len()
                )));
            }
        }
        Ok(_) => return Err(invalid("não é um arquivo".into())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Err(AccError::NotFound(format!("{} não existe", path.display())));
        }
        Err(e) => return Err(invalid(format!("não consegui acessar: {e}"))),
    }
    let bytes = std::fs::read(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AccError::NotFound(format!("{} sumiu durante a leitura", path.display()))
        } else {
            invalid(format!("não consegui ler: {e}"))
        }
    })?;
    validate_acc_bytes(path, &bytes, expected_bin_sha256)
}

/// Validação completa dos bytes lidos: tamanho, parse, modelo,
/// versões, tamanhos dos bins e SHA-256 de cada bin.
fn validate_acc_bytes(
    path: &Path,
    bytes: &[u8],
    expected_bin_sha256: &[&str; 4],
) -> Result<AccPackage, AccError> {
    let invalid = |detail: String| AccError::Invalid(format!("{}: {detail}", path.display()));
    if bytes.len() > MAX_AFW_BYTES {
        return Err(invalid(format!(
            "{} bytes (limite {MAX_AFW_BYTES}); não é o .afw esperado",
            bytes.len()
        )));
    }
    let afw_sha256 = format!("{:x}", Sha256::digest(bytes));
    let package = parse_afw(bytes, Some(ACC_AFW_FILENAME))
        .map_err(|e| invalid(format!("parse do .afw falhou: {e}")))?;
    if package.model != Model::Mimas {
        return Err(invalid(format!(
            "pacote é do modelo {}, esperado {} (Gen 4)",
            package.model.label(),
            Model::Mimas.label()
        )));
    }
    if package.targets != ACC_TARGETS {
        return Err(invalid(format!(
            "versões-alvo tm-{} tr-{} rm-{} rr-{} divergem do pacote de \
             recuperação tm-{} tr-{} rm-{} rr-{}",
            package.targets.tx_mcu,
            package.targets.tx_radio,
            package.targets.rx_mcu,
            package.targets.rx_radio,
            ACC_TARGETS.tx_mcu,
            ACC_TARGETS.tx_radio,
            ACC_TARGETS.rx_mcu,
            ACC_TARGETS.rx_radio
        )));
    }
    package
        .bins
        .validate_sizes_for(Model::Mimas)
        .map_err(|e| invalid(e.to_string()))?;

    let mut log_lines = vec![
        format!(
            "pacote de recuperação lido do ASTRO Command Center instalado: {}",
            path.display()
        ),
        format!("SHA-256 do .afw: {afw_sha256} ({} bytes)", bytes.len()),
    ];
    for (i, component) in WRITE_ORDER.iter().enumerate() {
        let data = package.bins.get(*component);
        let digest = format!("{:x}", Sha256::digest(data));
        if digest != expected_bin_sha256[i] {
            return Err(invalid(format!(
                "SHA-256 do bin {} diverge do pacote oficial conhecido \
                 ({digest}); abortando sem enviar nada",
                component.code()
            )));
        }
        log_lines.push(format!(
            "SHA-256 ok: {} ({} bytes)",
            component.code(),
            data.len()
        ));
    }

    Ok(AccPackage { package, log_lines })
}

#[cfg(test)]
mod tests {
    use super::*;
    use a50_protocol::afw::crc32;
    use a50_protocol::Component;

    /// `.afw` sintético (ZIP/AG com entradas stored) gerado no
    /// teste: nenhum binário Astro entra no repositório. Bins com
    /// tamanhos exatos do modelo e conteúdo determinístico.
    fn synthetic_afw(model: Model) -> (Vec<u8>, Vec<(Component, Vec<u8>)>) {
        let versions = [
            (Component::TxMcu, 35155),
            (Component::TxRadio, 43),
            (Component::RxMcu, 34843),
            (Component::RxRadio, 43),
        ];
        let mut bins = Vec::new();
        let mut entries: Vec<(String, Vec<u8>)> = Vec::new();
        for (i, (component, version)) in versions.iter().enumerate() {
            let size = component.expected_size_for(model);
            let data: Vec<u8> = (0..size).map(|n| ((n + i * 37) % 251) as u8).collect();
            entries.push((
                format!(
                    "{}_v{version}_sintetico.bin",
                    component.bin_prefix_for(model)
                ),
                data.clone(),
            ));
            bins.push((*component, data));
        }
        entries.push(("afw_notes.txt".into(), b"sintetico\n".to_vec()));

        let mut zip = Vec::new();
        let mut central = Vec::new();
        for (index, (name, data)) in entries.iter().enumerate() {
            let offset = zip.len();
            let crc = crc32(data);
            // Header local: só o primeiro troca PK por AG, como o ACC.
            zip.extend_from_slice(if index == 0 {
                b"AG\x03\x04"
            } else {
                b"PK\x03\x04"
            });
            zip.extend_from_slice(&20u16.to_le_bytes()); // versão
            zip.extend_from_slice(&0u16.to_le_bytes()); // flags
            zip.extend_from_slice(&0u16.to_le_bytes()); // método stored
            zip.extend_from_slice(&0u32.to_le_bytes()); // hora/data
            zip.extend_from_slice(&crc.to_le_bytes());
            zip.extend_from_slice(&(data.len() as u32).to_le_bytes());
            zip.extend_from_slice(&(data.len() as u32).to_le_bytes());
            zip.extend_from_slice(&(name.len() as u16).to_le_bytes());
            zip.extend_from_slice(&0u16.to_le_bytes()); // extra
            zip.extend_from_slice(name.as_bytes());
            zip.extend_from_slice(data);

            central.extend_from_slice(b"PK\x01\x02");
            central.extend_from_slice(&20u16.to_le_bytes()); // feita por
            central.extend_from_slice(&20u16.to_le_bytes()); // necessária
            central.extend_from_slice(&0u16.to_le_bytes()); // flags
            central.extend_from_slice(&0u16.to_le_bytes()); // método
            central.extend_from_slice(&0u32.to_le_bytes()); // hora/data
            central.extend_from_slice(&crc.to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(data.len() as u32).to_le_bytes());
            central.extend_from_slice(&(name.len() as u16).to_le_bytes());
            central.extend_from_slice(&0u16.to_le_bytes()); // extra
            central.extend_from_slice(&0u16.to_le_bytes()); // comentário
            central.extend_from_slice(&0u16.to_le_bytes()); // disco
            central.extend_from_slice(&0u16.to_le_bytes()); // attrs internos
            central.extend_from_slice(&0u32.to_le_bytes()); // attrs externos
            central.extend_from_slice(&(offset as u32).to_le_bytes());
            central.extend_from_slice(name.as_bytes());
        }
        let central_offset = zip.len();
        zip.extend_from_slice(&central);
        zip.extend_from_slice(b"PK\x05\x06");
        zip.extend_from_slice(&0u16.to_le_bytes()); // disco
        zip.extend_from_slice(&0u16.to_le_bytes()); // disco do central
        zip.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        zip.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        zip.extend_from_slice(&(central.len() as u32).to_le_bytes());
        zip.extend_from_slice(&(central_offset as u32).to_le_bytes());
        zip.extend_from_slice(&0u16.to_le_bytes()); // comentário
        (zip, bins)
    }

    fn hashes_of(bins: &[(Component, Vec<u8>)]) -> [String; 4] {
        WRITE_ORDER.map(|component| {
            let data = &bins.iter().find(|(c, _)| *c == component).unwrap().1;
            format!("{:x}", Sha256::digest(data))
        })
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("astro-a50-acc-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn caminho_padrao_a_partir_de_program_files() {
        let path = acc_afw_under(Path::new(r"C:\Program Files (x86)"));
        assert_eq!(
            path,
            PathBuf::from(r"C:\Program Files (x86)")
                .join("Astro Gaming")
                .join("ASTRO Command Center")
                .join("assets")
                .join("forced_fw")
                .join(ACC_AFW_FILENAME)
        );
        let install = acc_afw_in_install_dir(Path::new(r"D:\Apps\ASTRO Command Center"));
        assert!(install.ends_with(
            PathBuf::from("assets")
                .join("forced_fw")
                .join(ACC_AFW_FILENAME)
        ));
    }

    #[test]
    fn acha_e_valida_afw_sintetico_no_disco() {
        let (bytes, bins) = synthetic_afw(Model::Mimas);
        let hashes = hashes_of(&bins);
        let expected: [&str; 4] = hashes.each_ref().map(String::as_str);

        let dir = temp_dir("valido");
        let path = acc_afw_in_install_dir(&dir);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, &bytes).unwrap();

        // Candidato ausente antes não esconde o válido.
        let missing = dir.join("nao-existe.afw");
        let found = find_in_candidates(&[missing, path.clone()], &expected).unwrap();
        assert_eq!(found.package.model, Model::Mimas);
        assert_eq!(found.package.targets, ACC_TARGETS);
        // Origem e hash do .afw inteiro vão no log (único consumidor).
        assert!(found.log_lines[0].contains(&path.display().to_string()));
        assert!(
            found.log_lines[1].contains(&format!("{:x}", Sha256::digest(&bytes))),
            "{}",
            found.log_lines[1]
        );

        // Hash de bin divergente: localizado, mas inválido.
        let wrong = [
            "0".repeat(64),
            hashes[1].clone(),
            hashes[2].clone(),
            hashes[3].clone(),
        ];
        let wrong_ref: [&str; 4] = wrong.each_ref().map(String::as_str);
        let err = find_in_candidates(&[path], &wrong_ref).unwrap_err();
        assert_eq!(err.code(), UiErrorCode::AccPackageInvalid);
        assert!(err.detail().contains("SHA-256"), "{}", err.detail());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn ausente_e_invalido_sao_erros_distintos() {
        let dir = temp_dir("erros");
        let missing = acc_afw_in_install_dir(&dir);
        let err = find_in_candidates(&[missing], &ACC_BIN_SHA256).unwrap_err();
        assert_eq!(err.code(), UiErrorCode::AccPackageNotFound);
        assert_eq!(err.code().as_str(), "acc-package-not-found");

        // Existe, mas não é .afw: inválido, não "não encontrado".
        let garbage = dir.join(ACC_AFW_FILENAME);
        std::fs::write(&garbage, b"nao e um afw").unwrap();
        let err = find_in_candidates(&[garbage], &ACC_BIN_SHA256).unwrap_err();
        assert_eq!(err.code(), UiErrorCode::AccPackageInvalid);
        assert_eq!(err.code().as_str(), "acc-package-invalid");

        // Modelo errado (Europa) também é inválido p/ este pacote.
        let (europa_bytes, europa_bins) = synthetic_afw(Model::Europa);
        let hashes = hashes_of(&europa_bins);
        let expected: [&str; 4] = hashes.each_ref().map(String::as_str);
        let europa = dir.join("europa.afw");
        std::fs::write(&europa, &europa_bytes).unwrap();
        let err = find_in_candidates(&[europa], &expected).unwrap_err();
        assert_eq!(err.code(), UiErrorCode::AccPackageInvalid);
        assert!(err.detail().contains("Gen 4"), "{}", err.detail());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn invalido_nao_esconde_valido_depois() {
        let (bytes, bins) = synthetic_afw(Model::Mimas);
        let hashes = hashes_of(&bins);
        let expected: [&str; 4] = hashes.each_ref().map(String::as_str);

        let dir = temp_dir("ordem");
        let bad = dir.join("bad.afw");
        std::fs::write(&bad, b"lixo").unwrap();
        let good = acc_afw_in_install_dir(&dir);
        std::fs::create_dir_all(good.parent().unwrap()).unwrap();
        std::fs::write(&good, &bytes).unwrap();

        let found = find_in_candidates(&[bad, good.clone()], &expected).unwrap();
        assert!(found.log_lines[0].contains(&good.display().to_string()));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
