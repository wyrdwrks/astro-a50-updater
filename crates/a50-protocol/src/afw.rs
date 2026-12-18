//! Parse de `.afw`: ZIP com os 2 primeiros bytes `PK` → `AG`, contendo
//! 4 bins + `afw_notes.txt`, nada a mais. Tamanhos exatos e versões dos
//! nomes (bins e pacote) são validados e precisam bater.

use std::fmt;
use std::io::Read;

use crate::component::{Component, WRITE_ORDER};
use crate::Model;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Targets {
    pub tx_mcu: u32,
    pub tx_radio: u32,
    pub rx_mcu: u32,
    pub rx_radio: u32,
}

impl Targets {
    pub fn get(&self, component: Component) -> u32 {
        match component {
            Component::TxMcu => self.tx_mcu,
            Component::TxRadio => self.tx_radio,
            Component::RxMcu => self.rx_mcu,
            Component::RxRadio => self.rx_radio,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bins {
    pub tx_mcu: Vec<u8>,
    pub tx_radio: Vec<u8>,
    pub rx_mcu: Vec<u8>,
    pub rx_radio: Vec<u8>,
}

impl Bins {
    pub fn get(&self, component: Component) -> &[u8] {
        match component {
            Component::TxMcu => &self.tx_mcu,
            Component::TxRadio => &self.tx_radio,
            Component::RxMcu => &self.rx_mcu,
            Component::RxRadio => &self.rx_radio,
        }
    }

    /// Tamanho exato de cada bin; divergência = não gravar.
    pub fn validate_sizes(&self) -> Result<(), AfwError> {
        self.validate_sizes_for(Model::Mimas)
    }

    pub fn validate_sizes_for(&self, model: Model) -> Result<(), AfwError> {
        for c in WRITE_ORDER {
            let (got, want) = (self.get(c).len(), c.expected_size_for(model));
            if got != want {
                return Err(AfwError::BadSize {
                    component: c,
                    got,
                    want,
                });
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FirmwarePackage {
    pub model: Model,
    pub targets: Targets,
    pub bins: Bins,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AfwError {
    NotAfw(String),
    CorruptZip(String),
    MissingBin(Component),
    DuplicateBin(Component),
    UnexpectedEntry(String),
    BadSize {
        component: Component,
        got: usize,
        want: usize,
    },
    BadVersionName(String),
    VersionMismatch {
        component: Component,
        bin_version: u32,
        package_version: u32,
    },
}

impl fmt::Display for AfwError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AfwError::NotAfw(m) => write!(f, "arquivo não é um .afw válido: {m}"),
            AfwError::CorruptZip(m) => write!(f, ".afw corrompido: {m}"),
            AfwError::MissingBin(c) => {
                write!(
                    f,
                    ".afw sem o bin do {} ({})",
                    c.label(),
                    c.spec().bin_prefix
                )
            }
            AfwError::DuplicateBin(c) => {
                write!(f, ".afw com mais de um bin do {}", c.label())
            }
            AfwError::UnexpectedEntry(name) => {
                write!(f, ".afw com entrada inesperada: {name}")
            }
            AfwError::BadSize {
                component,
                got,
                want,
            } => write!(
                f,
                "bin do {} com {got} bytes (esperado {want}); abortando sem gravar",
                component.label()
            ),
            AfwError::BadVersionName(name) => {
                write!(f, "não consegui ler a versão do nome do bin: {name}")
            }
            AfwError::VersionMismatch {
                component,
                bin_version,
                package_version,
            } => write!(
                f,
                "versão do {} diverge: bin diz {bin_version}, nome do pacote diz {package_version}",
                component.label()
            ),
        }
    }
}

impl std::error::Error for AfwError {}

struct ZipEntry {
    name: String,
    method: u16,
    crc32: u32,
    compressed_size: usize,
    uncompressed_size: usize,
    local_header_offset: usize,
}

fn u16le(b: &[u8], off: usize) -> Result<u16, AfwError> {
    b.get(off..off + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| AfwError::CorruptZip("arquivo truncado".into()))
}

fn u32le(b: &[u8], off: usize) -> Result<u32, AfwError> {
    b.get(off..off + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| AfwError::CorruptZip("arquivo truncado".into()))
}

/// CRC-32 do ZIP, bitwise (suficiente p/ ~500 KB).
pub fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &byte in data {
        crc ^= byte as u32;
        for _ in 0..8 {
            let mask = (crc & 1).wrapping_neg();
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc
}

fn read_central_directory(data: &[u8]) -> Result<Vec<ZipEntry>, AfwError> {
    // EOCD procurado do fim (comentário ZIP até 64 KiB).
    if data.len() < 22 {
        return Err(AfwError::NotAfw("arquivo pequeno demais".into()));
    }
    let search_from = data.len().saturating_sub(22 + 65_536);
    let mut eocd = None;
    for i in (search_from..=data.len() - 22).rev() {
        if &data[i..i + 4] == b"PK\x05\x06" {
            eocd = Some(i);
            break;
        }
    }
    let eocd = eocd.ok_or_else(|| AfwError::NotAfw("sem diretório central ZIP".into()))?;
    let count = u16le(data, eocd + 10)? as usize;
    let mut off = u32le(data, eocd + 16)? as usize;

    let mut entries = Vec::new();
    for _ in 0..count {
        if data.get(off..off + 4) != Some(b"PK\x01\x02") {
            return Err(AfwError::CorruptZip(format!(
                "assinatura do diretório central inválida em {off}"
            )));
        }
        let method = u16le(data, off + 10)?;
        let crc = u32le(data, off + 16)?;
        let compressed_size = u32le(data, off + 20)? as usize;
        let uncompressed_size = u32le(data, off + 24)? as usize;
        let name_len = u16le(data, off + 28)? as usize;
        let extra_len = u16le(data, off + 30)? as usize;
        let comment_len = u16le(data, off + 32)? as usize;
        let local_header_offset = u32le(data, off + 42)? as usize;
        let name_bytes = data
            .get(off + 46..off + 46 + name_len)
            .ok_or_else(|| AfwError::CorruptZip("nome de entrada truncado".into()))?;
        let name = String::from_utf8_lossy(name_bytes).into_owned();
        entries.push(ZipEntry {
            name,
            method,
            crc32: crc,
            compressed_size,
            uncompressed_size,
            local_header_offset,
        });
        off += 46 + name_len + extra_len + comment_len;
    }
    Ok(entries)
}

fn extract_entry(data: &[u8], entry: &ZipEntry) -> Result<Vec<u8>, AfwError> {
    let off = entry.local_header_offset;
    // Só o 1º header local troca PK por AG; o resto mantém PK.
    let sig = data.get(off..off + 4);
    if sig != Some(b"PK\x03\x04") && sig != Some(b"AG\x03\x04") {
        return Err(AfwError::CorruptZip(format!(
            "header local inválido para {}",
            entry.name
        )));
    }
    let name_len = u16le(data, off + 26)? as usize;
    let extra_len = u16le(data, off + 28)? as usize;
    let start = off + 30 + name_len + extra_len;
    let compressed = data
        .get(start..start + entry.compressed_size)
        .ok_or_else(|| AfwError::CorruptZip(format!("dados truncados em {}", entry.name)))?;
    let out = match entry.method {
        0 => compressed.to_vec(),
        8 => {
            let mut decoder = flate2::read::DeflateDecoder::new(compressed);
            let mut buf = Vec::with_capacity(entry.uncompressed_size);
            decoder.read_to_end(&mut buf).map_err(|e| {
                AfwError::CorruptZip(format!("deflate de {} falhou: {e}", entry.name))
            })?;
            buf
        }
        other => {
            return Err(AfwError::CorruptZip(format!(
                "método de compressão {other} não suportado em {}",
                entry.name
            )))
        }
    };
    if out.len() != entry.uncompressed_size {
        return Err(AfwError::CorruptZip(format!(
            "{}: {} bytes extraídos, esperado {}",
            entry.name,
            out.len(),
            entry.uncompressed_size
        )));
    }
    if crc32(&out) != entry.crc32 {
        return Err(AfwError::CorruptZip(format!(
            "{}: CRC32 diverge (arquivo corrompido)",
            entry.name
        )));
    }
    Ok(out)
}

/// Versão do nome do bin: `mimastx_v35155_5jul2019_r1370.bin` → 35155.
fn version_from_bin_name(base_name: &str) -> Option<u32> {
    let after_v = base_name.split("_v").nth(1)?;
    let digits: String = after_v.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse().ok()
    }
}

/// Versões do nome do .afw (`tm-…_tr-…_rm-…_rr-…`, merged `0,0,43`
/// nos rádios); retorna só as que conseguiu ler.
fn versions_from_package_name(filename: &str) -> Vec<(Component, u32)> {
    let mut out = Vec::new();
    for (tag, component) in [
        ("tm-", Component::TxMcu),
        ("rm-", Component::RxMcu),
        ("tr-", Component::TxRadio),
        ("rr-", Component::RxRadio),
    ] {
        if let Some(pos) = filename.find(tag) {
            let rest = &filename[pos + tag.len()..];
            // Forma merged dos rádios: "0,0,43" — a versão é o último número.
            let token: String = rest
                .chars()
                .take_while(|c| c.is_ascii_digit() || *c == ',')
                .collect();
            if let Some(last) = token.rsplit(',').next() {
                if let Ok(v) = last.parse::<u32>() {
                    out.push((component, v));
                }
            }
        }
    }
    out
}

/// Parse completo; `filename` cruza as versões do pacote com os bins.
pub fn parse_afw(bytes: &[u8], filename: Option<&str>) -> Result<FirmwarePackage, AfwError> {
    if bytes.len() < 4 || (&bytes[..2] != b"AG" && &bytes[..2] != b"PK") {
        return Err(AfwError::NotAfw(
            "não começa com AG (ZIP disfarçado do ACC) nem PK".into(),
        ));
    }
    let entries = read_central_directory(bytes)?;

    let mut found: Vec<(Component, u32, Vec<u8>)> = Vec::new();
    let mut package_model: Option<Model> = None;
    let mut notes = None;
    for entry in &entries {
        let base = entry.name.rsplit('/').next().unwrap_or(&entry.name);
        if entry.name.ends_with('/') {
            continue;
        }
        if base == "afw_notes.txt" {
            let raw = extract_entry(bytes, entry)?;
            notes = Some(String::from_utf8_lossy(&raw).into_owned());
            continue;
        }
        let found_model_component = [Model::Mimas, Model::Europa].into_iter().find_map(|m| {
            WRITE_ORDER
                .iter()
                .copied()
                .find(|c| base.starts_with(c.bin_prefix_for(m)))
                .map(|c| (m, c))
        });
        let (bin_model, component) = match found_model_component {
            Some(mc) => mc,
            None => return Err(AfwError::UnexpectedEntry(entry.name.clone())),
        };
        match package_model {
            None => package_model = Some(bin_model),
            Some(m) if m != bin_model => {
                return Err(AfwError::UnexpectedEntry(format!(
                    "{} (mistura bins {} e {})",
                    entry.name,
                    m.codename(),
                    bin_model.codename()
                )))
            }
            _ => {}
        }
        if found.iter().any(|(c, _, _)| *c == component) {
            return Err(AfwError::DuplicateBin(component));
        }
        let version = version_from_bin_name(base)
            .ok_or_else(|| AfwError::BadVersionName(base.to_string()))?;
        let data = extract_entry(bytes, entry)?;
        if data.len() != component.expected_size_for(bin_model) {
            return Err(AfwError::BadSize {
                component,
                got: data.len(),
                want: component.expected_size_for(bin_model),
            });
        }
        found.push((component, version, data));
    }

    let mut take = |c: Component| -> Result<(u32, Vec<u8>), AfwError> {
        found
            .iter()
            .position(|(fc, _, _)| *fc == c)
            .map(|i| {
                let (_, v, d) = found.remove(i);
                (v, d)
            })
            .ok_or(AfwError::MissingBin(c))
    };
    let (tx_mcu_v, tx_mcu) = take(Component::TxMcu)?;
    let (tx_radio_v, tx_radio) = take(Component::TxRadio)?;
    let (rx_mcu_v, rx_mcu) = take(Component::RxMcu)?;
    let (rx_radio_v, rx_radio) = take(Component::RxRadio)?;

    let targets = Targets {
        tx_mcu: tx_mcu_v,
        tx_radio: tx_radio_v,
        rx_mcu: rx_mcu_v,
        rx_radio: rx_radio_v,
    };

    if let Some(name) = filename {
        for (component, package_version) in versions_from_package_name(name) {
            let bin_version = targets.get(component);
            if bin_version != package_version {
                return Err(AfwError::VersionMismatch {
                    component,
                    bin_version,
                    package_version,
                });
            }
        }
    }

    Ok(FirmwarePackage {
        model: package_model.unwrap_or(Model::Mimas),
        targets,
        bins: Bins {
            tx_mcu,
            tx_radio,
            rx_mcu,
            rx_radio,
        },
        notes,
    })
}
