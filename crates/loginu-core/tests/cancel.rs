//! Annulation des ouvertures. Dans son propre binaire de test (donc son propre processus) :
//! l'annulation est globale, et interromprait les ouvertures des autres tests, lancés en
//! parallèle dans le même processus.

use loginu_core::{progress, ErrorCode, FolderSpec, ParserConfig, Profile, SourceSpec, View};

fn spec(path: &std::path::Path) -> SourceSpec {
    SourceSpec {
        path: path.display().to_string(),
        profile: Profile {
            id: "texte".into(),
            name: "Texte".into(),
            parser: ParserConfig::default(),
        },
        offset_minutes: 0,
    }
}

#[test]
fn cancels_openings_but_not_the_watcher() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("app.log");
    std::fs::write(&path, "2026-10-19 09:41:02 INFO une ligne\n".repeat(1000)).unwrap();

    // Une ouverture est en cours (la carte d'avancement est affichée) : l'utilisateur annule.
    let running = progress::begin([]);
    progress::cancel();
    assert!(progress::snapshot().cancelled);
    let error = View::open(&[spec(&path)]).err().unwrap();
    assert_eq!(error.code, ErrorCode::Cancelled);

    // Ajout d'un fichier à une vue, et suivi d'un dossier : annulés aussi, sans trace.
    let mut view = View::open(&[]).unwrap_or_else(|e| panic!("vue vide : {e}"));
    assert_eq!(
        view.add_source(&spec(&path)).err().unwrap().code,
        ErrorCode::Cancelled
    );
    let folder = FolderSpec {
        path: dir.path().display().to_string(),
        pattern: "*.log".into(),
        recursive: false,
        offset_minutes: 0,
        profile: None,
        candidates: Vec::new(),
    };
    assert_eq!(
        view.add_folder(folder.clone()).err().unwrap().code,
        ErrorCode::Cancelled
    );
    assert!(view.sources().is_empty());

    // La surveillance des vues ouvertes, sur un autre fil, n'est pas interrompue.
    let other = path.clone();
    let watcher = std::thread::spawn(move || {
        let mut source = loginu_core::source::Source::new(other, &ParserConfig::default()).unwrap();
        source.poll().map(|_| source.entries().len())
    });
    assert_eq!(watcher.join().unwrap().unwrap(), 1000);

    // Fin des opérations : l'annulation est oubliée, la suivante ouverture aboutit.
    drop(running);
    assert!(!progress::snapshot().cancelled);
    let view = View::open(&[spec(&path)]).unwrap();
    assert_eq!(view.sources().len(), 1);
    let mut view = View::open(&[]).unwrap();
    view.add_folder(folder).unwrap();
    assert_eq!(view.sources().len(), 1);
}
