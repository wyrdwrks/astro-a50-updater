//! Modelos A50 do ACC clássico. O caminho de update é compartilhado
//! entre os dois (inclusive o bug do len 0). Gravação no Europa (Gen 3)
//! é habilitada com aviso/confirmação extra na UI: NÃO foi testada em
//! hardware real, só engenharia reversa + protocolo comum ao Gen 4.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Model {
    /// A50 Gen 4 — validado em hardware (leitura e gravação).
    Mimas,
    /// A50 Gen 3 — gravação habilitada, NÃO testada em hardware real.
    Europa,
}

impl Model {
    pub fn id(self) -> &'static str {
        match self {
            Model::Mimas => "mimas",
            Model::Europa => "europa",
        }
    }

    pub fn codename(self) -> &'static str {
        match self {
            Model::Mimas => "Mimas",
            Model::Europa => "Europa",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Model::Mimas => "Astro A50 Gen 4 (Mimas)",
            Model::Europa => "Astro A50 Gen 3 (Europa)",
        }
    }

    pub fn pid_normal(self) -> u16 {
        match self {
            Model::Mimas => 0x002C,
            Model::Europa => 0x0015,
        }
    }

    pub fn pid_bootloader(self) -> u16 {
        match self {
            Model::Mimas => 0x002A,
            Model::Europa => 0x0014,
        }
    }

    pub fn from_pid(pid: u16) -> Option<Model> {
        match pid {
            0x002C | 0x002A => Some(Model::Mimas),
            0x0015 | 0x0014 => Some(Model::Europa),
            _ => None,
        }
    }

    pub fn is_bootloader_pid(self, pid: u16) -> bool {
        pid == self.pid_bootloader()
    }

    /// Nos dois modelos; Europa exige aviso/confirmação extra na UI.
    pub fn write_allowed(self) -> bool {
        true
    }

    /// Só o Mimas foi exercitado em hardware real por este launcher.
    pub fn validated_on_hardware(self) -> bool {
        matches!(self, Model::Mimas)
    }

    pub fn feed_name(self) -> &'static str {
        match self {
            Model::Mimas => "mimas_a50.xml",
            Model::Europa => "europa_a50.xml",
        }
    }

    pub fn package_prefix(self) -> &'static str {
        match self {
            Model::Mimas => "mimas_",
            Model::Europa => "europa_",
        }
    }
}

/// Enumeração: normais primeiro, depois bootloaders (base presa em DFU).
pub const DETECTION_ORDER: [(Model, bool); 4] = [
    (Model::Mimas, false),
    (Model::Europa, false),
    (Model::Mimas, true),
    (Model::Europa, true),
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pids_do_decompilado() {
        assert_eq!(Model::from_pid(0x002C), Some(Model::Mimas));
        assert_eq!(Model::from_pid(0x002A), Some(Model::Mimas));
        assert_eq!(Model::from_pid(0x0015), Some(Model::Europa));
        assert_eq!(Model::from_pid(0x0014), Some(Model::Europa));
        assert_eq!(Model::from_pid(0x9999), None);
        assert!(Model::Mimas.write_allowed());
        assert!(Model::Europa.write_allowed());
        assert!(Model::Mimas.validated_on_hardware());
        assert!(!Model::Europa.validated_on_hardware());
    }
}
