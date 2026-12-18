//! Report HID: lógico de 64 bytes `[cmd][(seq<<6)|len][payload…]`, seq
//! de 2 bits, sem checksum. No fio: `[reportId=2][report truncado p/ 63]`
//! na escrita; na leitura descarta o report ID e completa com zero.

use crate::component::Component;

pub const REPORT_LEN: usize = 64;
/// Report ID da interface 0xff32 (0xff31 usaria 0).
pub const REPORT_ID: u8 = 2;

pub fn build_report(cmd: u8, seq: u8, payload: &[u8]) -> [u8; REPORT_LEN] {
    build_report_with_len(cmd, seq, payload, payload.len() as u8)
}

/// Report com len explícito (chunks: ver [`chunk_len_field`]).
pub fn build_report_with_len(cmd: u8, seq: u8, payload: &[u8], len_field: u8) -> [u8; REPORT_LEN] {
    assert!(payload.len() <= REPORT_LEN - 2, "payload grande demais");
    let mut rep = [0u8; REPORT_LEN];
    rep[0] = cmd;
    rep[1] = ((seq & 0x03) << 6) | (len_field & 0x3F);
    rep[2..2 + payload.len()].copy_from_slice(payload);
    rep
}

/// Len do chunk: slave `dados + 1` (conta o prefixo 0x0a), base `dados`.
/// `len = dados + (cmd >> 7)`, cmd sem sinal.
pub fn chunk_len_field(chunk_cmd: u8, data_len: usize) -> u8 {
    (data_len + (chunk_cmd >> 7) as usize) as u8 & 0x3F
}

/// Chunk slave `[0x0a][dados…]`; base **sem** prefixo — mandá-lo na
/// base desloca a imagem e o bootloader recusa o final (NO_APP).
pub fn build_chunk_report(component: Component, seq: u8, data: &[u8]) -> [u8; REPORT_LEN] {
    let spec = component.spec();
    assert!(
        !data.is_empty() && data.len() <= spec.raw_chunk,
        "chunk com {} bytes de dados",
        data.len()
    );
    let mut payload = Vec::with_capacity(data.len() + 1);
    if component.is_headset() {
        payload.push(crate::CHUNK_PREFIX);
    }
    payload.extend_from_slice(data);
    build_report_with_len(
        spec.chunk,
        seq,
        &payload,
        chunk_len_field(spec.chunk, data.len()),
    )
}

/// Payload curto de escrita: o byte só vai em comando slave; base vai
/// com len 0, sem payload. Use `&short_write_payload(..)[..len]`.
pub fn short_write_payload(cmd: u8, byte: u8) -> [u8; 1] {
    let _ = cmd;
    [byte]
}

pub fn short_write_payload_len(cmd: u8) -> usize {
    if cmd >= 0x80 {
        1
    } else {
        0
    }
}

/// Report lógico → fio: `[reportId=2][report truncado]`, 64 bytes.
pub fn to_wire(report: &[u8; REPORT_LEN]) -> [u8; REPORT_LEN] {
    let mut wire = [0u8; REPORT_LEN];
    wire[0] = REPORT_ID;
    wire[1..].copy_from_slice(&report[..REPORT_LEN - 1]);
    wire
}

/// Fio → report lógico: descarta o report ID, completa com zero.
/// Quem decide se a resposta vale é [`parse_response`].
pub fn from_wire(raw: &[u8]) -> [u8; REPORT_LEN] {
    let mut resp = [0u8; REPORT_LEN];
    if raw.len() > 1 {
        let n = (raw.len() - 1).min(REPORT_LEN);
        resp[..n].copy_from_slice(&raw[1..1 + n]);
    }
    resp
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResponseOutcome {
    /// Status 0/2, seq casado — inclusive len 0 (initiate do RX_RADIO;
    /// o ACC rejeita, nós aceitamos).
    Success,
    /// Status 1: código int32 LE em resp[2..6], texto em resp[6..].
    DeviceError {
        code: i32,
        text: String,
    },
    /// Seq não casa (resposta tardia): ignorar e seguir esperando.
    WrongSeq,
    Malformed {
        status: Option<u8>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedResponse {
    pub status: Option<u8>,
    /// Len da resposta; pode ser 0 num sucesso.
    pub len_field: u8,
    pub seq_ok: bool,
    pub outcome: ResponseOutcome,
}

impl ParsedResponse {
    pub fn is_success(&self) -> bool {
        self.outcome == ResponseOutcome::Success
    }

    pub fn device_error(&self) -> Option<(i32, &str)> {
        match &self.outcome {
            ResponseOutcome::DeviceError { code, text } => Some((*code, text)),
            _ => None,
        }
    }
}

pub const HID_ERROR_SLAVE_ERROR_RESPONSE: i32 = 0x0100_0002;
pub const HID_ERROR_SLAVE_TIMEOUT: i32 = 0x0100_0001;

/// Valida a resposta; sucesso com len 0 é aceito (correção central).
pub fn parse_response(req: &[u8; REPORT_LEN], resp: &[u8]) -> ParsedResponse {
    if resp.len() < 2 {
        return ParsedResponse {
            status: resp.first().copied(),
            len_field: 0,
            seq_ok: false,
            outcome: ResponseOutcome::Malformed {
                status: resp.first().copied(),
            },
        };
    }
    let status = resp[0];
    let len_field = resp[1] & 0x3F;
    let seq_ok = (req[1] ^ resp[1]) & 0xC0 == 0;
    if !seq_ok {
        return ParsedResponse {
            status: Some(status),
            len_field,
            seq_ok,
            outcome: ResponseOutcome::WrongSeq,
        };
    }
    let outcome = match status {
        0 | 2 => ResponseOutcome::Success,
        1 => {
            let mut code_bytes = [0u8; 4];
            for (i, b) in code_bytes.iter_mut().enumerate() {
                *b = resp.get(2 + i).copied().unwrap_or(0);
            }
            let code = i32::from_le_bytes(code_bytes);
            let text_bytes: Vec<u8> = resp
                .get(6..)
                .unwrap_or(&[])
                .iter()
                .copied()
                .take_while(|b| *b != 0)
                .collect();
            ResponseOutcome::DeviceError {
                code,
                text: String::from_utf8_lossy(&text_bytes).into_owned(),
            }
        }
        other => ResponseOutcome::Malformed {
            status: Some(other),
        },
    };
    ParsedResponse {
        status: Some(status),
        len_field,
        seq_ok,
        outcome,
    }
}
