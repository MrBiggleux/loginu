//! Secrets propres à Loginu dans le trousseau du système : clés d'API des aides IA
//! (`ai:anthropic`…). Service `loginu` (ce que montrent le Trousseau de macOS ou le
//! Gestionnaire d'identification de Windows), un compte par secret ; jamais écrits dans un
//! fichier ni envoyés à l'interface.

use loginu_core::{Error, ErrorCode};

const SERVICE: &str = "loginu";

fn failure(e: keyring::Error) -> Error {
    Error::new(ErrorCode::AiKeystore).detail(e)
}

fn entry(name: &str) -> Result<keyring::Entry, Error> {
    keyring::Entry::new(SERVICE, name).map_err(failure)
}

/// Valeur enregistrée sous `name`, `None` si elle n'existe pas.
pub fn get(name: &str) -> Result<Option<String>, Error> {
    match entry(name)?.get_password() {
        Ok(value) if !value.is_empty() => Ok(Some(value)),
        Ok(_) | Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(failure(e)),
    }
}

/// Enregistre `value` sous `name` (remplace la précédente).
pub fn set(name: &str, value: &str) -> Result<(), Error> {
    entry(name)?.set_password(value).map_err(failure)
}

/// Supprime la valeur enregistrée sous `name` (rien à faire si elle n'existe pas).
pub fn delete(name: &str) -> Result<(), Error> {
    match entry(name)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(failure(e)),
    }
}
