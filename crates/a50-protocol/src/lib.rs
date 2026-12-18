//! Protocolo de atualização/recuperação do Astro A50 (Mimas/Europa).
//! Crate puro: o transporte HID real vive no `src-tauri`; aqui a escrita
//! roda sobre o trait [`Transport`], testável com um fake.
//!
//! Causa raiz da falha do ACC: no initiate do RX_RADIO (0xf8) o aparelho
//! responde sucesso status 0 com len 0 após 3–4 s; o ACC rejeita como
//! "resposta curta" e desiste sem enviar chunk. Aqui status 0/2 com
//! len 0 é aceito, com timeout generoso no initiate.

pub mod afw;
pub mod component;
pub mod error_code;
pub mod model;
pub mod report;
pub mod session;
pub mod update;
pub mod versions;
pub mod writer;

pub use afw::{parse_afw, AfwError, Bins, FirmwarePackage, Targets};
pub use component::{validate_write_selection, Component, ComponentSpec, WRITE_ORDER};
pub use error_code::{
    afw_error_code, expected_confirmation_word, transport_io_error_code, transport_open_error_code,
    validate_confirmation, UiErrorCode,
};
pub use model::{Model, DETECTION_ORDER};
pub use report::{
    build_chunk_report, build_report, build_report_with_len, chunk_len_field, from_wire,
    parse_response, short_write_payload_len, to_wire, ParsedResponse, ResponseOutcome, REPORT_ID,
    REPORT_LEN,
};
pub use session::{Session, SessionError, Transport, TransportError};
pub use update::{parse_afw_filename, parse_update_xml, LatestFirmware};
pub use versions::{
    decode_battery, decode_headset_status, read_live, read_versions, Battery, DeviceVersions,
    HeadsetStatus, LiveVersions,
};
pub use writer::{write_components, WriteConfig, WriteEvent, WriteOutcome};

pub const VID: u16 = 0x9886;
/// PIDs do Mimas; Europa em model.rs.
pub const PID_NORMAL: u16 = 0x002C;
pub const PID_BOOTLOADER: u16 = 0x002A;
/// Usage page da interface de comando; define reportId = 2 no fio.
pub const USAGE_PAGE: u16 = 0xFF32;

/// Allowlist de leitura: 0x54 atividade, 0x03/0x55 base, 0x83/0xda/0xd6
/// headset, 0x7c bateria. Nada fora dela sai numa sessão de leitura.
pub const READ_COMMANDS: [u8; 7] = [0x54, 0x03, 0x55, 0x83, 0xDA, 0xD6, 0x7C];

pub fn is_read_command(cmd: u8) -> bool {
    READ_COMMANDS.contains(&cmd)
}

/// RESET_DFU: base 0x02 sem payload, headset 0x82 com [0x0a] — o byte
/// só vai em comandos slave (>= 0x80).
pub const RESET_DFU_BASE: u8 = 0x02;
pub const RESET_DFU_HEADSET: u8 = 0x82;

/// Payload de initiate/final/reset — **só em comandos slave** (>= 0x80);
/// comandos da base vão com len 0 e sem payload.
pub const INITIATE_PAYLOAD: u8 = 100;
pub const FINAL_PAYLOAD: u8 = 40;
pub const RESET_PAYLOAD: u8 = 0x0A;
/// Prefixo do chunk slave `[0x0a][dados…]`; chunks da base não levam.
pub const CHUNK_PREFIX: u8 = 0x0A;
