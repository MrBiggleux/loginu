//! Flux reçus par le réseau (HTTP, UDP, syslog, OTLP) : des tampons en mémoire, lus par les
//! sources comme des fichiers (chemin `stream://nom`), avec les mêmes décodeurs. Le registre
//! vient du kit du Bestiaire (`bestiaire-logingest`, sous-module `vendor/bestiaire`), où
//! l'écoute réseau écrit : corriger là-bas.

pub use bestiaire_logingest::stream::{
    append, list, read, remove, revision, sanitize_name, set_max_bytes, stream_name, StreamInfo,
    StreamRead, DEFAULT_MAX_BYTES, STREAM_SCHEME,
};
