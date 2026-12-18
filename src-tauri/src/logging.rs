//! Log em arquivo, além dos eventos `write-log` para a UI: um arquivo
//! por execução no primeiro diretório que aceitar (logs do app, ao lado
//! do executável, temporário), horários em UTC (sem dep. de timezone).
//! Log e Registro ficam em português de propósito (idioma único de
//! diagnóstico), independente do locale da UI; só os destaques de
//! resultado/erro vão codificados para tradução (ver `error_code`).

use std::fs::File;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub struct FileLogger {
    file: Mutex<Option<File>>,
    pub path: Option<PathBuf>,
}

/// Epoch → (ano, mês, dia, hora, min, seg) UTC (algoritmo de Hinnant).
fn utc_parts(secs: u64) -> (i64, u32, u32, u32, u32, u32) {
    let days = (secs / 86_400) as i64;
    let tod = secs % 86_400;
    let (h, mi, s) = (
        (tod / 3600) as u32,
        ((tod % 3600) / 60) as u32,
        (tod % 60) as u32,
    );
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d, h, mi, s)
}

fn now_utc() -> (i64, u32, u32, u32, u32, u32) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    utc_parts(secs)
}

pub fn timestamp() -> String {
    let (y, mo, d, h, mi, s) = now_utc();
    format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02} UTC")
}

impl FileLogger {
    pub fn new(candidate_dirs: Vec<PathBuf>) -> Self {
        let (y, mo, d, h, mi, s) = now_utc();
        let name = format!("astro-a50-updater-{y:04}{mo:02}{d:02}-{h:02}{mi:02}{s:02}.log");
        for dir in candidate_dirs {
            if std::fs::create_dir_all(&dir).is_err() {
                continue;
            }
            let path = dir.join(&name);
            if let Ok(mut file) = File::create(&path) {
                let _ = writeln!(
                    file,
                    "[{}] Astro A50 Updater — log iniciado (horários em UTC)",
                    timestamp()
                );
                let _ = file.flush();
                return FileLogger {
                    file: Mutex::new(Some(file)),
                    path: Some(path),
                };
            }
        }
        FileLogger {
            file: Mutex::new(None),
            path: None,
        }
    }

    pub fn log(&self, line: &str) {
        if let Ok(mut guard) = self.file.lock() {
            if let Some(file) = guard.as_mut() {
                let _ = writeln!(file, "[{}] {line}", timestamp());
                let _ = file.flush();
            }
        }
    }
}
