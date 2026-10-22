//! Erreurs du moteur. Plutôt qu'un message dans une langue donnée, une erreur porte un
//! code stable que l'interface traduit, le sujet concerné (colonne, fichier, valeur) et
//! un détail technique éventuel (message de la bibliothèque regex, erreur système…).

use std::fmt;

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    InvalidPattern,
    PatternWithoutGroup,
    UnnamedColumn,
    DuplicateColumn,
    InvalidColumnRegex,
    InvalidRegex,
    InvalidDate,
    ReadFailed,
    FileNotFound,
    SourceNotFound,
    TooManySources,
    ViewNotFound,
    EntryNotFound,
    WriteFailed,
    /// Serveur : commande inconnue ou arguments invalides.
    UnknownCommand,
    InvalidArguments,
    /// Serveur : chemin hors des dossiers autorisés.
    AccessDenied,
    /// Serveur : jeton d'accès absent ou incorrect.
    Unauthorized,
    /// Ouverture annulée par l'utilisateur.
    Cancelled,
    /// Profileur .NET : compagnon `loggy-dotnet` introuvable (sujet : le programme cherché).
    ProfilerNotFound,
    /// Profileur .NET : le compagnon a échoué (détail : son message).
    ProfilerFailed,
    /// Compagnon .NET livré, mais pas d'hôte `dotnet` pour le lancer (runtime .NET absent).
    DotnetNotFound,
    /// La réception HTTP est désactivée : le profileur ne peut rien envoyer.
    IngestDisabled,
    /// Connexion de Datanuki introuvable ou non exécutable (sujet : son identifiant).
    DatanukiConnectionNotFound,
    /// Trousseau du système inaccessible (détail : son message).
    KeyringFailed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Error {
    pub code: ErrorCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            subject: None,
            detail: None,
        }
    }

    pub fn subject(mut self, subject: impl Into<String>) -> Self {
        self.subject = Some(subject.into());
        self
    }

    pub fn detail(mut self, detail: impl fmt::Display) -> Self {
        self.detail = Some(detail.to_string());
        self
    }
}

impl From<ErrorCode> for Error {
    fn from(code: ErrorCode) -> Self {
        Self::new(code)
    }
}

/// Message anglais, pour les journaux et les outils en ligne de commande (l'interface
/// traduit à partir du code).
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let message = match self.code {
            ErrorCode::InvalidPattern => "invalid main pattern",
            ErrorCode::PatternWithoutGroup => {
                "the pattern needs a named group, or must delimit multi-line events"
            }
            ErrorCode::UnnamedColumn => "a custom column has no name",
            ErrorCode::DuplicateColumn => "reserved or duplicate column name",
            ErrorCode::InvalidColumnRegex => "invalid regex for column",
            ErrorCode::InvalidRegex => "invalid regular expression",
            ErrorCode::InvalidDate => "invalid date",
            ErrorCode::ReadFailed => "cannot read file",
            ErrorCode::FileNotFound => "file not found",
            ErrorCode::SourceNotFound => "source not found",
            ErrorCode::TooManySources => "too many sources",
            ErrorCode::ViewNotFound => "view not found",
            ErrorCode::EntryNotFound => "event not found",
            ErrorCode::WriteFailed => "cannot write file",
            ErrorCode::UnknownCommand => "unknown command",
            ErrorCode::InvalidArguments => "invalid arguments",
            ErrorCode::AccessDenied => "access denied",
            ErrorCode::Unauthorized => "invalid or missing access token",
            ErrorCode::Cancelled => "cancelled",
            ErrorCode::ProfilerNotFound => "loggy-dotnet profiler not found",
            ErrorCode::ProfilerFailed => "loggy-dotnet profiler failed",
            ErrorCode::DotnetNotFound => ".NET runtime not found",
            ErrorCode::IngestDisabled => "HTTP reception is disabled",
            ErrorCode::DatanukiConnectionNotFound => "Datanuki connection not found",
            ErrorCode::KeyringFailed => "system keyring unavailable",
        };
        f.write_str(message)?;
        if let Some(subject) = &self.subject {
            write!(f, " « {subject} »")?;
        }
        if let Some(detail) = &self.detail {
            write!(f, ": {detail}")?;
        }
        Ok(())
    }
}

impl std::error::Error for Error {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_code_subject_and_detail() {
        let error = Error::new(ErrorCode::InvalidColumnRegex)
            .subject("user")
            .detail("unclosed group");
        assert_eq!(
            serde_json::to_string(&error).unwrap(),
            r#"{"code":"invalidColumnRegex","subject":"user","detail":"unclosed group"}"#
        );
        assert_eq!(
            error.to_string(),
            "invalid regex for column « user »: unclosed group"
        );
        assert_eq!(
            serde_json::to_string(&Error::from(ErrorCode::ViewNotFound)).unwrap(),
            r#"{"code":"viewNotFound"}"#
        );
    }
}
