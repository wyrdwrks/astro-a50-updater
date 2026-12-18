//! Transporte + sessão (seq, allowlist, espera/drenagem). A allowlist é
//! por operação e conferida antes de qualquer byte sair: leitura só
//! envia [`crate::READ_COMMANDS`]; escrita, leituras + comandos dos
//! componentes selecionados (+ RESET_DFU). Nada além disso é enviável.

use std::collections::BTreeSet;
use std::fmt;
use std::time::{Duration, Instant};

use crate::component::Component;
use crate::report::{build_report, from_wire, parse_response, to_wire, ParsedResponse, REPORT_LEN};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TransportError {
    Timeout,
    Io(String),
    Disconnected(String),
    Unsupported(String),
}

impl fmt::Display for TransportError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            TransportError::Timeout => write!(f, "timeout de leitura"),
            TransportError::Io(m) => write!(f, "erro de E/S: {m}"),
            TransportError::Disconnected(m) => write!(f, "aparelho desconectado: {m}"),
            TransportError::Unsupported(m) => write!(f, "não suportado: {m}"),
        }
    }
}

impl std::error::Error for TransportError {}

/// Transporte no fio (real: hidapi no src-tauri; testes: fake).
pub trait Transport {
    fn write_wire(&mut self, wire: &[u8; REPORT_LEN]) -> Result<(), TransportError>;
    /// Lê resposta até `timeout`; sem resposta, `Err(Timeout)`.
    fn read_wire(&mut self, timeout: Duration) -> Result<Vec<u8>, TransportError>;
    fn current_pid(&self) -> Option<u16> {
        None
    }
    /// Reabre no PID dado aguardando a reenumeração (RESET_DFU do
    /// TX_MCU: normal ↔ bootloader). Retorna descrição p/ o log.
    fn reconnect(&mut self, _pid: u16, _timeout: Duration) -> Result<String, TransportError> {
        Err(TransportError::Unsupported(
            "reenumeração USB não suportada neste transporte".into(),
        ))
    }
    fn interface_info(&self) -> Option<String> {
        None
    }
}

#[derive(Debug)]
pub enum SessionError {
    /// Comando fora da allowlist da operação — nada foi enviado.
    Allowlist(u8),
    Transport(TransportError),
}

impl fmt::Display for SessionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SessionError::Allowlist(cmd) => write!(
                f,
                "comando 0x{cmd:02x} recusado: fora da allowlist desta operação"
            ),
            SessionError::Transport(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for SessionError {}

impl From<TransportError> for SessionError {
    fn from(e: TransportError) -> Self {
        SessionError::Transport(e)
    }
}

/// Allowlist de escrita: leituras + componentes + RESET_DFU exigidos.
pub fn write_allowlist(components: &[Component]) -> BTreeSet<u8> {
    let mut set: BTreeSet<u8> = crate::READ_COMMANDS.iter().copied().collect();
    for c in components {
        set.extend(c.write_commands());
        if let Some(df) = c.reset_dfu_cmd() {
            set.insert(df);
        }
    }
    set
}

pub fn read_allowlist() -> BTreeSet<u8> {
    crate::READ_COMMANDS.iter().copied().collect()
}

pub struct Session<T: Transport> {
    pub transport: T,
    seq: u8,
    allowlist: BTreeSet<u8>,
}

impl<T: Transport> Session<T> {
    pub fn new(transport: T, allowlist: BTreeSet<u8>) -> Self {
        Session {
            transport,
            seq: 0,
            allowlist,
        }
    }

    pub fn allowlist(&self) -> &BTreeSet<u8> {
        &self.allowlist
    }

    pub fn is_allowed(&self, cmd: u8) -> bool {
        self.allowlist.contains(&cmd)
    }

    /// Envia report já construído; o seq embutido deve ser o de
    /// [`Session::next_seq`] (este método avança o contador).
    pub fn send_report(
        &mut self,
        report: [u8; REPORT_LEN],
    ) -> Result<[u8; REPORT_LEN], SessionError> {
        let cmd = report[0];
        if !self.is_allowed(cmd) {
            return Err(SessionError::Allowlist(cmd));
        }
        let wire = to_wire(&report);
        self.transport.write_wire(&wire)?;
        self.seq = (self.seq + 1) & 0x03;
        Ok(report)
    }

    pub fn send(&mut self, cmd: u8, payload: &[u8]) -> Result<[u8; REPORT_LEN], SessionError> {
        let report = build_report(cmd, self.seq, payload);
        self.send_report(report)
    }

    pub fn next_seq(&self) -> u8 {
        self.seq
    }

    /// Espera a resposta DESTE request; outro seq vai p/ `on_stray` e a
    /// espera continua. Sucesso com len 0 é aceito.
    pub fn wait_response(
        &mut self,
        req: &[u8; REPORT_LEN],
        total_timeout: Duration,
        on_stray: &mut dyn FnMut(&ParsedResponse, &[u8; REPORT_LEN]),
    ) -> Result<([u8; REPORT_LEN], ParsedResponse), SessionError> {
        let deadline = Instant::now() + total_timeout;
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(TransportError::Timeout.into());
            }
            let raw = self.transport.read_wire(remaining)?;
            let resp = from_wire(&raw);
            let parsed = parse_response(req, &resp);
            if parsed.seq_ok {
                return Ok((resp, parsed));
            }
            on_stray(&parsed, &resp);
        }
    }

    pub fn transact(
        &mut self,
        cmd: u8,
        payload: &[u8],
        timeout: Duration,
        on_stray: &mut dyn FnMut(&ParsedResponse, &[u8; REPORT_LEN]),
    ) -> Result<([u8; REPORT_LEN], ParsedResponse), SessionError> {
        let req = self.send(cmd, payload)?;
        self.wait_response(&req, timeout, on_stray)
    }

    /// Drena tardias após timeout. `Some` só se sucesso casado chegar:
    /// o comando foi aceito e NÃO deve ser reenviado.
    pub fn drain(
        &mut self,
        req: &[u8; REPORT_LEN],
        drain_timeout: Duration,
        on_log: &mut dyn FnMut(String),
    ) -> Option<ParsedResponse> {
        let mut stray = |parsed: &ParsedResponse, resp: &[u8; REPORT_LEN]| {
            on_log(format!(
                "resposta de outro seq ignorada na drenagem (status={:?}, resp[1]=0x{:02x})",
                parsed.status, resp[1]
            ));
        };
        match self.wait_response(req, drain_timeout, &mut stray) {
            Ok((_resp, parsed)) if parsed.is_success() => {
                on_log(format!(
                    "resposta tardia de SUCESSO drenada (status={:?}, len={})",
                    parsed.status, parsed.len_field
                ));
                Some(parsed)
            }
            Ok((_resp, parsed)) => {
                on_log(format!(
                    "resposta tardia drenada: status={:?} erro={:?}",
                    parsed.status,
                    parsed.device_error()
                ));
                None
            }
            Err(SessionError::Transport(TransportError::Timeout)) => None,
            Err(e) => {
                on_log(format!("drenagem: {e}"));
                None
            }
        }
    }
}
