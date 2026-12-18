//! Máquina de escrita sobre [`Transport`], com as correções validadas
//! em hardware no RX_RADIO: initiate com timeout generoso aceitando
//! len 0; drenagem de tardia antes de repetir (sucesso tardio = aceito,
//! não reenvia); retry por chunk e em final/reset (reset sempre tentado);
//! slave error no initiate do RX_RADIO sonda o chunk 0 (rádio pode já
//! estar em modo update); parada segura entre chunks/tentativas, sem
//! final/reset e **nunca repetindo a escrita inteira**.
//!
//! Ordem TX_MCU → TX_RADIO → RX_MCU → RX_RADIO, RESET_DFU antes de
//! TX_MCU/RX_MCU. Só o RX_RADIO foi validado fora do ACC; os demais
//! seguem o protocolo decompilado e o log avisa antes de gravar.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::afw::Bins;
use crate::component::{chunks, Component, WRITE_ORDER};
use crate::error_code::UiErrorCode;
use crate::report::{
    build_chunk_report, short_write_payload_len, ParsedResponse, HID_ERROR_SLAVE_ERROR_RESPONSE,
};
use crate::session::{Session, SessionError, Transport, TransportError};
use crate::{Model, FINAL_PAYLOAD, INITIATE_PAYLOAD, RESET_PAYLOAD};

#[derive(Debug, Clone)]
pub struct WriteConfig {
    pub initiate_timeout: Duration,
    pub initiate_attempts: usize,
    pub initiate_retry_sleep: Duration,
    pub initiate_drain: Duration,
    /// Timeout de cada tentativa de chunk (o tamanho = nº de tentativas).
    pub chunk_timeouts: Vec<Duration>,
    pub chunk_retry_sleep: Duration,
    pub chunk_drain: Duration,
    pub final_reset_timeout: Duration,
    pub final_reset_attempts: usize,
    pub final_reset_retry_sleep: Duration,
    pub final_reset_drain: Duration,
    pub reset_dfu_headset_wait: Duration,
    pub reconnect_timeout: Duration,
    pub inter_component_sleep: Duration,
    pub poll_after_rx_mcu_timeout: Duration,
}

impl Default for WriteConfig {
    fn default() -> Self {
        WriteConfig {
            initiate_timeout: Duration::from_secs(15),
            initiate_attempts: 3,
            initiate_retry_sleep: Duration::from_secs(1),
            initiate_drain: Duration::from_secs(2),
            chunk_timeouts: vec![
                Duration::from_secs(3),
                Duration::from_secs(5),
                Duration::from_secs(8),
                Duration::from_secs(12),
                Duration::from_secs(15),
            ],
            chunk_retry_sleep: Duration::from_millis(500),
            chunk_drain: Duration::from_secs(5),
            final_reset_timeout: Duration::from_secs(15),
            final_reset_attempts: 3,
            final_reset_retry_sleep: Duration::from_secs(1),
            final_reset_drain: Duration::from_secs(5),
            reset_dfu_headset_wait: Duration::from_secs(1),
            reconnect_timeout: Duration::from_secs(20),
            inter_component_sleep: Duration::from_secs(2),
            poll_after_rx_mcu_timeout: Duration::from_secs(15),
        }
    }
}

/// `stage` é código estável que o frontend traduz: "preparing",
/// "preparing-dfu", "initiate", "transfer", "finalize", "reset",
/// "done", "stopped", "failed". `message` só vai preenchida no
/// finalize/reset (técnica, ex.: "final 0xfa") e no failed
/// (`err:<codigo>|<detalhe>`, ver `error_code`); log segue em pt.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WriteEvent {
    Log(String),
    Progress {
        component: Component,
        stage: String,
        percent: u8,
        chunk: usize,
        chunks: usize,
        message: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriteOutcome {
    pub success: bool,
    pub stopped: bool,
    /// Código estável do erro para a UI (`None` no sucesso); a
    /// `message` completa em pt vai para o log/Registro.
    pub error_code: Option<UiErrorCode>,
    pub message: String,
    pub completed: Vec<Component>,
    pub failed_component: Option<Component>,
}

enum Fail {
    Stopped,
    Coded(UiErrorCode, String),
}

struct Writer<'a, T: Transport> {
    model: Model,
    session: &'a mut Session<T>,
    stop: &'a AtomicBool,
    config: &'a WriteConfig,
    on_event: &'a mut dyn FnMut(WriteEvent),
}

impl<'a, T: Transport> Writer<'a, T> {
    fn log(&mut self, line: String) {
        (self.on_event)(WriteEvent::Log(line));
    }

    fn progress(
        &mut self,
        component: Component,
        stage: &str,
        percent: u8,
        chunk: usize,
        chunks_total: usize,
        message: String,
    ) {
        (self.on_event)(WriteEvent::Progress {
            component,
            stage: stage.to_string(),
            percent,
            chunk,
            chunks: chunks_total,
            message,
        });
    }

    fn stop_requested(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }

    fn sleep(&self, d: Duration) {
        if !d.is_zero() {
            std::thread::sleep(d);
        }
    }

    fn transact(
        &mut self,
        cmd: u8,
        payload: &[u8],
        timeout: Duration,
    ) -> Result<ParsedResponse, SessionError> {
        let req = self.session.send(cmd, payload)?;
        self.wait_logged(&req, timeout)
    }

    fn wait_logged(
        &mut self,
        req: &[u8; crate::REPORT_LEN],
        timeout: Duration,
    ) -> Result<ParsedResponse, SessionError> {
        let mut strays: Vec<String> = Vec::new();
        let result = self
            .session
            .wait_response(req, timeout, &mut |parsed, resp| {
                strays.push(format!(
                    "resposta de outro seq ignorada (status={:?}, resp[1]=0x{:02x})",
                    parsed.status, resp[1]
                ));
            });
        for line in strays {
            self.log(line);
        }
        result.map(|(_resp, parsed)| parsed)
    }

    fn drain_logged(
        &mut self,
        req: &[u8; crate::REPORT_LEN],
        timeout: Duration,
    ) -> Option<ParsedResponse> {
        let mut lines: Vec<String> = Vec::new();
        let result = self
            .session
            .drain(req, timeout, &mut |line| lines.push(line));
        for line in lines {
            self.log(line);
        }
        result
    }

    fn reset_dfu(&mut self, component: Component) -> Result<(), Fail> {
        match component {
            Component::TxMcu => {
                if self.session.transport.current_pid() == Some(self.model.pid_bootloader()) {
                    self.log(format!(
                        "base já está em modo bootloader (PID 0x{:04X}); RESET_DFU dispensado.",
                        self.model.pid_bootloader()
                    ));
                    return Ok(());
                }
                self.log(format!(
                    "TX_MCU: enviando RESET_DFU (0x02) para a base entrar em bootloader \
                     (PID 0x{:04X}).",
                    self.model.pid_bootloader()
                ));
                // A base reenumera no meio: desfecho aqui é só log; quem
                // decide é a reenumeração.
                match self.transact(
                    crate::RESET_DFU_BASE,
                    &[], // base: len 0, sem payload
                    Duration::from_secs(3),
                ) {
                    Ok(parsed) => self.log(format!(
                        "RESET_DFU base: status={:?} erro={:?}",
                        parsed.status,
                        parsed.device_error()
                    )),
                    Err(e) => self.log(format!(
                        "RESET_DFU base sem resposta confirmada ({e}); aguardando reenumeração…"
                    )),
                }
                match self
                    .session
                    .transport
                    .reconnect(self.model.pid_bootloader(), self.config.reconnect_timeout)
                {
                    Ok(info) => {
                        self.log(format!("base reenumerou como bootloader: {info}"));
                        Ok(())
                    }
                    Err(e) => {
                        // Restaura o PID normal p/ leitura final; aborta sem gravar.
                        let _ = self
                            .session
                            .transport
                            .reconnect(self.model.pid_normal(), self.config.reconnect_timeout);
                        Err(Fail::Coded(
                            UiErrorCode::HidIo,
                            format!(
                                "a base não reenumerou como bootloader (PID 0x{:04X}) após o \
                             RESET_DFU: {e}. Nenhum chunk do TX_MCU foi enviado.",
                                self.model.pid_bootloader()
                            ),
                        ))
                    }
                }
            }
            Component::RxMcu => {
                self.log(
                    "RX_MCU: enviando RESET_DFU (0x82) para o headset entrar em DFU. \
                     Caminho ainda não validado fora do ACC."
                        .into(),
                );
                match self.transact(
                    crate::RESET_DFU_HEADSET,
                    &[RESET_PAYLOAD],
                    Duration::from_secs(3),
                ) {
                    Ok(parsed) => self.log(format!(
                        "RESET_DFU headset: status={:?} erro={:?}",
                        parsed.status,
                        parsed.device_error()
                    )),
                    Err(e) => self.log(format!(
                        "RESET_DFU headset sem resposta confirmada ({e}); seguindo para o \
                         initiate, que é quem confirma o DFU."
                    )),
                }
                self.sleep(self.config.reset_dfu_headset_wait);
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// Ok(true) aceito; Ok(false) slave error no RX_RADIO (sondar chunk 0).
    fn initiate(&mut self, component: Component) -> Result<bool, Fail> {
        let spec = component.spec();
        for attempt in 1..=self.config.initiate_attempts {
            if self.stop_requested() {
                return Err(Fail::Stopped);
            }
            if attempt > 1 {
                self.sleep(self.config.initiate_retry_sleep);
            }
            self.log(format!(
                "Initiate 0x{:02x} ({}): tentativa {}/{} (timeout {:?})…",
                spec.initiate,
                component.code(),
                attempt,
                self.config.initiate_attempts,
                self.config.initiate_timeout
            ));
            let initiate_payload = [INITIATE_PAYLOAD];
            let req = match self.session.send(
                spec.initiate,
                &initiate_payload[..short_write_payload_len(spec.initiate)],
            ) {
                Ok(req) => req,
                Err(e) => {
                    self.log(format!("  erro ao enviar initiate: {e}"));
                    continue;
                }
            };
            match self.wait_logged(&req, self.config.initiate_timeout) {
                Ok(parsed) if parsed.is_success() => {
                    self.log(format!(
                        "  initiate ACEITO (status={:?}, len={})",
                        parsed.status, parsed.len_field
                    ));
                    return Ok(true);
                }
                Ok(parsed) => {
                    let (code, text) = parsed.device_error().unwrap_or((0, ""));
                    self.log(format!(
                        "  erro do aparelho no initiate: código={code} texto={text:?}"
                    ));
                    if component == Component::RxRadio && code == HID_ERROR_SLAVE_ERROR_RESPONSE {
                        self.log(
                            "  slave error no initiate do RX_RADIO: hipótese — o rádio já \
                             está em modo update aguardando chunks. Sondando com o chunk 0; \
                             se ele também falhar, aborta."
                                .into(),
                        );
                        return Ok(false);
                    }
                    continue;
                }
                Err(SessionError::Transport(TransportError::Timeout)) => {
                    self.log("  timeout no initiate; drenando respostas tardias…".into());
                    if self
                        .drain_logged(&req, self.config.initiate_drain)
                        .is_some()
                    {
                        self.log("  initiate aceito via resposta tardia drenada.".into());
                        return Ok(true);
                    }
                    continue;
                }
                Err(e) => {
                    self.log(format!("  initiate falhou: {e}"));
                    continue;
                }
            }
        }
        Err(Fail::Coded(
            UiErrorCode::WriteFailed,
            format!(
                "initiate do {} sem aceite após {} tentativas; nenhum chunk enviado.",
                component.label(),
                self.config.initiate_attempts
            ),
        ))
    }

    fn send_chunk(
        &mut self,
        component: Component,
        index: usize,
        total: usize,
        data: &[u8],
    ) -> Result<(), Fail> {
        let attempts = self.config.chunk_timeouts.len();
        for (i, timeout) in self.config.chunk_timeouts.iter().enumerate() {
            let attempt = i + 1;
            if self.stop_requested() {
                return Err(Fail::Stopped);
            }
            if attempt > 1 {
                self.sleep(self.config.chunk_retry_sleep);
            }
            let report = build_chunk_report(component, self.session.next_seq(), data);
            let req = match self.session.send_report(report) {
                Ok(req) => req,
                Err(e) => {
                    self.log(format!(
                        "  chunk {}/{total} tentativa {attempt}/{attempts}: erro ao enviar: {e}",
                        index + 1
                    ));
                    continue;
                }
            };
            match self.wait_logged(&req, *timeout) {
                Ok(parsed) if parsed.is_success() => {
                    if attempt > 1 {
                        self.log(format!(
                            "  chunk {}/{total} aceito na tentativa {attempt}",
                            index + 1
                        ));
                    }
                    return Ok(());
                }
                Ok(parsed) => {
                    let (code, text) = parsed.device_error().unwrap_or((0, ""));
                    self.log(format!(
                        "  chunk {}/{total} tentativa {attempt}/{attempts}: erro do aparelho \
                         código={code} texto={text:?}",
                        index + 1
                    ));
                }
                Err(SessionError::Transport(TransportError::Timeout)) => {
                    self.log(format!(
                        "  chunk {}/{total} tentativa {attempt}/{attempts}: timeout \
                         {timeout:?}; drenando…",
                        index + 1
                    ));
                    if self.drain_logged(&req, self.config.chunk_drain).is_some() {
                        self.log(format!(
                            "  chunk {}/{total} aceito via resposta tardia (sem reenviar)",
                            index + 1
                        ));
                        return Ok(());
                    }
                }
                Err(e) => {
                    self.log(format!(
                        "  chunk {}/{total} tentativa {attempt}/{attempts}: {e}",
                        index + 1
                    ));
                }
            }
        }
        Err(Fail::Coded(
            UiErrorCode::WriteFailed,
            format!(
                "chunk {}/{total} do {} não foi aceito após {attempts} tentativas",
                index + 1,
                component.label()
            ),
        ))
    }

    /// Final + reset com retry; reset sempre tentado, mesmo se final falhar.
    fn final_and_reset(&mut self, component: Component, total_chunks: usize) -> Result<(), Fail> {
        let spec = component.spec();
        let mut results = Vec::new();
        for (cmd, payload, label, stage) in [
            (spec.final_cmd, FINAL_PAYLOAD, "final", "finalize"),
            (spec.reset, RESET_PAYLOAD, "reset", "reset"),
        ] {
            self.progress(
                component,
                stage,
                99,
                total_chunks,
                total_chunks,
                format!("{label} 0x{cmd:02x}"),
            );
            let mut ok = false;
            for attempt in 1..=self.config.final_reset_attempts {
                if self.stop_requested() {
                    return Err(Fail::Stopped);
                }
                if attempt > 1 {
                    self.sleep(self.config.final_reset_retry_sleep);
                }
                self.log(format!(
                    "{label} 0x{cmd:02x} ({}): tentativa {}/{}…",
                    component.code(),
                    attempt,
                    self.config.final_reset_attempts
                ));
                let short_payload = [payload];
                let req = match self
                    .session
                    .send(cmd, &short_payload[..short_write_payload_len(cmd)])
                {
                    Ok(req) => req,
                    Err(e) => {
                        self.log(format!("  erro ao enviar {label}: {e}"));
                        continue;
                    }
                };
                match self.wait_logged(&req, self.config.final_reset_timeout) {
                    Ok(parsed) if parsed.is_success() => {
                        self.log(format!("  {label} aceito (status={:?})", parsed.status));
                        ok = true;
                        break;
                    }
                    Ok(parsed) => {
                        let (code, text) = parsed.device_error().unwrap_or((0, ""));
                        self.log(format!(
                            "  {label}: erro do aparelho código={code} texto={text:?}"
                        ));
                    }
                    Err(SessionError::Transport(TransportError::Timeout)) => {
                        if self
                            .drain_logged(&req, self.config.final_reset_drain)
                            .is_some()
                        {
                            self.log(format!("  {label} aceito via resposta tardia"));
                            ok = true;
                            break;
                        }
                        self.log(format!("  {label}: timeout"));
                    }
                    Err(e) => self.log(format!("  {label}: {e}")),
                }
            }
            results.push((label, ok));
        }
        let failed: Vec<&str> = results
            .iter()
            .filter(|(_, ok)| !ok)
            .map(|(label, _)| *label)
            .collect();
        if failed.is_empty() {
            Ok(())
        } else {
            Err(Fail::Coded(
                UiErrorCode::VerifyFailed,
                format!(
                    "todos os chunks do {} foram aceitos, mas {} não foi confirmado após {} \
                     tentativas",
                    component.label(),
                    failed.join(" e "),
                    self.config.final_reset_attempts
                ),
            ))
        }
    }

    fn write_one(&mut self, component: Component, bin: &[u8]) -> Result<(), Fail> {
        let all_chunks = chunks(component, bin);
        let total = all_chunks.len();
        self.log(format!(
            "=== {}: {} bytes em {total} chunks ===",
            component.label(),
            bin.len()
        ));
        if component != Component::RxRadio {
            self.log(format!(
                "AVISO: {} ainda não foi validado fora do ACC; o caminho segue o protocolo \
                 decompilado, com retry e parada segura.",
                component.code()
            ));
        }
        self.progress(component, "preparing", 0, 0, total, String::new());

        if component.reset_dfu_cmd().is_some() {
            self.progress(component, "preparing-dfu", 0, 0, total, String::new());
            self.reset_dfu(component)?;
        }
        if self.stop_requested() {
            return Err(Fail::Stopped);
        }

        self.progress(component, "initiate", 0, 0, total, String::new());
        self.initiate(component)?;

        let mut sent_bytes = 0usize;
        let mut next_mark = 10usize;
        for (index, data) in all_chunks.iter().enumerate() {
            if self.stop_requested() {
                return Err(Fail::Stopped);
            }
            self.send_chunk(component, index, total, data)
                .map_err(|fail| match fail {
                    Fail::Stopped => Fail::Stopped,
                    Fail::Coded(code, m) => Fail::Coded(
                        code,
                        format!(
                            "{m} ({sent_bytes}/{} bytes enviados). Parando; a escrita NÃO será \
                     repetida automaticamente.",
                            bin.len()
                        ),
                    ),
                })?;
            sent_bytes += data.len();
            let percent = (sent_bytes * 100 / bin.len()) as u8;
            self.progress(
                component,
                "transfer",
                percent.min(99),
                index + 1,
                total,
                String::new(),
            );
            if percent as usize >= next_mark {
                self.log(format!(
                    "  progresso {}: {percent}% ({}/{total} chunks, {sent_bytes}/{} bytes)",
                    component.code(),
                    index + 1,
                    bin.len()
                ));
                next_mark += 10;
            }
        }
        self.log(format!(
            "Todos os {total} chunks do {} aceitos ({} bytes).",
            component.code(),
            bin.len()
        ));

        self.final_and_reset(component, total)?;
        self.progress(component, "done", 100, total, total, String::new());
        self.log(format!("=== {} concluído ===", component.label()));
        Ok(())
    }

    /// TX_MCU volta ao PID normal; RX_MCU espera o headset responder.
    fn after_component(&mut self, component: Component, has_next: bool) -> Result<(), Fail> {
        match component {
            Component::TxMcu => {
                self.log(format!(
                    "aguardando a base voltar ao modo normal (PID 0x{:04X})…",
                    self.model.pid_normal()
                ));
                match self
                    .session
                    .transport
                    .reconnect(self.model.pid_normal(), self.config.reconnect_timeout)
                {
                    Ok(info) => self.log(format!("base de volta ao normal: {info}")),
                    Err(e) => {
                        if has_next {
                            return Err(Fail::Coded(
                                UiErrorCode::WriteFailed,
                                format!(
                                    "TX_MCU gravado, mas a base não voltou ao PID normal \
                                     (0x{:04X}): {e}. Parando antes dos próximos componentes.",
                                    self.model.pid_normal()
                                ),
                            ));
                        }
                        self.log(format!(
                            "AVISO: a base ainda não voltou ao PID normal ({e}); confira o \
                             estado em alguns segundos."
                        ));
                    }
                }
            }
            Component::RxMcu if has_next => {
                self.log("aguardando o headset voltar a responder (0x83)…".into());
                let deadline = std::time::Instant::now() + self.config.poll_after_rx_mcu_timeout;
                loop {
                    if self.stop_requested() {
                        return Err(Fail::Stopped);
                    }
                    match self.transact(
                        crate::versions::CMD_HEADSET_MAIN,
                        &[RESET_PAYLOAD],
                        Duration::from_secs(3),
                    ) {
                        Ok(parsed) if parsed.is_success() => {
                            self.log("headset respondendo de novo.".into());
                            break;
                        }
                        _ => {
                            if std::time::Instant::now() >= deadline {
                                self.log(
                                    "AVISO: headset ainda não respondeu ao 0x83; o initiate \
                                     do próximo componente tem timeout generoso e vai confirmar."
                                        .into(),
                                );
                                break;
                            }
                            self.sleep(Duration::from_secs(1));
                        }
                    }
                }
            }
            _ => {}
        }
        if has_next {
            self.sleep(self.config.inter_component_sleep);
        }
        Ok(())
    }
}

const HARD_RESET_HINT: &str = "Se o headset não responder ou Dolby/preset sumirem: tire da base, \
    segure Game + Dolby por 30 s, religue, reencaixe e confira. Depois leia o estado para \
    confirmar antes de tentar de novo.";

/// Grava na ordem fixa do ACC, uma única vez: falha/parada não repete.
pub fn write_components<T: Transport>(
    model: Model,
    session: &mut Session<T>,
    components: &[Component],
    bins: &Bins,
    stop: &AtomicBool,
    config: &WriteConfig,
    on_event: &mut dyn FnMut(WriteEvent),
) -> WriteOutcome {
    let mut writer = Writer {
        model,
        session,
        stop,
        config,
        on_event,
    };

    // Ordem fixa + sem duplicados, independente da ordem pedida.
    let ordered: Vec<Component> = WRITE_ORDER
        .iter()
        .copied()
        .filter(|c| components.contains(c))
        .collect();

    let fail_early =
        |writer: &mut Writer<'_, T>, code: UiErrorCode, message: String| -> WriteOutcome {
            writer.log(format!("FALHA: {message}"));
            WriteOutcome {
                success: false,
                stopped: false,
                error_code: Some(code),
                message,
                completed: Vec::new(),
                failed_component: None,
            }
        };

    if ordered.is_empty() {
        return fail_early(
            &mut writer,
            UiErrorCode::NoComponents,
            "nenhum componente selecionado.".into(),
        );
    }
    // Tamanhos e allowlist conferidos antes de enviar qualquer byte.
    for c in &ordered {
        let (got, want) = (bins.get(*c).len(), c.expected_size_for(model));
        if got != want {
            return fail_early(
                &mut writer,
                UiErrorCode::InvalidPackage,
                format!(
                    "bin do {} com {got} bytes (esperado {want}); abortando sem enviar nada.",
                    c.label()
                ),
            );
        }
    }
    for c in &ordered {
        for cmd in c.write_commands() {
            if !writer.session.is_allowed(cmd) {
                return fail_early(
                    &mut writer,
                    UiErrorCode::Internal,
                    format!(
                        "comando 0x{cmd:02x} do {} fora da allowlist da sessão; abortando.",
                        c.code()
                    ),
                );
            }
        }
        if let Some(df) = c.reset_dfu_cmd() {
            if !writer.session.is_allowed(df) {
                return fail_early(
                    &mut writer,
                    UiErrorCode::Internal,
                    format!("RESET_DFU 0x{df:02x} fora da allowlist da sessão; abortando."),
                );
            }
        }
    }
    if writer.session.transport.current_pid() == Some(model.pid_bootloader())
        && !ordered.contains(&Component::TxMcu)
    {
        return fail_early(
            &mut writer,
            UiErrorCode::DeviceBusy,
            format!(
                "a base está em modo bootloader (PID 0x{:04X}); grave o TX_MCU ou reconecte a \
                 base antes de gravar outros componentes.",
                model.pid_bootloader()
            ),
        );
    }

    writer.log(format!(
        "Plano de gravação (ordem fixa): {}",
        ordered
            .iter()
            .map(|c| c.code())
            .collect::<Vec<_>>()
            .join(" → ")
    ));

    let mut completed: Vec<Component> = Vec::new();
    for (i, component) in ordered.iter().enumerate() {
        let has_next = i + 1 < ordered.len();
        let result = writer
            .write_one(*component, bins.get(*component))
            .map(|()| {
                completed.push(*component);
            })
            .and_then(|()| writer.after_component(*component, has_next));
        match result {
            Ok(()) => {}
            Err(Fail::Stopped) => {
                let message = format!(
                    "Gravação interrompida a pedido durante o {} (parada segura: nenhum \
                     comando a mais foi enviado). Concluídos: {}. A escrita não será \
                     repetida automaticamente. {}",
                    component.label(),
                    if completed.is_empty() {
                        "nenhum".to_string()
                    } else {
                        completed
                            .iter()
                            .map(|c| c.code())
                            .collect::<Vec<_>>()
                            .join(", ")
                    },
                    if component.is_headset() {
                        HARD_RESET_HINT
                    } else {
                        ""
                    }
                );
                writer.log(message.clone());
                writer.progress(*component, "stopped", 0, 0, 0, String::new());
                return WriteOutcome {
                    success: false,
                    stopped: true,
                    error_code: Some(UiErrorCode::Stopped),
                    message,
                    completed,
                    failed_component: Some(*component),
                };
            }
            Err(Fail::Coded(code, message)) => {
                let message = format!(
                    "{message} Concluídos antes da falha: {}. {}",
                    if completed.is_empty() {
                        "nenhum".to_string()
                    } else {
                        completed
                            .iter()
                            .map(|c| c.code())
                            .collect::<Vec<_>>()
                            .join(", ")
                    },
                    if component.is_headset() {
                        HARD_RESET_HINT
                    } else {
                        ""
                    }
                );
                writer.log(format!("FALHA: {message}"));
                writer.progress(*component, "failed", 0, 0, 0, code.coded(&message));
                return WriteOutcome {
                    success: false,
                    stopped: false,
                    error_code: Some(code),
                    message,
                    completed,
                    failed_component: Some(*component),
                };
            }
        }
    }

    let message = format!(
        "Gravação concluída: {}.",
        completed
            .iter()
            .map(|c| c.code())
            .collect::<Vec<_>>()
            .join(", ")
    );
    writer.log(message.clone());
    WriteOutcome {
        success: true,
        stopped: false,
        error_code: None,
        message,
        completed,
        failed_component: None,
    }
}
