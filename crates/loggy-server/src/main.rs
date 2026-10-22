//! `loggy-server` : Loginu sans fenêtre, consulté depuis un navigateur.
//!
//! ```text
//! loggy-server --listen 0.0.0.0:8443 --tls-cert cert.pem --tls-key key.pem \
//!              --root /var/log --token "$TOKEN" --udp 0.0.0.0:7071 --syslog 0.0.0.0:514
//! ```

use std::net::SocketAddr;
use std::path::PathBuf;

use clap::Parser;
use loggy_ingest::IngestConfig;
use loggy_server::{router, Options, Server};

/// Serveur Loginu : interface web, lecture des logs du serveur et réception par le réseau.
#[derive(Parser)]
#[command(version, about)]
struct Args {
    /// Adresse et port d'écoute (HTTP, ou HTTPS avec --tls-cert et --tls-key).
    #[arg(long, env = "LOGGY_LISTEN", default_value = "127.0.0.1:8080")]
    listen: SocketAddr,

    /// Certificat TLS (PEM, chaîne complète) : active HTTPS.
    #[arg(long, env = "LOGGY_TLS_CERT", requires = "tls_key")]
    tls_cert: Option<PathBuf>,

    /// Clé privée TLS (PEM).
    #[arg(long, env = "LOGGY_TLS_KEY", requires = "tls_cert")]
    tls_key: Option<PathBuf>,

    /// Dossier dont les fichiers peuvent être ouverts (répétable). Sans --root, seuls les
    /// flux reçus par le réseau sont lisibles.
    #[arg(long = "root", env = "LOGGY_ROOTS", value_delimiter = ',')]
    roots: Vec<PathBuf>,

    /// Jeton exigé par l'interface, l'API et la réception (en-tête `Authorization: Bearer`,
    /// `X-Seq-ApiKey` ou paramètre `?token=`).
    #[arg(long, env = "LOGGY_TOKEN", hide_env_values = true)]
    token: Option<String>,

    /// Réception UDP (log4j XML), par exemple 0.0.0.0:7071.
    #[arg(long, env = "LOGGY_UDP")]
    udp: Option<SocketAddr>,

    /// Réception syslog en UDP et en TCP (RFC 5424, RFC 3164), par exemple 0.0.0.0:514.
    /// Un port inférieur à 1024 demande des droits d'administrateur hors conteneur.
    #[arg(long, env = "LOGGY_SYSLOG")]
    syslog: Option<SocketAddr>,

    /// Build de l'interface web (dossier `dist/`). Par défaut : `web` à côté de l'exécutable,
    /// sinon `dist` dans le dossier courant.
    #[arg(long, env = "LOGGY_WEB")]
    web: Option<PathBuf>,

    /// Mémoire maximale par flux reçu, en Mo.
    #[arg(long, env = "LOGGY_MAX_STREAM_MB", default_value_t = 64)]
    max_stream_mb: usize,

    /// Nombre maximal de vues ouvertes sur le serveur.
    #[arg(long, env = "LOGGY_MAX_VIEWS", default_value_t = 64)]
    max_views: usize,
}

fn default_web() -> Option<PathBuf> {
    let beside = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|dir| dir.join("web")));
    [beside, Some(PathBuf::from("dist"))]
        .into_iter()
        .flatten()
        .find(|dir| dir.join("index.html").is_file())
}

#[tokio::main]
async fn main() {
    let args = Args::parse();
    loggy_core::stream::set_max_bytes(args.max_stream_mb.saturating_mul(1024 * 1024));

    let web = args.web.clone().or_else(default_web);
    match &web {
        Some(dir) => eprintln!("Interface : {}", dir.display()),
        None => eprintln!("Interface introuvable (--web) : API seule"),
    }
    if args.roots.is_empty() {
        eprintln!("Aucun dossier autorisé (--root) : seuls les flux reçus sont lisibles");
    }
    if args.token.is_none() && !args.listen.ip().is_loopback() {
        eprintln!(
            "Attention : écoute sur {} sans jeton d'accès (--token)",
            args.listen
        );
    }

    let server = Server::new(Options {
        roots: args.roots,
        token: args.token,
        web,
        max_views: args.max_views,
        udp: args.udp,
        syslog: args.syslog,
    });
    server.spawn_watcher();

    // Réception UDP et syslog : l'écoute est gardée jusqu'à l'arrêt du serveur.
    let _ingest = if args.udp.is_some() || args.syslog.is_some() {
        let listener = loggy_ingest::listen(&IngestConfig {
            http: None,
            udp: args.udp,
            syslog: args.syslog,
            // OTLP : servi sur le port principal (`/v1/traces`, `/v1/logs`), avec le jeton.
            otlp: None,
        })
        .await;
        if let Some(error) = &listener.status().error {
            eprintln!("{error}");
            std::process::exit(1);
        }
        if let Some(addr) = args.udp {
            eprintln!("Réception UDP : {addr}");
        }
        if let Some(addr) = args.syslog {
            eprintln!("Réception syslog (UDP et TCP) : {addr}");
        }
        Some(listener)
    } else {
        None
    };

    let app = router(server).into_make_service_with_connect_info::<SocketAddr>();
    let result = match (args.tls_cert, args.tls_key) {
        (Some(cert), Some(key)) => {
            let _ = rustls::crypto::ring::default_provider().install_default();
            let config =
                match axum_server::tls_rustls::RustlsConfig::from_pem_file(&cert, &key).await {
                    Ok(config) => config,
                    Err(e) => {
                        eprintln!("Certificat ou clé TLS illisible : {e}");
                        std::process::exit(1);
                    }
                };
            eprintln!("Loginu : https://{}", args.listen);
            axum_server::bind_rustls(args.listen, config)
                .serve(app)
                .await
        }
        _ => {
            eprintln!("Loginu : http://{}", args.listen);
            axum_server::bind(args.listen).serve(app).await
        }
    };
    if let Err(e) = result {
        eprintln!("Écoute impossible sur {} : {e}", args.listen);
        std::process::exit(1);
    }
}
