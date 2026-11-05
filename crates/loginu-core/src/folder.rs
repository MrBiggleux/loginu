//! Suivi de dossiers : recherche des fichiers dont le nom correspond à un motif. Repris du
//! kit du Bestiaire (`bestiaire-logingest`, sous-module `vendor/bestiaire`) : corriger là-bas.

pub use bestiaire_logingest::folder::{matching_files, scan, NamePattern, MAX_FILES_PER_FOLDER};
