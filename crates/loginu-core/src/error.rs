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
    /// URL ouverte là où le moteur n'a pas de transport HTTP (serveur Loginu).
    UrlUnsupported,
    /// URL injoignable ou réponse en erreur (sujet : l'URL ; détail : statut, message).
    UrlFailed,
    /// URL refusée (401, 403) ou redirigée vers une page de connexion (sujet : l'URL).
    UrlUnauthorized,
    /// Trousseau du système inaccessible pour l'authentification d'une URL (détail : message).
    UrlKeystore,
    /// Profileur .NET : compagnon `loginu-dotnet` introuvable (sujet : le programme cherché).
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
    /* Aides IA (application de bureau, kit du Bestiaire `bestiaire-ai` : mêmes noms de codes,
    conversion dans `src-tauri/src/assist.rs`) */
    /// Aides IA désactivées sur ce poste (`LOGINU_AI=off`) ou réservées au modèle local.
    AiDisabled,
    /// Aucune clé d'API enregistrée pour le fournisseur choisi (sujet : son nom).
    AiKeyMissing,
    /// Clé d'API illisible ou impossible à enregistrer : trousseau du système inaccessible.
    AiKeystore,
    /// Clé d'API refusée par le fournisseur.
    AiKeyRejected,
    /// Fournisseur saturé ou limite de requêtes atteinte.
    AiBusy,
    /// Le modèle a refusé de répondre (sujet : la catégorie du refus).
    AiRefused,
    /// Réponse inattendue du fournisseur (statut HTTP, flux illisible ; sujet : l'hôte).
    AiProvider,
    /// Serveur de modèles choisi injoignable (arrêté, mauvaise adresse ; sujet : l'adresse).
    AiServerUnreachable,
    /// Modèle inconnu du service ou absent du serveur local (sujet : le modèle).
    AiModelMissing,
    /// Demande trop longue pour la fenêtre de contexte du modèle (sujet : le modèle).
    AiContextExceeded,
    /// Demande impossible : paramètre absent ou non pris en charge (sujet : le paramètre).
    InvalidInput,
    /// GitHub Copilot CLI introuvable.
    CopilotMissing,
    /// GitHub Copilot CLI sans connexion valide (`copilot login`).
    CopilotLogin,
    /// Programme externe impossible à lancer ou en échec (sujet : la commande).
    ProcessFailed,
    /// Lecture ou écriture d'un fichier (dossier de travail de Copilot CLI).
    Io,
    /// Tâche interrompue (fil de travail arrêté).
    Internal,
    /// Adresse invalide (sujet : l'adresse).
    InvalidUrl,
    /// Adresse locale ou privée refusée (protection contre la SSRF ; sujet : l'hôte).
    Blocked,
    /// Pas de réponse dans le délai (sujet : l'hôte).
    Timeout,
    /// Hôte injoignable : réseau, proxy, pare-feu (sujet : l'hôte).
    Network,
    /* Mises à jour automatiques (application de bureau : src-tauri/src/updates.rs) */
    /// Mises à jour automatiques interdites sur ce poste (`LOGINU_UPDATES=off`).
    UpdatesDisabled,
    /// Vérification impossible : réseau, réponse illisible (sujet : le site).
    UpdateCheck,
    /// La dernière release ne propose pas de mise à jour automatique pour ce type
    /// d'installation (publiée sans `latest.json`, ou sans paquet pour ce système).
    UpdateUnavailable,
    /// Paquet téléchargé qui ne correspond pas à sa signature : jamais installé.
    UpdateSignature,
    /// Installation annulée (mot de passe administrateur refusé ou fenêtre fermée).
    UpdateCancelled,
    /// Téléchargement ou installation impossible.
    UpdateInstall,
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

/// Erreurs du moteur d'analyse partagé : mêmes codes, même sujet, même détail.
impl From<bestiaire_logparse::Error> for Error {
    fn from(error: bestiaire_logparse::Error) -> Self {
        use bestiaire_logparse::ErrorCode as Kit;
        let code = match error.code {
            Kit::InvalidPattern => ErrorCode::InvalidPattern,
            Kit::PatternWithoutGroup => ErrorCode::PatternWithoutGroup,
            Kit::UnnamedColumn => ErrorCode::UnnamedColumn,
            Kit::DuplicateColumn => ErrorCode::DuplicateColumn,
            Kit::InvalidColumnRegex => ErrorCode::InvalidColumnRegex,
            Kit::InvalidRegex => ErrorCode::InvalidRegex,
            Kit::InvalidDate => ErrorCode::InvalidDate,
        };
        Self {
            code,
            subject: error.subject,
            detail: error.detail,
        }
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
            ErrorCode::UrlUnsupported => "URLs can only be opened in the desktop app",
            ErrorCode::UrlFailed => "cannot fetch URL",
            ErrorCode::UrlUnauthorized => "authentication required or refused for URL",
            ErrorCode::UrlKeystore => "system keyring unavailable for the URL credentials",
            ErrorCode::ProfilerNotFound => "loginu-dotnet profiler not found",
            ErrorCode::ProfilerFailed => "loginu-dotnet profiler failed",
            ErrorCode::DotnetNotFound => ".NET runtime not found",
            ErrorCode::IngestDisabled => "HTTP reception is disabled",
            ErrorCode::DatanukiConnectionNotFound => "Datanuki connection not found",
            ErrorCode::KeyringFailed => "system keyring unavailable",
            ErrorCode::AiDisabled => "AI features are disabled on this computer",
            ErrorCode::AiKeyMissing => "no API key saved",
            ErrorCode::AiKeystore => "system keyring unavailable for the API key",
            ErrorCode::AiKeyRejected => "API key rejected",
            ErrorCode::AiBusy => "AI provider busy or rate limited",
            ErrorCode::AiRefused => "the model declined to answer",
            ErrorCode::AiProvider => "unexpected answer from the AI provider",
            ErrorCode::AiServerUnreachable => "model server unreachable",
            ErrorCode::AiModelMissing => "model not available",
            ErrorCode::AiContextExceeded => "request too long for the model",
            ErrorCode::InvalidInput => "invalid request",
            ErrorCode::CopilotMissing => "GitHub Copilot CLI not found",
            ErrorCode::CopilotLogin => "GitHub Copilot CLI is not signed in",
            ErrorCode::ProcessFailed => "external program failed",
            ErrorCode::Io => "file error",
            ErrorCode::Internal => "internal error",
            ErrorCode::InvalidUrl => "invalid address",
            ErrorCode::Blocked => "address refused (local or private network)",
            ErrorCode::Timeout => "timed out",
            ErrorCode::Network => "host unreachable",
            ErrorCode::UpdatesDisabled => "automatic updates are disabled on this computer",
            ErrorCode::UpdateCheck => "cannot check for updates",
            ErrorCode::UpdateUnavailable => "no automatic update available for this installation",
            ErrorCode::UpdateSignature => "the update does not match its signature",
            ErrorCode::UpdateCancelled => "update cancelled",
            ErrorCode::UpdateInstall => "cannot install the update",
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
