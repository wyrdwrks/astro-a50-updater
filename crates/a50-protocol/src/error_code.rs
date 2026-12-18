//! Códigos estáveis de erro para a UI (internacionalização).
//!
//! Contrato com o frontend: todo erro que chega à tela vai como
//! `err:<codigo>` ou `err:<codigo>|<detalhe técnico curto>`. O
//! frontend traduz o código; o detalhe é diagnóstico (pode ir em
//! português, como o log em arquivo e as linhas do Registro, que
//! ficam em português de propósito — idioma único de diagnóstico).
//! Nunca mostrar o detalhe como texto principal da tela.
//!
//! Sucesso da gravação vai como `ok:write-complete|<componentes>`
//! (ver `src-tauri`), fora deste enum.

use crate::afw::AfwError;
use crate::session::TransportError;

/// Códigos combinados com o frontend. Não renomear: são contrato IPC.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum UiErrorCode {
    DeviceNotFound,
    DeviceBusy,
    WriteInProgress,
    InvalidPackage,
    PackageModelMismatch,
    HeadsetNotConnected,
    EuropaNotAcknowledged,
    ConfirmationMismatch,
    NoComponents,
    UnknownComponent,
    /// Pacote de recuperação do ACC instalado não localizado
    /// (ASTRO Command Center ausente ou sem o .afw de forced_fw).
    AccPackageNotFound,
    /// .afw do ACC localizado, mas não validou (parse, modelo,
    /// versões, tamanhos ou SHA-256 dos bins).
    AccPackageInvalid,
    FeedUnreachable,
    FeedInvalid,
    DownloadFailed,
    AfwInvalid,
    AfwTooLarge,
    HidOpenFailed,
    HidIo,
    WriteFailed,
    VerifyFailed,
    Stopped,
    UpdateCheckFailed,
    UpdateInstallFailed,
    NoPendingUpdate,
    OpenRepoFailed,
    Internal,
}

/// Teto do detalhe técnico: o texto completo fica no log/Registro.
const MAX_DETAIL_CHARS: usize = 280;

impl UiErrorCode {
    pub fn as_str(self) -> &'static str {
        match self {
            UiErrorCode::DeviceNotFound => "device-not-found",
            UiErrorCode::DeviceBusy => "device-busy",
            UiErrorCode::WriteInProgress => "write-in-progress",
            UiErrorCode::InvalidPackage => "invalid-package",
            UiErrorCode::PackageModelMismatch => "package-model-mismatch",
            UiErrorCode::HeadsetNotConnected => "headset-not-connected",
            UiErrorCode::EuropaNotAcknowledged => "europa-not-acknowledged",
            UiErrorCode::ConfirmationMismatch => "confirmation-mismatch",
            UiErrorCode::NoComponents => "no-components",
            UiErrorCode::UnknownComponent => "unknown-component",
            UiErrorCode::AccPackageNotFound => "acc-package-not-found",
            UiErrorCode::AccPackageInvalid => "acc-package-invalid",
            UiErrorCode::FeedUnreachable => "feed-unreachable",
            UiErrorCode::FeedInvalid => "feed-invalid",
            UiErrorCode::DownloadFailed => "download-failed",
            UiErrorCode::AfwInvalid => "afw-invalid",
            UiErrorCode::AfwTooLarge => "afw-too-large",
            UiErrorCode::HidOpenFailed => "hid-open-failed",
            UiErrorCode::HidIo => "hid-io",
            UiErrorCode::WriteFailed => "write-failed",
            UiErrorCode::VerifyFailed => "verify-failed",
            UiErrorCode::Stopped => "stopped",
            UiErrorCode::UpdateCheckFailed => "update-check-failed",
            UiErrorCode::UpdateInstallFailed => "update-install-failed",
            UiErrorCode::NoPendingUpdate => "no-pending-update",
            UiErrorCode::OpenRepoFailed => "open-repo-failed",
            UiErrorCode::Internal => "internal",
        }
    }

    /// `err:<codigo>` sem detalhe.
    pub fn plain(self) -> String {
        format!("err:{}", self.as_str())
    }

    /// `err:<codigo>|<detalhe>`; detalhe vazio vira só o código.
    /// `|` e quebras de linha do detalhe são neutralizados para o
    /// frontend poder separar no primeiro `|`.
    pub fn coded(self, detail: &str) -> String {
        let detail = sanitize_detail(detail);
        if detail.is_empty() {
            self.plain()
        } else {
            format!("err:{}|{detail}", self.as_str())
        }
    }
}

fn sanitize_detail(detail: &str) -> String {
    let cleaned: String = detail
        .chars()
        .map(|c| match c {
            '|' => '/',
            '\n' | '\r' => ' ',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim();
    if cleaned.chars().count() > MAX_DETAIL_CHARS {
        let truncated: String = cleaned.chars().take(MAX_DETAIL_CHARS).collect();
        format!("{}…", truncated.trim_end())
    } else {
        cleaned.to_string()
    }
}

/// Todo `AfwError` é pacote inválido para a tela; o detalhe diz qual.
pub fn afw_error_code(_error: &AfwError) -> UiErrorCode {
    UiErrorCode::AfwInvalid
}

/// Erro ao abrir o aparelho (leitura ou início de gravação).
pub fn transport_open_error_code(error: &TransportError) -> UiErrorCode {
    match error {
        TransportError::Disconnected(_) => UiErrorCode::DeviceNotFound,
        TransportError::Io(_) => UiErrorCode::HidOpenFailed,
        TransportError::Timeout => UiErrorCode::HidIo,
        // Build sem transporte (fora do Windows): não é o aparelho.
        TransportError::Unsupported(_) => UiErrorCode::Internal,
    }
}

/// Erro de transporte no meio de uma operação já aberta.
pub fn transport_io_error_code(error: &TransportError) -> UiErrorCode {
    match error {
        TransportError::Disconnected(_) => UiErrorCode::DeviceNotFound,
        TransportError::Io(_) | TransportError::Timeout => UiErrorCode::HidIo,
        TransportError::Unsupported(_) => UiErrorCode::Internal,
    }
}

// ------------------------------------------------- palavra de confirmação ---

/// Palavra exigida por locale: pt* → "GRAVAR"; en* e qualquer locale
/// desconhecido/vazio → "WRITE" (o inglês é o fallback da UI, então a
/// palavra cobrada é a que a tela mostra; nunca aceita qualquer uma).
pub fn expected_confirmation_word(locale: &str) -> &'static str {
    let normalized = locale.trim().to_ascii_lowercase().replace('_', "-");
    if normalized == "pt" || normalized.starts_with("pt-") {
        "GRAVAR"
    } else {
        "WRITE"
    }
}

/// Valida a palavra digitada (trim + maiúsculas) contra o locale.
/// Palavra vazia (ex.: frontend antigo sem o campo) nunca passa:
/// o `default` do serde é só compatibilidade de formato, não dispensa.
pub fn validate_confirmation(locale: &str, word: &str) -> Result<(), UiErrorCode> {
    if word.trim().to_uppercase() == expected_confirmation_word(locale) {
        Ok(())
    } else {
        Err(UiErrorCode::ConfirmationMismatch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::component::Component;

    #[test]
    fn codigos_estaveis_e_unicos() {
        let all = [
            UiErrorCode::DeviceNotFound,
            UiErrorCode::DeviceBusy,
            UiErrorCode::WriteInProgress,
            UiErrorCode::InvalidPackage,
            UiErrorCode::PackageModelMismatch,
            UiErrorCode::HeadsetNotConnected,
            UiErrorCode::EuropaNotAcknowledged,
            UiErrorCode::ConfirmationMismatch,
            UiErrorCode::NoComponents,
            UiErrorCode::UnknownComponent,
            UiErrorCode::AccPackageNotFound,
            UiErrorCode::AccPackageInvalid,
            UiErrorCode::FeedUnreachable,
            UiErrorCode::FeedInvalid,
            UiErrorCode::DownloadFailed,
            UiErrorCode::AfwInvalid,
            UiErrorCode::AfwTooLarge,
            UiErrorCode::HidOpenFailed,
            UiErrorCode::HidIo,
            UiErrorCode::WriteFailed,
            UiErrorCode::VerifyFailed,
            UiErrorCode::Stopped,
            UiErrorCode::UpdateCheckFailed,
            UiErrorCode::UpdateInstallFailed,
            UiErrorCode::NoPendingUpdate,
            UiErrorCode::OpenRepoFailed,
            UiErrorCode::Internal,
        ];
        let mut seen = std::collections::HashSet::new();
        for code in all {
            assert!(
                seen.insert(code.as_str()),
                "código duplicado: {}",
                code.as_str()
            );
            assert_eq!(code.plain(), format!("err:{}", code.as_str()));
        }
        assert_eq!(
            UiErrorCode::ConfirmationMismatch.as_str(),
            "confirmation-mismatch"
        );
        assert_eq!(
            UiErrorCode::HeadsetNotConnected.as_str(),
            "headset-not-connected"
        );
        assert_eq!(
            UiErrorCode::AccPackageNotFound.as_str(),
            "acc-package-not-found"
        );
        assert_eq!(
            UiErrorCode::AccPackageInvalid.as_str(),
            "acc-package-invalid"
        );
    }

    #[test]
    fn detalhe_sanitizado_e_limitado() {
        assert_eq!(
            UiErrorCode::WriteFailed.coded("chunk 1/2 | falhou\n de novo"),
            "err:write-failed|chunk 1/2 / falhou  de novo"
        );
        assert_eq!(UiErrorCode::Stopped.coded("  "), "err:stopped");
        let long = "x".repeat(500);
        let coded = UiErrorCode::Internal.coded(&long);
        assert!(coded.chars().count() <= "err:internal|".len() + MAX_DETAIL_CHARS + 1);
        assert!(coded.ends_with('…'));
    }

    #[test]
    fn confirmacao_por_locale() {
        // pt-BR exige GRAVAR (trim + maiúsculas).
        assert!(validate_confirmation("pt-BR", "GRAVAR").is_ok());
        assert!(validate_confirmation("pt-BR", " gravar ").is_ok());
        assert!(validate_confirmation("pt", "Gravar").is_ok());
        assert!(validate_confirmation("pt_BR", "GRAVAR").is_ok());
        assert_eq!(
            validate_confirmation("pt-BR", "WRITE"),
            Err(UiErrorCode::ConfirmationMismatch)
        );
        // en exige WRITE.
        assert!(validate_confirmation("en", "WRITE").is_ok());
        assert!(validate_confirmation("en-US", " write ").is_ok());
        assert_eq!(
            validate_confirmation("en", "GRAVAR"),
            Err(UiErrorCode::ConfirmationMismatch)
        );
        // Locale desconhecido/vazio: tratado como en/WRITE, nunca livre.
        assert!(validate_confirmation("fr-FR", "WRITE").is_ok());
        assert!(validate_confirmation("", "WRITE").is_ok());
        assert_eq!(
            validate_confirmation("fr-FR", "GRAVAR"),
            Err(UiErrorCode::ConfirmationMismatch)
        );
        assert_eq!(
            validate_confirmation("xx", "qualquer"),
            Err(UiErrorCode::ConfirmationMismatch)
        );
        // Vazia nunca passa (frontend antigo sem o campo não grava).
        assert!(validate_confirmation("pt-BR", "").is_err());
        assert!(validate_confirmation("en", "   ").is_err());
        assert!(validate_confirmation("", "").is_err());
        // Quase igual não passa.
        assert!(validate_confirmation("pt-BR", "GRAVAR!").is_err());
        assert!(validate_confirmation("en", "WRIT").is_err());
    }

    #[test]
    fn mapeamento_afw_e_transporte() {
        assert_eq!(
            afw_error_code(&AfwError::MissingBin(Component::RxRadio)),
            UiErrorCode::AfwInvalid
        );
        assert_eq!(
            afw_error_code(&AfwError::BadSize {
                component: Component::TxMcu,
                got: 1,
                want: 2,
            }),
            UiErrorCode::AfwInvalid
        );
        assert_eq!(
            transport_open_error_code(&TransportError::Disconnected("x".into())),
            UiErrorCode::DeviceNotFound
        );
        assert_eq!(
            transport_open_error_code(&TransportError::Io("x".into())),
            UiErrorCode::HidOpenFailed
        );
        assert_eq!(
            transport_open_error_code(&TransportError::Unsupported("x".into())),
            UiErrorCode::Internal
        );
        assert_eq!(
            transport_io_error_code(&TransportError::Timeout),
            UiErrorCode::HidIo
        );
        assert_eq!(
            transport_io_error_code(&TransportError::Io("x".into())),
            UiErrorCode::HidIo
        );
    }
}
