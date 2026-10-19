//! Avancement des lectures longues (ouverture de vues, ajout ou relecture de fichiers), en
//! octets, pour la barre de progression de l'interface.
//!
//! Une opération déclare les fichiers qu'elle va lire ([`begin`]) ; les sources signalent
//! les octets lus et décodés au fil de la lecture. Les opérations simultanées s'additionnent,
//! et le compteur repart de zéro quand la dernière se termine.

use std::path::Path;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;

use serde::Serialize;

use crate::stream;

static ACTIVE: AtomicUsize = AtomicUsize::new(0);
static TOTAL: AtomicU64 = AtomicU64::new(0);
static DONE: AtomicU64 = AtomicU64::new(0);
static CURRENT: Mutex<String> = Mutex::new(String::new());

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    /// Une lecture est en cours.
    pub active: bool,
    pub done: u64,
    pub total: u64,
    /// Fichier en cours de lecture.
    pub current: String,
}

/// Opération en cours ; elle se termine quand la valeur est abandonnée.
pub struct Task(());

impl Drop for Task {
    fn drop(&mut self) {
        if ACTIVE.fetch_sub(1, Ordering::AcqRel) == 1 {
            TOTAL.store(0, Ordering::Relaxed);
            DONE.store(0, Ordering::Relaxed);
            CURRENT.lock().unwrap_or_else(|p| p.into_inner()).clear();
        }
    }
}

/// Taille à lire : celle du fichier, ou du tampon d'un flux reçu.
fn size_of(path: &str) -> u64 {
    match stream::stream_name(path) {
        Some(name) => stream::list()
            .iter()
            .find(|s| s.name == name)
            .map_or(0, |s| s.bytes as u64),
        None => std::fs::metadata(Path::new(path)).map_or(0, |m| m.len()),
    }
}

/// Déclare une opération qui va lire ces fichiers.
pub fn begin<'a>(paths: impl IntoIterator<Item = &'a str>) -> Task {
    ACTIVE.fetch_add(1, Ordering::AcqRel);
    let total: u64 = paths.into_iter().map(size_of).sum();
    TOTAL.fetch_add(total, Ordering::Relaxed);
    Task(())
}

/// Octets lus et décodés (sans effet hors d'une opération déclarée).
pub(crate) fn advance(bytes: u64, current: &str) {
    if ACTIVE.load(Ordering::Acquire) == 0 {
        return;
    }
    DONE.fetch_add(bytes, Ordering::Relaxed);
    let mut name = CURRENT.lock().unwrap_or_else(|p| p.into_inner());
    if *name != current {
        current.clone_into(&mut name);
    }
}

pub fn snapshot() -> Progress {
    let active = ACTIVE.load(Ordering::Acquire) > 0;
    let total = TOTAL.load(Ordering::Relaxed);
    Progress {
        active,
        // La surveillance des fichiers peut lire en même temps : jamais plus que le total.
        done: DONE.load(Ordering::Relaxed).min(total),
        total,
        current: CURRENT.lock().unwrap_or_else(|p| p.into_inner()).clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_bytes_while_a_task_is_running() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.log");
        std::fs::write(&path, "x".repeat(100)).unwrap();
        let path = path.display().to_string();

        advance(10, "ignoré");
        let task = begin([path.as_str()]);
        advance(40, "a.log");
        let progress = snapshot();
        assert!(progress.active);
        assert!(progress.total >= 100 && progress.done >= 40);
        assert_eq!(progress.current, "a.log");
        drop(task);
    }
}
