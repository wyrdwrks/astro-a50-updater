//! Leitura de versões/estado (somente comandos da allowlist de leitura).
//!
//! | Componente | Comando | Resposta |
//! |---|---|---|
//! | Base principal | 0x03 | versão int32 LE em resp[23..27] |
//! | Headset principal | 0x83, fallback 0xda | idem; fallback uint16 LE em resp[2..4] |
//! | Rádio da base | 0x55 | byte em resp[2] |
//! | Rádio do headset | 0xd6 | byte em resp[2] (0 = rádio sem versão, o ".0") |
//! | Bateria | 0x7c | resp[2]: bit 7 = carregando, bits 0–6 = percentual |
//! | Status do headset | 0x54 | resp[2]: bit 0 = encaixado, bit 1 = ligado |
//!
//! Payload de leitura `[0x0a]` em todos os comandos (validado em
//! hardware; nos da base é inofensivo).

use std::time::Duration;

use crate::report::REPORT_LEN;
use crate::session::{Session, Transport};

pub const CMD_ACTIVITY: u8 = 0x54;
pub const CMD_BASE_MAIN: u8 = 0x03;
pub const CMD_BASE_RADIO: u8 = 0x55;
pub const CMD_HEADSET_MAIN: u8 = 0x83;
pub const CMD_HEADSET_MAIN_FALLBACK: u8 = 0xDA;
pub const CMD_HEADSET_RADIO: u8 = 0xD6;
pub const CMD_BATTERY: u8 = 0x7C;

pub fn decode_main_version(resp: &[u8; REPORT_LEN]) -> Option<u32> {
    let v = i32::from_le_bytes([resp[23], resp[24], resp[25], resp[26]]);
    u32::try_from(v).ok()
}

/// Rádio 0 é valor real (sem firmware, o ".0"), não ausência.
pub fn decode_byte(resp: &[u8; REPORT_LEN]) -> u32 {
    resp[2] as u32
}

pub fn decode_headset_fallback(resp: &[u8; REPORT_LEN]) -> u32 {
    u16::from_le_bytes([resp[2], resp[3]]) as u32
}

/// Bateria do headset: percentual sempre em 0–100.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Battery {
    pub percent: u32,
    pub charging: bool,
}

/// O byte da bateria não é o percentual puro: o bit 7 indica que está
/// carregando e os bits 0–6 trazem a carga (ex.: 202 = 74% carregando).
/// Valores acima de 100 nos bits de carga são limitados a 100.
pub fn decode_battery(resp: &[u8; REPORT_LEN]) -> Battery {
    let byte = resp[2];
    Battery {
        percent: ((byte & 0x7F) as u32).min(100),
        charging: byte & 0x80 != 0,
    }
}

/// Presença do headset segundo a base (comando 0x54): a base sabe se
/// ele está encaixado e/ou ligado mesmo quando bateria/rádio ainda
/// respondem com valor cacheado. Desligado fora da base = os dois
/// bits em 0; encaixado carregando = encaixado sem estar ligado.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct HeadsetStatus {
    pub docked: bool,
    pub on: bool,
}

impl HeadsetStatus {
    pub fn present(&self) -> bool {
        self.docked || self.on
    }
}

pub fn decode_headset_status(resp: &[u8; REPORT_LEN]) -> HeadsetStatus {
    HeadsetStatus {
        docked: resp[2] & 0x01 != 0,
        on: resp[2] & 0x02 != 0,
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DeviceVersions {
    pub base_main: Option<u32>,
    pub base_radio: Option<u32>,
    pub headset_main: Option<u32>,
    pub headset_radio: Option<u32>,
    pub battery: Option<Battery>,
    pub headset_status: Option<HeadsetStatus>,
    pub activity_ok: bool,
    pub any_ok: bool,
}

impl DeviceVersions {
    pub fn summary(&self) -> String {
        fn v(x: Option<u32>) -> String {
            x.map(|n| n.to_string()).unwrap_or_else(|| "?".into())
        }
        let battery = match self.battery {
            Some(b) if b.charging => format!("{}% carregando", b.percent),
            Some(b) => format!("{}%", b.percent),
            None => "?".into(),
        };
        format!(
            "base {}.{} | headset {}.{} | bateria {}",
            v(self.base_main),
            v(self.base_radio),
            v(self.headset_main),
            v(self.headset_radio),
            battery
        )
    }
}

fn read<T: Transport>(
    session: &mut Session<T>,
    cmd: u8,
    label: &str,
    timeout: Duration,
    on_log: &mut dyn FnMut(String),
) -> Option<[u8; REPORT_LEN]> {
    let mut stray = |parsed: &crate::ParsedResponse, resp: &[u8; REPORT_LEN]| {
        on_log(format!(
            "leitura 0x{cmd:02x} ({label}): resposta de outro seq ignorada \
             (status={:?}, resp[1]=0x{:02x})",
            parsed.status, resp[1]
        ));
    };
    match session.transact(cmd, &[crate::RESET_PAYLOAD], timeout, &mut stray) {
        Ok((resp, parsed)) if parsed.is_success() => Some(resp),
        Ok((_resp, parsed)) => {
            on_log(format!(
                "leitura 0x{cmd:02x} ({label}): erro do aparelho {:?}",
                parsed.device_error()
            ));
            None
        }
        Err(e) => {
            on_log(format!("leitura 0x{cmd:02x} ({label}): falhou — {e}"));
            None
        }
    }
}

/// Erro individual vira `None` + log; nunca aborta a leitura inteira.
pub fn read_versions<T: Transport>(
    session: &mut Session<T>,
    timeout: Duration,
    on_log: &mut dyn FnMut(String),
) -> DeviceVersions {
    let mut out = DeviceVersions::default();

    if let Some(resp) = read(session, CMD_ACTIVITY, "status do headset", timeout, on_log) {
        out.headset_status = Some(decode_headset_status(&resp));
        out.activity_ok = true;
        out.any_ok = true;
    }
    if let Some(resp) = read(
        session,
        CMD_BASE_MAIN,
        "versão principal da base",
        timeout,
        on_log,
    ) {
        out.base_main = decode_main_version(&resp);
        out.any_ok = true;
    }
    if let Some(resp) = read(
        session,
        CMD_BASE_RADIO,
        "versão do rádio da base",
        timeout,
        on_log,
    ) {
        out.base_radio = Some(decode_byte(&resp));
        out.any_ok = true;
    }
    match read(
        session,
        CMD_HEADSET_MAIN,
        "info/versão do headset",
        timeout,
        on_log,
    ) {
        Some(resp) => {
            out.headset_main = decode_main_version(&resp);
            out.any_ok = true;
        }
        None => {
            on_log("tentando fallback 0xda para a versão do headset…".into());
            if let Some(resp) = read(
                session,
                CMD_HEADSET_MAIN_FALLBACK,
                "versão do headset (legado)",
                timeout,
                on_log,
            ) {
                out.headset_main = Some(decode_headset_fallback(&resp));
                out.any_ok = true;
            }
        }
    }
    if let Some(resp) = read(
        session,
        CMD_HEADSET_RADIO,
        "versão do rádio do headset",
        timeout,
        on_log,
    ) {
        out.headset_radio = Some(decode_byte(&resp));
        out.any_ok = true;
    }
    if let Some(resp) = read(session, CMD_BATTERY, "bateria", timeout, on_log) {
        out.battery = Some(decode_battery(&resp));
        out.any_ok = true;
    }
    out
}

/// Leitura leve do polling de 1 s: só o que muda com o
/// aparelho parado (presença da base, bateria/carregando e rádio do
/// headset). Versões principais não mudam sem gravação — quem chama
/// faz a leitura completa ao entrar na tela, reconectar ou trocar de
/// modelo/interface. Somente leitura, como todo o módulo.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LiveVersions {
    pub headset_radio: Option<u32>,
    pub battery: Option<Battery>,
    pub headset_status: Option<HeadsetStatus>,
    pub activity_ok: bool,
    pub any_ok: bool,
}

impl LiveVersions {
    /// Headset presente: o status da base (0x54) manda — bateria e
    /// rádio podem responder com valor cacheado com ele desligado.
    /// Sem status (comando falhou), cai para bateria/rádio.
    pub fn headset_responding(&self) -> bool {
        match self.headset_status {
            Some(status) => status.present(),
            None => self.battery.is_some() || self.headset_radio.is_some(),
        }
    }
}

pub fn read_live<T: Transport>(
    session: &mut Session<T>,
    timeout: Duration,
    on_log: &mut dyn FnMut(String),
) -> LiveVersions {
    let mut out = LiveVersions::default();
    if let Some(resp) = read(session, CMD_ACTIVITY, "status do headset", timeout, on_log) {
        out.headset_status = Some(decode_headset_status(&resp));
        out.activity_ok = true;
        out.any_ok = true;
    }
    if let Some(resp) = read(session, CMD_BATTERY, "bateria", timeout, on_log) {
        out.battery = Some(decode_battery(&resp));
        out.any_ok = true;
    }
    if let Some(resp) = read(
        session,
        CMD_HEADSET_RADIO,
        "versão do rádio do headset",
        timeout,
        on_log,
    ) {
        out.headset_radio = Some(decode_byte(&resp));
        out.any_ok = true;
    }
    out
}
