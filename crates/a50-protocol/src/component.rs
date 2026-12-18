//! Componentes graváveis e seus comandos de update (tabelas do ACC).

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Component {
    /// Principal da base (mimastx).
    TxMcu,
    /// Rádio da base (avneratx).
    TxRadio,
    /// Principal do headset (mimasrx).
    RxMcu,
    /// Rádio do headset (avnerarx); único validado em hardware fora do ACC.
    RxRadio,
}

/// Ordem fixa de gravação do ACC: TX_MCU → TX_RADIO → RX_MCU → RX_RADIO.
pub const WRITE_ORDER: [Component; 4] = [
    Component::TxMcu,
    Component::TxRadio,
    Component::RxMcu,
    Component::RxRadio,
];

#[derive(Debug, Clone, Copy)]
pub struct ComponentSpec {
    pub initiate: u8,
    pub chunk: u8,
    pub final_cmd: u8,
    pub reset: u8,
    /// Chunk "bruto" do loop do ACC. Slave leva prefixo 0x0a e encurta
    /// o chunk cheio p/ dados pares; base envia o bruto inteiro, sem
    /// prefixo. Ver `chunk_sizes`.
    pub raw_chunk: usize,
    pub data_per_chunk: usize,
    pub expected_size: usize,
    pub bin_prefix: &'static str,
}

impl Component {
    pub fn id(self) -> &'static str {
        match self {
            Component::TxMcu => "tx_mcu",
            Component::TxRadio => "tx_radio",
            Component::RxMcu => "rx_mcu",
            Component::RxRadio => "rx_radio",
        }
    }

    pub fn from_id(id: &str) -> Option<Component> {
        WRITE_ORDER.iter().copied().find(|c| c.id() == id)
    }

    pub fn code(self) -> &'static str {
        match self {
            Component::TxMcu => "TX_MCU",
            Component::TxRadio => "TX_RADIO",
            Component::RxMcu => "RX_MCU",
            Component::RxRadio => "RX_RADIO",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Component::TxMcu => "Base — principal (TX_MCU)",
            Component::TxRadio => "Base — rádio (TX_RADIO)",
            Component::RxMcu => "Headset — principal (RX_MCU)",
            Component::RxRadio => "Headset — rádio (RX_RADIO)",
        }
    }

    /// Lado headset (slave, via base).
    pub fn is_headset(self) -> bool {
        matches!(self, Component::RxMcu | Component::RxRadio)
    }

    pub fn spec(self) -> ComponentSpec {
        match self {
            Component::TxMcu => ComponentSpec {
                initiate: 0x42,
                chunk: 0x43,
                final_cmd: 0x44,
                reset: 0x01,
                raw_chunk: 60,
                data_per_chunk: 60,
                expected_size: 344_064,
                bin_prefix: "mimastx",
            },
            Component::TxRadio => ComponentSpec {
                initiate: 0x48,
                chunk: 0x49,
                final_cmd: 0x4A,
                reset: 0x01,
                raw_chunk: 32,
                data_per_chunk: 32,
                expected_size: 65_554,
                bin_prefix: "avneratx",
            },
            Component::RxMcu => ComponentSpec {
                initiate: 0xF2,
                chunk: 0xF3,
                final_cmd: 0xF4,
                reset: 0x81,
                raw_chunk: 60,
                data_per_chunk: 58,
                expected_size: 49_424,
                bin_prefix: "mimasrx",
            },
            Component::RxRadio => ComponentSpec {
                initiate: 0xF8,
                chunk: 0xF9,
                final_cmd: 0xFA,
                reset: 0x81,
                raw_chunk: 33,
                data_per_chunk: 32,
                expected_size: 65_562,
                bin_prefix: "avnerarx",
            },
        }
    }

    /// RESET_DFU antes deste componente (TX_MCU/RX_MCU); rádios não usam.
    pub fn reset_dfu_cmd(self) -> Option<u8> {
        match self {
            Component::TxMcu => Some(crate::RESET_DFU_BASE),
            Component::RxMcu => Some(crate::RESET_DFU_HEADSET),
            Component::TxRadio | Component::RxRadio => None,
        }
    }

    /// Prefixo do bin por modelo. Europa usa rádio Ozmo; comandos e
    /// chunking são os mesmos, muda conteúdo/tamanho.
    pub fn bin_prefix_for(self, model: crate::Model) -> &'static str {
        match (model, self) {
            (crate::Model::Mimas, _) => self.spec().bin_prefix,
            (crate::Model::Europa, Component::TxMcu) => "europatx",
            (crate::Model::Europa, Component::TxRadio) => "ozmotx",
            (crate::Model::Europa, Component::RxMcu) => "europarx",
            (crate::Model::Europa, Component::RxRadio) => "ozmorx",
        }
    }

    pub fn expected_size_for(self, model: crate::Model) -> usize {
        match (model, self) {
            (crate::Model::Mimas, _) => self.spec().expected_size,
            (crate::Model::Europa, Component::TxMcu) => 344_064,
            (crate::Model::Europa, Component::TxRadio) => 66_568,
            (crate::Model::Europa, Component::RxMcu) => 41_584,
            (crate::Model::Europa, Component::RxRadio) => 69_896,
        }
    }

    pub fn write_commands(self) -> [u8; 4] {
        let s = self.spec();
        [s.initiate, s.chunk, s.final_cmd, s.reset]
    }
}

/// Sem headset presente, só a base pode ser gravada: componente do
/// headset (slave) exige presença confirmada pelo status da base
/// (encaixado ou ligado). Presença desconhecida também recusa — não
/// dá para gravar no escuro. Europa fica fora da trava: a semântica
/// do byte de status não foi validada em hardware Gen 3, e bloquear
/// por um sinal não confirmado poderia impedir uma gravação válida.
pub fn validate_write_selection(
    model: crate::Model,
    headset_present: Option<bool>,
    components: &[Component],
) -> Result<(), String> {
    if model == crate::Model::Europa {
        return Ok(());
    }
    if !components.iter().any(|c| c.is_headset()) {
        return Ok(());
    }
    match headset_present {
        Some(true) => Ok(()),
        Some(false) => Err(
            "o headset está desconectado (desligado e fora da base): só a base \
             pode ser gravada agora. Ligue o headset ou encaixe na base e tente \
             de novo para gravar componentes do headset"
                .into(),
        ),
        None => Err(
            "não consegui confirmar se o headset está conectado: componentes \
             do headset não serão gravados. Ligue o headset ou encaixe na base \
             e tente de novo"
                .into(),
        ),
    }
}

/// Dados por chunk, fiéis ao loop do ACC: slave cheio encurta p/ par
/// (prefixo 0x0a); base envia o bruto inteiro. Tratar a base como slave
/// grava o 0x0a, desloca a imagem e o final falha com HID_ERROR_NO_APP.
pub fn chunk_sizes(component: Component, total: usize) -> Vec<usize> {
    let raw = component.spec().raw_chunk;
    let slave = component.is_headset();
    let mut sizes = Vec::new();
    let mut remaining = total;
    while remaining > 0 {
        let take = remaining.min(raw);
        let data = if slave && take == raw {
            let d = take - 1;
            if d % 2 == 1 {
                take - 2
            } else {
                d
            }
        } else {
            take
        };
        sizes.push(data);
        remaining -= data;
    }
    sizes
}

pub fn chunks(component: Component, fw: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let mut offset = 0;
    for size in chunk_sizes(component, fw.len()) {
        out.push(&fw[offset..offset + size]);
        offset += size;
    }
    out
}
