//! Testes offline do protocolo com transporte fake (sem hardware).

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use a50_protocol::component::chunk_sizes;
use a50_protocol::report::{HID_ERROR_SLAVE_ERROR_RESPONSE, HID_ERROR_SLAVE_TIMEOUT};
use a50_protocol::session::{read_allowlist, write_allowlist};
use a50_protocol::*;

// ---------------------------------------------------------------- fake ---

#[derive(Clone)]
enum Outcome {
    /// Sucesso com o status dado e len 0 (como o initiate real responde).
    Ok(u8),
    SlaveError,
    DeviceError(i32, &'static str),
    Timeout,
    /// Primeiro read dá timeout, depois sucesso tardio casado (drenagem).
    LateOk,
    WrongSeqThenOk,
    Raw([u8; 64]),
}

struct FakeTransport {
    outcomes: VecDeque<Outcome>,
    pending: VecDeque<Result<Vec<u8>, TransportError>>,
    sent: Vec<[u8; 64]>,
    pid: u16,
    reconnects: Vec<u16>,
}

impl FakeTransport {
    fn new(outcomes: Vec<Outcome>) -> Self {
        FakeTransport {
            outcomes: outcomes.into(),
            pending: VecDeque::new(),
            sent: Vec::new(),
            pid: PID_NORMAL,
            reconnects: Vec::new(),
        }
    }

    fn cmds(&self) -> Vec<u8> {
        self.sent.iter().map(|r| r[0]).collect()
    }
}

fn wire_response(status: u8, seq: u8, len_field: u8) -> Vec<u8> {
    let mut raw = vec![0u8; 64];
    raw[0] = REPORT_ID;
    raw[1] = status;
    raw[2] = ((seq & 3) << 6) | (len_field & 0x3F);
    raw
}

fn wire_error(seq: u8, code: i32, text: &str) -> Vec<u8> {
    let mut raw = wire_response(1, seq, 0);
    raw[3..7].copy_from_slice(&code.to_le_bytes());
    raw[7..7 + text.len()].copy_from_slice(text.as_bytes());
    raw
}

impl Transport for FakeTransport {
    fn write_wire(&mut self, wire: &[u8; 64]) -> Result<(), TransportError> {
        assert_eq!(wire[0], REPORT_ID, "fio precisa começar com reportId=2");
        let report = from_wire(wire);
        self.sent.push(report);
        let seq = (report[1] >> 6) & 3;
        let outcome = self.outcomes.pop_front().unwrap_or(Outcome::Ok(2));
        match outcome {
            Outcome::Ok(status) => self.pending.push_back(Ok(wire_response(status, seq, 0))),
            Outcome::SlaveError => self.pending.push_back(Ok(wire_error(
                seq,
                HID_ERROR_SLAVE_ERROR_RESPONSE,
                "HID_ERROR_SLAVE_ERROR_RESPONSE",
            ))),
            Outcome::DeviceError(code, text) => {
                self.pending.push_back(Ok(wire_error(seq, code, text)))
            }
            Outcome::Timeout => {}
            Outcome::LateOk => {
                self.pending.push_back(Err(TransportError::Timeout));
                self.pending.push_back(Ok(wire_response(0, seq, 0)));
            }
            Outcome::WrongSeqThenOk => {
                self.pending
                    .push_back(Ok(wire_response(0, (seq + 1) & 3, 0)));
                self.pending.push_back(Ok(wire_response(0, seq, 0)));
            }
            Outcome::Raw(mut resp) => {
                resp[1] = (resp[1] & 0x3F) | (seq << 6);
                self.pending.push_back(Ok(to_wire(&resp).to_vec()));
            }
        }
        Ok(())
    }

    fn read_wire(&mut self, _timeout: Duration) -> Result<Vec<u8>, TransportError> {
        self.pending
            .pop_front()
            .unwrap_or(Err(TransportError::Timeout))
    }

    fn current_pid(&self) -> Option<u16> {
        Some(self.pid)
    }

    fn reconnect(&mut self, pid: u16, _timeout: Duration) -> Result<String, TransportError> {
        self.pid = pid;
        self.reconnects.push(pid);
        Ok(format!("fake VID_9886 PID_{pid:04X}"))
    }

    fn interface_info(&self) -> Option<String> {
        Some(format!("fake PID_{:04X}", self.pid))
    }
}

fn fast_config() -> WriteConfig {
    // Timeouts curtos mas não-zero p/ a espera/drenagem ler a fila.
    let z = Duration::ZERO;
    let t = Duration::from_millis(50);
    WriteConfig {
        initiate_timeout: t,
        initiate_attempts: 3,
        initiate_retry_sleep: z,
        initiate_drain: t,
        chunk_timeouts: vec![t; 5],
        chunk_retry_sleep: z,
        chunk_drain: t,
        final_reset_timeout: t,
        final_reset_attempts: 3,
        final_reset_retry_sleep: z,
        final_reset_drain: t,
        reset_dfu_headset_wait: z,
        reconnect_timeout: z,
        inter_component_sleep: z,
        poll_after_rx_mcu_timeout: z,
    }
}

fn fake_bins() -> Bins {
    Bins {
        tx_mcu: vec![0x11; 344_064],
        tx_radio: vec![0x22; 65_554],
        rx_mcu: vec![0x33; 49_424],
        rx_radio: (0..65_562).map(|i| (i % 251) as u8).collect(),
    }
}

fn run_write(
    outcomes: Vec<Outcome>,
    components: &[Component],
) -> (WriteOutcome, FakeTransport, Vec<WriteEvent>) {
    let session = Session::new(FakeTransport::new(outcomes), write_allowlist(components));
    let mut session = session;
    let stop = AtomicBool::new(false);
    let mut events = Vec::new();
    let outcome = write_components(
        Model::Mimas,
        &mut session,
        components,
        &fake_bins(),
        &stop,
        &fast_config(),
        &mut |e| events.push(e),
    );
    (outcome, session.transport, events)
}

// ------------------------------------------------------------- report ---

#[test]
fn report_e_wire() {
    let rep = build_report(0xF8, 2, &[100]);
    assert_eq!(rep[0], 0xF8);
    assert_eq!(rep[1], (2 << 6) | 1);
    assert_eq!(rep[2], 100);
    assert!(rep[3..].iter().all(|b| *b == 0));

    let wire = to_wire(&rep);
    assert_eq!(wire.len(), 64);
    assert_eq!(wire[0], 2, "reportId=2 no fio");
    assert_eq!(&wire[1..], &rep[..63], "report lógico truncado p/ 63");

    let back = from_wire(&wire);
    assert_eq!(&back[..63], &rep[..63]);
    assert_eq!(back[63], 0);
}

#[test]
fn parse_resposta_sucesso_len0_erro_e_seq() {
    let req = build_report(0xF8, 1, &[100]);

    // O caso que quebra o ACC: sucesso status 0 com len 0.
    let mut resp = [0u8; 64];
    resp[0] = 0;
    resp[1] = 1 << 6;
    let parsed = parse_response(&req, &resp);
    assert!(parsed.is_success());
    assert_eq!(parsed.len_field, 0);

    resp[0] = 2;
    assert!(parse_response(&req, &resp).is_success());

    resp[0] = 1;
    resp[2..6].copy_from_slice(&HID_ERROR_SLAVE_ERROR_RESPONSE.to_le_bytes());
    resp[6..6 + 30].copy_from_slice(b"HID_ERROR_SLAVE_ERROR_RESPONSE");
    let parsed = parse_response(&req, &resp);
    assert_eq!(
        parsed.device_error(),
        Some((16777218, "HID_ERROR_SLAVE_ERROR_RESPONSE"))
    );

    resp[1] = 2 << 6;
    let parsed = parse_response(&req, &resp);
    assert_eq!(parsed.outcome, ResponseOutcome::WrongSeq);
    assert!(!parsed.seq_ok);

    assert!(matches!(
        parse_response(&req, &[0]).outcome,
        ResponseOutcome::Malformed { .. }
    ));
    resp[0] = 7;
    resp[1] = 1 << 6;
    assert!(matches!(
        parse_response(&req, &resp).outcome,
        ResponseOutcome::Malformed { status: Some(7) }
    ));
}

#[test]
fn chunking_e_len_field_de_todos_os_componentes() {
    // (componente, tamanho, nº chunks, dados cheio, len cheio, último, len último)
    let cases = [
        (Component::TxMcu, 344_064, 5735, 60, 60, 24, 24),
        (Component::TxRadio, 65_554, 2049, 32, 32, 18, 18),
        (Component::RxMcu, 49_424, 853, 58, 59, 8, 9),
        (Component::RxRadio, 65_562, 2049, 32, 33, 26, 27),
    ];
    for (component, size, count, full, full_len, last, last_len) in cases {
        let sizes = chunk_sizes(component, size);
        assert_eq!(sizes.len(), count, "{}", component.code());
        assert_eq!(sizes.iter().sum::<usize>(), size);
        assert_eq!(sizes[0], full);
        assert_eq!(*sizes.last().unwrap(), last);
        assert_eq!(
            chunk_len_field(component.spec().chunk, full),
            full_len,
            "len cheio {}",
            component.code()
        );
        assert_eq!(chunk_len_field(component.spec().chunk, last), last_len);

        // Chunk cheio: slave com prefixo 0x0a, base SEM (prefixo na
        // base corrompe a imagem: NO_APP no final).
        let data = vec![0xABu8; full];
        let rep = build_chunk_report(component, 3, &data);
        assert_eq!(rep[0], component.spec().chunk);
        assert_eq!(rep[1], (3 << 6) | full_len);
        if component.is_headset() {
            assert_eq!(rep[2], 0x0A);
            assert_eq!(&rep[3..3 + full], &data[..]);
        } else {
            assert_eq!(&rep[2..2 + full], &data[..]);
        }
    }
    // len = dados + (cmd >> 7), cmd sem sinal
    assert_eq!(chunk_len_field(0xF9, 32), 33); // validado em hardware
    assert_eq!(chunk_len_field(0x43, 60), 60);
    assert_eq!(chunk_len_field(0x49, 32), 32);
    // Payload curto só em slave: initiate/final/reset da base = len 0
    assert_eq!(a50_protocol::short_write_payload_len(0x42), 0);
    assert_eq!(a50_protocol::short_write_payload_len(0x44), 0);
    assert_eq!(a50_protocol::short_write_payload_len(0x01), 0);
    assert_eq!(a50_protocol::short_write_payload_len(0x02), 0);
    assert_eq!(a50_protocol::short_write_payload_len(0xF8), 1);
    assert_eq!(a50_protocol::short_write_payload_len(0xFA), 1);
    assert_eq!(a50_protocol::short_write_payload_len(0x81), 1);
    assert_eq!(a50_protocol::short_write_payload_len(0x82), 1);
}

// ----------------------------------------------------------- allowlist ---

#[test]
fn allowlist_por_operacao() {
    let mut session = Session::new(FakeTransport::new(vec![]), read_allowlist());
    for cmd in [0xF8, 0xF9, 0xFA, 0x81, 0x42, 0x02, 0x5B, 0xFC] {
        assert!(
            matches!(session.send(cmd, &[0x0A]), Err(SessionError::Allowlist(c)) if c == cmd),
            "cmd 0x{cmd:02x} deveria ser recusado"
        );
    }
    assert!(session.transport.sent.is_empty(), "nada pode ter saído");
    for cmd in READ_COMMANDS {
        assert!(session.is_allowed(cmd));
    }

    let session = Session::new(
        FakeTransport::new(vec![]),
        write_allowlist(&[Component::RxRadio]),
    );
    for cmd in [0xF8, 0xF9, 0xFA, 0x81] {
        assert!(session.is_allowed(cmd));
    }
    for cmd in [
        0x42, 0x43, 0x44, 0x48, 0x49, 0x4A, 0xF2, 0xF3, 0xF4, 0x01, 0x02, 0x82, 0x5B, 0xFC,
    ] {
        assert!(
            !session.is_allowed(cmd),
            "0x{cmd:02x} fora da allowlist RX_RADIO"
        );
    }

    let session = Session::new(
        FakeTransport::new(vec![]),
        write_allowlist(&[Component::TxMcu]),
    );
    assert!(session.is_allowed(0x02));
    assert!(!session.is_allowed(0x82));
}

// ----------------------------------------------------------------- afw ---

fn repo_path(rel: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(rel)
}

/// Entradas de um `.afw` sintético: bins com tamanhos exatos do
/// modelo e conteúdo determinístico + `afw_notes.txt`. Nenhum
/// binário Astro entra no repositório p/ testar o parse.
fn synthetic_entries(model: Model) -> Vec<(String, Vec<u8>)> {
    let versions = [
        (Component::TxMcu, 35155),
        (Component::TxRadio, 43),
        (Component::RxMcu, 34843),
        (Component::RxRadio, 43),
    ];
    let mut entries: Vec<(String, Vec<u8>)> = versions
        .iter()
        .enumerate()
        .map(|(i, (component, version))| {
            let size = component.expected_size_for(model);
            let data: Vec<u8> = (0..size).map(|n| ((n + i * 37) % 251) as u8).collect();
            (
                format!(
                    "{}_v{version}_sintetico.bin",
                    component.bin_prefix_for(model)
                ),
                data,
            )
        })
        .collect();
    entries.push(("afw_notes.txt".into(), b"sintetico\n".to_vec()));
    entries
}

/// ZIP com entradas stored e o 1º header local `AG` em vez de `PK`,
/// como o `.afw` do ACC.
fn build_synthetic_afw(entries: &[(String, Vec<u8>)]) -> Vec<u8> {
    use a50_protocol::afw::crc32;

    let mut zip = Vec::new();
    let mut central = Vec::new();
    for (index, (name, data)) in entries.iter().enumerate() {
        let offset = zip.len();
        let crc = crc32(data);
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
    zip
}

#[test]
fn parse_afw_sintetico_ag_mimas() {
    let entries = synthetic_entries(Model::Mimas);
    let bytes = build_synthetic_afw(&entries);
    assert_eq!(&bytes[..2], b"AG");
    let pkg = parse_afw(
        &bytes,
        Some("mimas_190705151435_tm-35155_tr-43_rm-34843_rr-43.afw"),
    )
    .expect("parse do .afw sintético");
    assert_eq!(pkg.model, Model::Mimas);
    assert_eq!(
        pkg.targets,
        Targets {
            tx_mcu: 35155,
            tx_radio: 43,
            rx_mcu: 34843,
            rx_radio: 43,
        }
    );
    pkg.bins.validate_sizes().unwrap();
    assert_eq!(pkg.notes.as_deref(), Some("sintetico\n"));
    // Bins extraídos == os sintéticos que entraram.
    for (component, entry) in WRITE_ORDER.iter().zip(&entries) {
        assert_eq!(pkg.bins.get(*component), &entry.1[..], "{}", entry.0);
    }
}

#[test]
fn parse_afw_sintetico_europa_detecta_modelo() {
    let bytes = build_synthetic_afw(&synthetic_entries(Model::Europa));
    let pkg = parse_afw(&bytes, None).expect("parse Europa sintético");
    assert_eq!(pkg.model, Model::Europa);
    pkg.bins.validate_sizes_for(Model::Europa).unwrap();
}

#[test]
fn parse_afw_rejeita_lixo_versao_crc_e_estrutura() {
    assert!(parse_afw(b"nao e um afw", None).is_err());
    assert!(parse_afw(&[], None).is_err());

    let entries = synthetic_entries(Model::Mimas);
    let bytes = build_synthetic_afw(&entries);

    // Versão do nome do pacote divergindo dos bins.
    let err = parse_afw(&bytes, Some("mimas_x_tm-99999_tr-43_rm-34843_rr-43.afw")).unwrap_err();
    assert!(matches!(
        err,
        AfwError::VersionMismatch {
            component: Component::TxMcu,
            ..
        }
    ));
    // Forma merged dos rádios no nome é aceita.
    assert!(parse_afw(
        &bytes,
        Some("merged_mimas_000000000000_tm-35155_rm-34843_tr-0,0,43_rr-0,0,43.afw")
    )
    .is_ok());

    // Byte virado dentro de um bin stored: CRC32 não bate.
    let mut corrupt = bytes.clone();
    let pos = corrupt.len() / 2;
    corrupt[pos] ^= 0xFF;
    assert!(matches!(
        parse_afw(&corrupt, None),
        Err(AfwError::CorruptZip(_))
    ));

    // Sem um dos bins.
    let missing: Vec<_> = entries
        .iter()
        .filter(|(name, _)| !name.starts_with("avnerarx"))
        .cloned()
        .collect();
    assert!(matches!(
        parse_afw(&build_synthetic_afw(&missing), None),
        Err(AfwError::MissingBin(Component::RxRadio))
    ));

    // Entrada inesperada e bin duplicado.
    let mut extra = entries.clone();
    extra.push(("surpresa.bin".into(), vec![0u8; 8]));
    assert!(matches!(
        parse_afw(&build_synthetic_afw(&extra), None),
        Err(AfwError::UnexpectedEntry(_))
    ));
    let mut duplicated = entries.clone();
    duplicated.push(entries[0].clone());
    assert!(matches!(
        parse_afw(&build_synthetic_afw(&duplicated), None),
        Err(AfwError::DuplicateBin(Component::TxMcu))
    ));

    // Tamanho errado de bin.
    let mut wrong_size = entries.clone();
    wrong_size[1].1.truncate(100);
    assert!(matches!(
        parse_afw(&build_synthetic_afw(&wrong_size), None),
        Err(AfwError::BadSize {
            component: Component::TxRadio,
            ..
        })
    ));
}

#[test]
fn parse_afw_reais_fora_do_repo_se_existirem() {
    // .afw reais (deflate) ficam fora do repositório; sem eles, pula.
    // O sintético acima cobre o parse em qualquer máquina/CI.
    let cases = [
        (
            "../../../backup/mimas_190705151435_tm-35155_tr-43_rm-34843_rr-43.afw",
            "mimas_190705151435_tm-35155_tr-43_rm-34843_rr-43.afw",
            Targets {
                tx_mcu: 35155,
                tx_radio: 43,
                rx_mcu: 34843,
                rx_radio: 43,
            },
        ),
        (
            "../../../backup/mimas_220420021220_tm-40372_tr-43_rm-39964_rr-43.afw",
            "mimas_220420021220_tm-40372_tr-43_rm-39964_rr-43.afw",
            Targets {
                tx_mcu: 40372,
                tx_radio: 43,
                rx_mcu: 39964,
                rx_radio: 43,
            },
        ),
    ];
    for (path, filename, targets) in cases {
        let Ok(bytes) = std::fs::read(repo_path(path)) else {
            continue;
        };
        assert_eq!(&bytes[..2], b"AG");
        let pkg = parse_afw(&bytes, Some(filename)).expect("parse do .afw real");
        assert_eq!(pkg.model, Model::Mimas);
        assert_eq!(pkg.targets, targets);
        pkg.bins.validate_sizes().unwrap();
        assert!(pkg.notes.is_some(), "afw_notes.txt presente");
    }
}

// -------------------------------------------------------------- escrita ---

#[test]
fn escrita_simulada_completa_rx_radio() {
    // Initiate responde status 0 len 0 (o caso real); resto status 2.
    let (outcome, transport, events) = run_write(vec![Outcome::Ok(0)], &[Component::RxRadio]);
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(outcome.completed, vec![Component::RxRadio]);

    let cmds = transport.cmds();
    assert_eq!(cmds[0], 0xF8, "initiate");
    assert_eq!(&cmds[1..2050], &[0xF9u8; 2049][..], "2049 chunks");
    assert_eq!(&cmds[2050..], &[0xFA, 0x81], "final + reset");

    let bins = fake_bins();
    let sizes = chunk_sizes(Component::RxRadio, bins.rx_radio.len());
    let mut reassembled = Vec::new();
    for (report, size) in transport.sent[1..2050].iter().zip(&sizes) {
        assert_eq!(report[2], 0x0A, "prefixo do chunk");
        reassembled.extend_from_slice(&report[3..3 + size]);
    }
    assert_eq!(reassembled, bins.rx_radio);

    let last_progress = events.iter().rev().find_map(|e| match e {
        WriteEvent::Progress { percent, stage, .. } => Some((*percent, stage.clone())),
        _ => None,
    });
    assert_eq!(last_progress, Some((100, "done".to_string())));
}

#[test]
fn slave_error_no_initiate_rx_radio_sonda_chunk0() {
    let (outcome, transport, _events) = run_write(vec![Outcome::SlaveError], &[Component::RxRadio]);
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(transport.cmds()[0], 0xF8);
    assert_eq!(transport.cmds()[1], 0xF9, "sondou com o chunk 0");
}

#[test]
fn initiate_timeout_com_resposta_tardia_drenada() {
    let (outcome, transport, _events) = run_write(vec![Outcome::LateOk], &[Component::RxRadio]);
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(transport.cmds().iter().filter(|c| **c == 0xF8).count(), 1);
}

#[test]
fn resposta_de_outro_seq_e_ignorada() {
    let (outcome, _transport, events) =
        run_write(vec![Outcome::WrongSeqThenOk], &[Component::RxRadio]);
    assert!(outcome.success, "{}", outcome.message);
    assert!(events.iter().any(|e| matches!(
        e,
        WriteEvent::Log(line) if line.contains("outro seq")
    )));
}

#[test]
fn chunk_com_retry_e_chunk_tardio_sem_reenvio() {
    let (outcome, transport, _e) = run_write(
        vec![Outcome::Ok(0), Outcome::SlaveError],
        &[Component::RxRadio],
    );
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(
        transport.cmds().iter().filter(|c| **c == 0xF9).count(),
        2050,
        "chunk 0 reenviado uma vez"
    );

    let (outcome, transport, _e) =
        run_write(vec![Outcome::Ok(0), Outcome::LateOk], &[Component::RxRadio]);
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(
        transport.cmds().iter().filter(|c| **c == 0xF9).count(),
        2049
    );
}

#[test]
fn parada_segura_em_falha_de_chunk() {
    let mut outcomes = vec![Outcome::Ok(0)];
    outcomes.extend(vec![Outcome::Ok(2); 10]);
    outcomes.extend(vec![Outcome::SlaveError; 5]);
    let (outcome, transport, _e) = run_write(outcomes, &[Component::RxRadio]);
    assert!(!outcome.success);
    assert!(!outcome.stopped);
    assert_eq!(outcome.failed_component, Some(Component::RxRadio));
    assert!(
        outcome.message.contains("chunk 11/2049"),
        "{}",
        outcome.message
    );
    assert!(outcome.message.contains("NÃO será repetida"));
    let cmds = transport.cmds();
    assert_eq!(cmds.iter().filter(|c| **c == 0xF9).count(), 15);
    assert!(!cmds.contains(&0xFA), "sem final após falha");
    assert_eq!(
        cmds.iter().filter(|c| **c == 0x81).count(),
        0,
        "sem reset após falha de chunk"
    );
}

#[test]
fn parada_a_pedido_entre_chunks() {
    let mut session = Session::new(
        FakeTransport::new(vec![Outcome::Ok(0)]),
        write_allowlist(&[Component::RxRadio]),
    );
    let stop = Arc::new(AtomicBool::new(false));
    let stop_in_callback = stop.clone();
    let outcome = write_components(
        Model::Mimas,
        &mut session,
        &[Component::RxRadio],
        &fake_bins(),
        &stop,
        &fast_config(),
        &mut move |event| {
            if let WriteEvent::Progress { chunk, .. } = event {
                if chunk >= 5 {
                    stop_in_callback.store(true, Ordering::SeqCst);
                }
            }
        },
    );
    assert!(!outcome.success);
    assert!(outcome.stopped);
    let cmds = session.transport.cmds();
    assert!(!cmds.contains(&0xFA), "parada segura não envia final");
    assert!(cmds.iter().filter(|c| **c == 0xF9).count() <= 6);
}

#[test]
fn ordem_fixa_tx_antes_de_rx() {
    let (outcome, transport, _e) = run_write(vec![], &[Component::RxRadio, Component::TxRadio]);
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(
        outcome.completed,
        vec![Component::TxRadio, Component::RxRadio]
    );
    let cmds = transport.cmds();
    assert_eq!(cmds[0], 0x48, "initiate TX_RADIO primeiro");
    let pos_rx = cmds.iter().position(|c| *c == 0xF8).unwrap();
    let pos_tx_final = cmds.iter().position(|c| *c == 0x4A).unwrap();
    assert!(pos_tx_final < pos_rx);
}

#[test]
fn tx_mcu_simulado_com_reset_dfu_e_reenumeracao() {
    let (outcome, transport, _e) = run_write(vec![], &[Component::TxMcu]);
    assert!(outcome.success, "{}", outcome.message);
    let cmds = transport.cmds();
    assert_eq!(cmds[0], 0x02, "RESET_DFU da base");
    assert_eq!(cmds[1], 0x42, "initiate TX_MCU");
    assert_eq!(cmds.iter().filter(|c| **c == 0x43).count(), 5735);
    assert_eq!(&cmds[cmds.len() - 2..], &[0x44, 0x01], "final + reset");
    assert_eq!(
        transport.reconnects,
        vec![PID_BOOTLOADER, PID_NORMAL],
        "bootloader para gravar, normal ao terminar"
    );
}

#[test]
fn slave_timeout_no_chunk_tem_retry() {
    // ACC aceita slave timeout em chunk RX num estado que não
    // conhecemos; nós tentamos de novo.
    let (outcome, transport, _e) = run_write(
        vec![
            Outcome::Ok(0),
            Outcome::DeviceError(HID_ERROR_SLAVE_TIMEOUT, "HID_ERROR_SLAVE_TIMEOUT"),
        ],
        &[Component::RxRadio],
    );
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(
        transport.cmds().iter().filter(|c| **c == 0xF9).count(),
        2050
    );
}

// -------------------------------------------------------------- versões ---

fn main_version_resp(version: i32) -> [u8; 64] {
    let mut resp = [0u8; 64];
    resp[0] = 2;
    resp[23..27].copy_from_slice(&version.to_le_bytes());
    resp
}

fn byte_resp(value: u8) -> [u8; 64] {
    let mut resp = [0u8; 64];
    resp[0] = 2;
    resp[2] = value;
    resp
}

#[test]
fn leitura_de_versoes_com_fallback() {
    // 0x54 ok, 0x03 base 35155, 0x55 rádio 43, 0x83 slave error,
    // 0xda fallback 34843, 0xd6 rádio 0 (o ".0"), 0x7c bateria 87.
    let mut fallback = [0u8; 64];
    fallback[0] = 2;
    fallback[2..4].copy_from_slice(&34843u16.to_le_bytes());
    let outcomes = vec![
        Outcome::Raw(byte_resp(0b11)),
        Outcome::Raw(main_version_resp(35155)),
        Outcome::Raw(byte_resp(43)),
        Outcome::SlaveError,
        Outcome::Raw(fallback),
        Outcome::Raw(byte_resp(0)),
        Outcome::Raw(byte_resp(87)),
    ];
    let mut session = Session::new(FakeTransport::new(outcomes), read_allowlist());
    let mut logs = Vec::new();
    let versions = read_versions(&mut session, Duration::from_millis(50), &mut |l| {
        logs.push(l)
    });
    assert_eq!(versions.base_main, Some(35155));
    assert_eq!(versions.base_radio, Some(43));
    assert_eq!(versions.headset_main, Some(34843));
    assert_eq!(versions.headset_radio, Some(0));
    assert_eq!(
        versions.battery,
        Some(Battery {
            percent: 87,
            charging: false
        })
    );
    assert!(versions.activity_ok && versions.any_ok);
    assert_eq!(
        versions.headset_status,
        Some(HeadsetStatus {
            docked: true,
            on: true
        })
    );
    assert_eq!(
        session.transport.cmds(),
        vec![0x54, 0x03, 0x55, 0x83, 0xDA, 0xD6, 0x7C]
    );
}

#[test]
fn bateria_bit_7_e_carregando_e_percentual_limitado_a_100() {
    // (byte cru, percentual, carregando): 202/203 são 74%/75% carregando,
    // não 202%/203%; acima de 100 nos bits de carga limita a 100.
    for (byte, percent, charging) in [
        (202u8, 74u32, true),
        (203, 75, true),
        (100, 100, false),
        (228, 100, true),
        (0, 0, false),
        (128, 0, true),
        (255, 100, true),
    ] {
        assert_eq!(
            decode_battery(&byte_resp(byte)),
            Battery { percent, charging },
            "byte {byte}"
        );
    }
    let versions = DeviceVersions {
        battery: Some(Battery {
            percent: 74,
            charging: true,
        }),
        ..Default::default()
    };
    assert!(versions.summary().contains("bateria 74% carregando"));
}

#[test]
fn status_do_headset_bits_encaixado_e_ligado() {
    for (byte, docked, on) in [
        (0u8, false, false),
        (0b01, true, false),
        (0b10, false, true),
        (0b11, true, true),
        (0b1111_1100, false, false),
    ] {
        let status = decode_headset_status(&byte_resp(byte));
        assert_eq!(status, HeadsetStatus { docked, on }, "byte {byte:#b}");
        assert_eq!(status.present(), docked || on);
    }
}

#[test]
fn leitura_leve_do_polling_so_atividade_bateria_e_radio() {
    // Polling de 1 s: 0x54 status (encaixado, desligado = bit 0),
    // 0x7c bateria (202 = 74% carregando), 0xd6 rádio do headset.
    // Nada de versões principais. Encaixado carregando é presença.
    let outcomes = vec![
        Outcome::Raw(byte_resp(0b01)),
        Outcome::Raw(byte_resp(202)),
        Outcome::Raw(byte_resp(43)),
    ];
    let mut session = Session::new(FakeTransport::new(outcomes), read_allowlist());
    let live = read_live(&mut session, Duration::from_millis(50), &mut |_| {});
    assert!(live.activity_ok && live.any_ok && live.headset_responding());
    assert_eq!(
        live.battery,
        Some(Battery {
            percent: 74,
            charging: true
        })
    );
    assert_eq!(live.headset_radio, Some(43));
    assert_eq!(session.transport.cmds(), vec![0x54, 0x7C, 0xD6]);

    // Headset desligado fora da base: a base responde status 0 e
    // bateria/rádio cacheados — presença negativa manda, mesmo com
    // os valores cacheados presentes na leitura crua.
    let outcomes = vec![
        Outcome::Raw(byte_resp(0)),
        Outcome::Raw(byte_resp(87)),
        Outcome::Raw(byte_resp(43)),
    ];
    let mut session = Session::new(FakeTransport::new(outcomes), read_allowlist());
    let live = read_live(&mut session, Duration::from_millis(50), &mut |_| {});
    assert!(live.activity_ok && live.any_ok);
    assert_eq!(
        live.headset_status,
        Some(HeadsetStatus {
            docked: false,
            on: false
        })
    );
    assert!(!live.headset_responding());

    // Ligado no sem fio (bit 1, sem encaixe): presente.
    let outcomes = vec![
        Outcome::Raw(byte_resp(0b10)),
        Outcome::Raw(byte_resp(87)),
        Outcome::Raw(byte_resp(43)),
    ];
    let mut session = Session::new(FakeTransport::new(outcomes), read_allowlist());
    let live = read_live(&mut session, Duration::from_millis(50), &mut |_| {});
    assert!(live.headset_responding());

    // Sem status (0x54 falhou): cai para bateria/rádio.
    let outcomes = vec![Outcome::Timeout, Outcome::Timeout, Outcome::Timeout];
    let mut session = Session::new(FakeTransport::new(outcomes), read_allowlist());
    let live = read_live(&mut session, Duration::from_millis(50), &mut |_| {});
    assert_eq!(live.headset_status, None);
    assert!(!live.headset_responding());
    assert_eq!(live.battery, None);
    assert_eq!(live.headset_radio, None);
}

#[test]
fn initiate_sem_resposta_esgota_tentativas_sem_chunks() {
    let (outcome, transport, _e) = run_write(
        vec![Outcome::Timeout, Outcome::Timeout, Outcome::Timeout],
        &[Component::RxRadio],
    );
    assert!(!outcome.success);
    assert_eq!(transport.cmds(), vec![0xF8, 0xF8, 0xF8]);
}

#[test]
fn europa_rx_radio_simulado_tamanho_ozmo() {
    // Europa (não testado em hardware): bin Ozmo e chunking slave de 32.
    let bins = Bins {
        tx_mcu: vec![0x11; 344_064],
        tx_radio: vec![0x22; 66_568],
        rx_mcu: vec![0x33; 41_584],
        rx_radio: (0..69_896).map(|i| (i % 251) as u8).collect(),
    };
    let mut session = Session::new(
        FakeTransport::new(vec![Outcome::Ok(0)]),
        write_allowlist(&[Component::RxRadio]),
    );
    let stop = AtomicBool::new(false);
    let outcome = write_components(
        Model::Europa,
        &mut session,
        &[Component::RxRadio],
        &bins,
        &stop,
        &fast_config(),
        &mut |_| {},
    );
    assert!(outcome.success, "{}", outcome.message);
    let cmds = session.transport.cmds();
    assert_eq!(cmds[0], 0xF8);
    assert_eq!(cmds.iter().filter(|c| **c == 0xF9).count(), 2185);
    assert_eq!(&cmds[cmds.len() - 2..], &[0xFA, 0x81]);
}

#[test]
fn europa_tx_mcu_simulado_pids_do_modelo() {
    let bins = Bins {
        tx_mcu: vec![0x11; 344_064],
        tx_radio: vec![0x22; 66_568],
        rx_mcu: vec![0x33; 41_584],
        rx_radio: vec![0x44; 69_896],
    };
    let mut session = Session::new(
        FakeTransport::new(vec![]),
        write_allowlist(&[Component::TxMcu]),
    );
    session.transport.pid = Model::Europa.pid_normal();
    let stop = AtomicBool::new(false);
    let outcome = write_components(
        Model::Europa,
        &mut session,
        &[Component::TxMcu],
        &bins,
        &stop,
        &fast_config(),
        &mut |_| {},
    );
    assert!(outcome.success, "{}", outcome.message);
    assert_eq!(
        session.transport.reconnects,
        vec![0x0014, 0x0015],
        "bootloader/normal do Europa, não do Mimas"
    );
}

#[test]
fn sem_headset_so_a_base_pode_ser_gravada() {
    let base = [Component::TxMcu, Component::TxRadio];
    let headset = [Component::RxMcu, Component::RxRadio];
    let misto = [Component::TxRadio, Component::RxRadio];

    // Só base: permitido com headset desconectado ou presença incerta.
    assert!(validate_write_selection(Model::Mimas, Some(false), &base).is_ok());
    assert!(validate_write_selection(Model::Mimas, None, &base).is_ok());

    // Headset presente (encaixado ou ligado): tudo permitido.
    assert!(validate_write_selection(Model::Mimas, Some(true), &headset).is_ok());
    assert!(validate_write_selection(Model::Mimas, Some(true), &misto).is_ok());

    // Desconectado ou sem confirmação: componente do headset recusa,
    // mesmo misturado com componente da base (nada grava pela metade
    // de uma seleção inválida).
    let err = validate_write_selection(Model::Mimas, Some(false), &headset).unwrap_err();
    assert!(err.contains("desconectado"), "{err}");
    assert!(validate_write_selection(Model::Mimas, Some(false), &misto).is_err());
    assert!(validate_write_selection(Model::Mimas, None, &headset).is_err());

    // Europa: presença não validada em hardware não bloqueia.
    assert!(validate_write_selection(Model::Europa, Some(false), &headset).is_ok());
    assert!(validate_write_selection(Model::Europa, None, &misto).is_ok());
}
