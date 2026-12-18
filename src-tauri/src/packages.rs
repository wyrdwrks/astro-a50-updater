//! Pacote oficial embutido de recuperação (2019): bins via
//! `include_bytes!`, conferidos em runtime contra os SHA-256 do
//! `firmware/manifest.json`; divergência aborta sem enviar nada.

use a50_protocol::{Bins, Component, Targets, WRITE_ORDER};
use sha2::{Digest, Sha256};

pub struct EmbeddedPackage {
    pub id: &'static str,
    pub label: &'static str,
    pub targets: Targets,
    bins: [&'static [u8]; 4],  // na ordem de WRITE_ORDER
    sha256: [&'static str; 4], // idem, do manifest.json
    files: [&'static str; 4],
}

pub const PACKAGE_2019: EmbeddedPackage = EmbeddedPackage {
    id: "2019",
    label: "2019 — recuperação",
    targets: Targets {
        tx_mcu: 35155,
        tx_radio: 43,
        rx_mcu: 34843,
        rx_radio: 43,
    },
    bins: [
        include_bytes!("../../firmware/2019-mimastx_v35155_5jul2019_r1370.bin"),
        include_bytes!("../../firmware/2019-avneratx_v43_27Jun2019_r21.bin"),
        include_bytes!("../../firmware/2019-mimasrx_v34843_17jun2019_r551.bin"),
        include_bytes!("../../firmware/2019-avnerarx_v43_27Jun2019_r21.bin"),
    ],
    sha256: [
        "a95d94ec9ef3737cedb9e100555d2105aaa58d91c52f3c6d103bd09ae4d863bf",
        "d1fc02b51000e8cda6b731fa4e192c448284bf9863d9660d46075cb7be282e06",
        "9f0f2f871f013db5b927e9aca17f36c8165efbbebf9099e01f17fb0c1d9f05d9",
        "3a7bb1ee3bb2440acf99f07dff17de42dd7123995d56e3372807f901e7e030f5",
    ],
    files: [
        "2019-mimastx_v35155_5jul2019_r1370.bin",
        "2019-avneratx_v43_27Jun2019_r21.bin",
        "2019-mimasrx_v34843_17jun2019_r551.bin",
        "2019-avnerarx_v43_27Jun2019_r21.bin",
    ],
};

pub const EMBEDDED: [&EmbeddedPackage; 1] = [&PACKAGE_2019];

pub fn embedded_by_id(id: &str) -> Option<&'static EmbeddedPackage> {
    EMBEDDED.iter().copied().find(|p| p.id == id)
}

impl EmbeddedPackage {
    fn index(component: Component) -> usize {
        WRITE_ORDER.iter().position(|c| *c == component).unwrap()
    }

    /// Confere tamanho + SHA-256 dos bins; retorna linhas de log.
    pub fn verify(&self) -> Result<Vec<String>, String> {
        let mut lines = Vec::new();
        for component in WRITE_ORDER {
            let i = Self::index(component);
            let data = self.bins[i];
            let want_size = component.spec().expected_size;
            if data.len() != want_size {
                return Err(format!(
                    "firmware embutido {} com {} bytes (esperado {want_size}); \
                     abortando sem enviar nada",
                    self.files[i],
                    data.len()
                ));
            }
            let digest = format!("{:x}", Sha256::digest(data));
            if digest != self.sha256[i] {
                return Err(format!(
                    "SHA-256 do firmware embutido {} diverge do manifest \
                     ({digest}); abortando sem enviar nada",
                    self.files[i]
                ));
            }
            lines.push(format!(
                "SHA-256 ok: {} ({} bytes)",
                self.files[i],
                data.len()
            ));
        }
        Ok(lines)
    }

    pub fn to_bins(&self) -> Bins {
        Bins {
            tx_mcu: self.bins[Self::index(Component::TxMcu)].to_vec(),
            tx_radio: self.bins[Self::index(Component::TxRadio)].to_vec(),
            rx_mcu: self.bins[Self::index(Component::RxMcu)].to_vec(),
            rx_radio: self.bins[Self::index(Component::RxRadio)].to_vec(),
        }
    }
}
