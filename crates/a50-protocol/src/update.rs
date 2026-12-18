//! Parse do feed oficial de atualização (XML mínimo com atributo `url`);
//! as versões alvo vêm do nome do .afw (tm/tr/rm/rr).

use crate::afw::Targets;
use crate::Model;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LatestFirmware {
    pub url: String,
    pub filename: String,
    pub targets: Targets,
    pub model: Model,
}

const OFFICIAL_HOST: &str = "update.astrogaming.com";

/// Só aceita o host oficial; esquema forçado para HTTPS.
pub fn parse_update_xml(xml: &str) -> Result<LatestFirmware, String> {
    let url = extract_attr(xml, "url").ok_or("XML de atualização sem atributo url")?;
    let (scheme, rest) = url
        .split_once("://")
        .ok_or_else(|| format!("URL de atualização inválida: {url}"))?;
    if scheme != "http" && scheme != "https" {
        return Err(format!(
            "esquema não aceito na URL de atualização: {scheme}"
        ));
    }
    let (host, path) = rest
        .split_once('/')
        .ok_or_else(|| format!("URL de atualização sem caminho: {url}"))?;
    if host != OFFICIAL_HOST {
        return Err(format!("host de atualização não oficial: {host}"));
    }
    let filename = path.rsplit('/').next().unwrap_or("").to_string();
    let (model, targets) = parse_afw_filename(&filename)?;
    Ok(LatestFirmware {
        url: format!("https://{host}/{path}"),
        filename,
        targets,
        model,
    })
}

fn extract_attr(xml: &str, attr: &str) -> Option<String> {
    let needle = format!("{attr}=\"");
    let start = xml.find(&needle)? + needle.len();
    let end = xml[start..].find('"')? + start;
    Some(xml[start..end].to_string())
}

/// Nome do .afw → (modelo, Targets); rádio Europa usa merged `0,0,42`.
pub fn parse_afw_filename(filename: &str) -> Result<(Model, Targets), String> {
    let model = if filename.starts_with("mimas_") {
        Model::Mimas
    } else if filename.starts_with("europa_") {
        Model::Europa
    } else {
        return Err(format!("nome de pacote inesperado: {filename}"));
    };
    if !filename.ends_with(".afw") {
        return Err(format!("nome de pacote inesperado: {filename}"));
    }
    let get = |key: &str| -> Result<u32, String> {
        let needle = format!("_{key}-");
        let start = filename
            .find(&needle)
            .ok_or_else(|| format!("{key} ausente em {filename}"))?
            + needle.len();
        let token: String = filename[start..]
            .chars()
            .take_while(|c| c.is_ascii_digit() || *c == ',')
            .collect();
        // Forma merged dos rádios: "0,0,42" — a versão é o último número.
        let last = token.rsplit(',').next().unwrap_or("");
        last.parse::<u32>()
            .map_err(|_| format!("{key} inválido em {filename}"))
    };
    Ok((
        model,
        Targets {
            tx_mcu: get("tm")?,
            tx_radio: get("tr")?,
            rx_mcu: get("rm")?,
            rx_radio: get("rr")?,
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Conteúdo real do feed mimas_a50.xml.
    const REAL_XML: &str = "<!DOCTYPE update>\n<data url=\"http://update.astrogaming.com/devices/mimas_220420021220_tm-40372_tr-43_rm-39964_rr-43.afw\"/>\n";

    #[test]
    fn parse_xml_real() {
        let latest = parse_update_xml(REAL_XML).unwrap();
        assert_eq!(
            latest.url,
            "https://update.astrogaming.com/devices/mimas_220420021220_tm-40372_tr-43_rm-39964_rr-43.afw"
        );
        assert_eq!(latest.targets.tx_mcu, 40372);
        assert_eq!(latest.targets.tx_radio, 43);
        assert_eq!(latest.targets.rx_mcu, 39964);
        assert_eq!(latest.targets.rx_radio, 43);
    }

    #[test]
    fn parse_xml_europa_real() {
        // Conteúdo real do feed europa_a50.xml.
        let xml = "<!DOCTYPE update>\n<data url=\"http://update.astrogaming.com/devices/europa_200802234400_tm-36791_tr-0,0,42_rm-36154_rr-0,0,42.afw\"/>\n";
        let latest = parse_update_xml(xml).unwrap();
        assert_eq!(latest.model, Model::Europa);
        assert_eq!(latest.targets.tx_mcu, 36791);
        assert_eq!(latest.targets.tx_radio, 42);
        assert_eq!(latest.targets.rx_mcu, 36154);
        assert_eq!(latest.targets.rx_radio, 42);
    }

    #[test]
    fn recusa_host_nao_oficial() {
        let xml = "<data url=\"https://exemplo.com/devices/mimas_1_tm-1_tr-2_rm-3_rr-4.afw\"/>";
        assert!(parse_update_xml(xml).is_err());
    }

    #[test]
    fn recusa_nome_inesperado() {
        assert!(parse_afw_filename("outro_tm-1_tr-2_rm-3_rr-4.afw").is_err());
        assert!(parse_afw_filename("mimas_sem_versoes.afw").is_err());
    }
}
