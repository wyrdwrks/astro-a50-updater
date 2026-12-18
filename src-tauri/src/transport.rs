//! Transporte HID (Windows) via `hidapi`: mesma semântica do
//! WriteFile/ReadFile validado em hardware (byte 0 = report ID, 64 bytes),
//! sem FFI unsafe; o protocolo fica no crate puro `a50-protocol`.
//! VID 0x9886; Mimas PID 0x002C/0x002A, Europa 0x0015/0x0014, preferindo
//! usage_page 0xff32 (interface de comando). Europa não testado em
//! hardware: gravação só com confirmação extra na UI.

use std::time::Duration;

use a50_protocol::{Model, Transport, TransportError, DETECTION_ORDER, USAGE_PAGE, VID};

#[cfg(windows)]
mod imp {
    use super::*;
    use hidapi::{DeviceInfo, HidApi, HidDevice};

    pub struct HidTransport {
        api: HidApi,
        device: HidDevice,
        pid: u16,
        model: Model,
        info: String,
    }

    fn describe(info: &DeviceInfo) -> String {
        format!(
            "VID_{:04X} PID_{:04X} usagePage=0x{:04X} usage=0x{:04X} interface={} path={}",
            info.vendor_id(),
            info.product_id(),
            info.usage_page(),
            info.usage(),
            info.interface_number(),
            info.path().to_string_lossy()
        )
    }

    /// Preferência: usage_page de comando, mi_06 no path, interface 6.
    fn score(info: &DeviceInfo) -> i32 {
        let mut s = 0;
        if info.usage_page() == USAGE_PAGE {
            s += 4;
        }
        let path = info.path().to_string_lossy().to_lowercase();
        if path.contains("mi_06") {
            s += 2;
        }
        if info.interface_number() == 6 {
            s += 1;
        }
        s
    }

    fn find_and_open(api: &HidApi, pid: u16) -> Result<(HidDevice, String), TransportError> {
        let mut candidates: Vec<&DeviceInfo> = api
            .device_list()
            .filter(|d| d.vendor_id() == VID && d.product_id() == pid)
            .collect();
        if candidates.is_empty() {
            return Err(TransportError::Disconnected(format!(
                "nenhuma interface HID VID_{VID:04X} PID_{pid:04X} encontrada \
                 (base conectada por USB?)"
            )));
        }
        candidates.sort_by_key(|d| -score(d));
        let mut last_err = None;
        for info in candidates {
            match api.open_path(info.path()) {
                Ok(device) => return Ok((device, describe(info))),
                Err(e) => last_err = Some(format!("{}: {e}", describe(info))),
            }
        }
        Err(TransportError::Io(format!(
            "não consegui abrir a interface do A50: {}",
            last_err.unwrap_or_default()
        )))
    }

    impl HidTransport {
        /// Abre a base detectando o modelo pelo PID. Gravação Europa
        /// exige confirmação extra, conferida no backend.
        pub fn open() -> Result<Self, TransportError> {
            let api = HidApi::new().map_err(|e| TransportError::Io(format!("hidapi init: {e}")))?;
            let mut first_err = None;
            for (model, bootloader) in DETECTION_ORDER {
                let pid = if bootloader {
                    model.pid_bootloader()
                } else {
                    model.pid_normal()
                };
                match find_and_open(&api, pid) {
                    Ok((device, info)) => {
                        return Ok(HidTransport {
                            api,
                            device,
                            pid,
                            model,
                            info,
                        })
                    }
                    Err(e) => {
                        if first_err.is_none() {
                            first_err = Some(e);
                        }
                    }
                }
            }
            Err(first_err.unwrap_or_else(|| {
                TransportError::Disconnected("nenhum A50 (Mimas/Europa) encontrado".into())
            }))
        }

        pub fn detect_model() -> Option<Model> {
            let api = HidApi::new().ok()?;
            for (model, bootloader) in DETECTION_ORDER {
                let pid = if bootloader {
                    model.pid_bootloader()
                } else {
                    model.pid_normal()
                };
                if api
                    .device_list()
                    .any(|d| d.vendor_id() == VID && d.product_id() == pid)
                {
                    return Some(model);
                }
            }
            None
        }

        pub fn model(&self) -> Model {
            self.model
        }
    }

    impl Transport for HidTransport {
        fn write_wire(&mut self, wire: &[u8; 64]) -> Result<(), TransportError> {
            // hidapi write: byte 0 = report ID, igual ao WriteFile validado.
            match self.device.write(wire) {
                Ok(n) if n == wire.len() => Ok(()),
                Ok(n) => Err(TransportError::Io(format!(
                    "write HID parcial: {n}/{} bytes",
                    wire.len()
                ))),
                Err(e) => Err(TransportError::Io(format!("write HID: {e}"))),
            }
        }

        fn read_wire(&mut self, timeout: Duration) -> Result<Vec<u8>, TransportError> {
            let mut buf = [0u8; 64];
            let timeout_ms = timeout.as_millis().min(i32::MAX as u128) as i32;
            match self.device.read_timeout(&mut buf, timeout_ms) {
                Ok(0) => Err(TransportError::Timeout),
                Ok(n) => Ok(buf[..n].to_vec()),
                Err(e) => Err(TransportError::Io(format!("read HID: {e}"))),
            }
        }

        fn current_pid(&self) -> Option<u16> {
            Some(self.pid)
        }

        fn reconnect(&mut self, pid: u16, timeout: Duration) -> Result<String, TransportError> {
            let deadline = std::time::Instant::now() + timeout;
            loop {
                let _ = self.api.refresh_devices();
                match find_and_open(&self.api, pid) {
                    Ok((device, info)) => {
                        self.device = device;
                        self.pid = pid;
                        if let Some(m) = Model::from_pid(pid) {
                            self.model = m;
                        }
                        self.info = info.clone();
                        return Ok(info);
                    }
                    Err(e) => {
                        if std::time::Instant::now() >= deadline {
                            return Err(e);
                        }
                        std::thread::sleep(Duration::from_millis(250));
                    }
                }
            }
        }

        fn interface_info(&self) -> Option<String> {
            Some(self.info.clone())
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    /// Stub fora do Windows: a UI roda, o aparelho não é acessado.
    pub struct HidTransport;

    const ONLY_WINDOWS: &str =
        "transporte HID disponível somente no Windows; este build não acessa o aparelho";

    impl HidTransport {
        pub fn open() -> Result<Self, TransportError> {
            Err(TransportError::Unsupported(ONLY_WINDOWS.into()))
        }
        pub fn detect_model() -> Option<Model> {
            None
        }
        pub fn model(&self) -> Model {
            Model::Mimas
        }
    }

    impl Transport for HidTransport {
        fn write_wire(&mut self, _wire: &[u8; 64]) -> Result<(), TransportError> {
            Err(TransportError::Unsupported(ONLY_WINDOWS.into()))
        }
        fn read_wire(&mut self, _timeout: Duration) -> Result<Vec<u8>, TransportError> {
            Err(TransportError::Unsupported(ONLY_WINDOWS.into()))
        }
        fn reconnect(&mut self, _pid: u16, _timeout: Duration) -> Result<String, TransportError> {
            Err(TransportError::Unsupported(ONLY_WINDOWS.into()))
        }
    }
}

pub use imp::HidTransport;
