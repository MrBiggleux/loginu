//! Fournisseur GitHub Copilot : la demande passe par GitHub Copilot CLI (`copilot`),
//! installée et connectée par l'utilisateur (`copilot login`, ou la session de `gh`). Loginu
//! ne voit aucun jeton : la CLI s'authentifie seule, et l'usage est décompté de l'abonnement
//! Copilot de l'utilisateur (ou de son entreprise).
//!
//! Mode non interactif, sans aucun outil (`--available-tools none`) : le modèle ne peut ni
//! lire, ni écrire, ni lancer de commande ; il répond seulement. La demande est passée sur
//! l'entrée standard (pas de limite de longueur de la ligne de commande sous Windows), la
//! réponse lue au fil de l'eau sur la sortie (`-s` : la réponse seule).

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use loginu_core::Error;
use serde::Serialize;

use crate::ai::{AiText, Prompt};

/// Délai maximal d'une demande (au-delà, la CLI est arrêtée).
const TIMEOUT: Duration = Duration::from_secs(300);

#[cfg(windows)]
const NAMES: &[&str] = &["copilot.exe", "copilot.cmd"];
#[cfg(not(windows))]
const NAMES: &[&str] = &["copilot"];

/// Dossiers où chercher la CLI en plus du PATH : une application lancée depuis le Finder
/// (macOS) ou un raccourci n'hérite pas du PATH du terminal (Homebrew, npm…).
fn extra_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let home =
        std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if cfg!(windows) {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(Path::new(&appdata).join("npm"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let local = Path::new(&local);
            dirs.push(local.join("Microsoft").join("WinGet").join("Links"));
            dirs.push(local.join("Programs").join("GitHub Copilot CLI"));
        }
    } else {
        dirs.push("/opt/homebrew/bin".into());
        dirs.push("/usr/local/bin".into());
        if let Some(home) = &home {
            dirs.push(home.join(".local/bin"));
            dirs.push(home.join(".npm-global/bin"));
            dirs.push(home.join(".volta/bin"));
        }
    }
    dirs
}

/// PATH donné à la CLI : celui de Loginu, complété des dossiers usuels (la version npm
/// de la CLI a besoin de `node`, souvent rangé à côté).
fn search_path() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    for dir in extra_dirs() {
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs
}

/// Chemin de la CLI, si elle est installée.
pub fn program() -> Option<PathBuf> {
    search_path()
        .into_iter()
        .flat_map(|dir| NAMES.iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
}

fn command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    if let Ok(path) = std::env::join_paths(search_path()) {
        cmd.env("PATH", path);
    }
    cmd.env("NO_COLOR", "1");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW : pas de console qui s'affiche
    }
    cmd
}

/// État de la CLI pour les réglages : installée ou non, et sa version.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopilotStatus {
    pub installed: bool,
    pub version: Option<String>,
}

/// Cherche la CLI et lit sa version (rapide, sans réseau ni requête facturée).
pub fn status() -> CopilotStatus {
    let Some(program) = program() else {
        return CopilotStatus::default();
    };
    let version = command(&program)
        .arg("--version")
        .stdin(Stdio::null())
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            let text = String::from_utf8_lossy(&o.stdout).into_owned();
            text.split_whitespace()
                .find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit()))
                .map(|v| v.trim_end_matches('.').to_string())
        });
    CopilotStatus {
        installed: true,
        version,
    }
}

/// Connexion de la CLI au compte GitHub : `copilot login` ouvre le navigateur et attend
/// l'autorisation (au plus `TIMEOUT`).
pub fn login() -> Result<(), Error> {
    let program = program().ok_or_else(|| err!(CopilotMissing))?;
    let mut child = command(&program)
        .args(["login", "--web-flow"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            err!(AiProvider)
                .subject("copilot login")
                .detail(e.to_string())
        })?;
    let started = Instant::now();
    loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|e| err!(AiProvider).detail(e.to_string()))?
        {
            if status.success() {
                return Ok(());
            }
            let mut detail = String::new();
            if let Some(mut stderr) = child.stderr.take() {
                let _ = stderr.read_to_string(&mut detail);
            }
            return Err(err!(AiProvider)
                .subject("copilot login")
                .detail(detail.trim().to_string()));
        }
        if started.elapsed() > TIMEOUT {
            let _ = child.kill();
            let _ = child.wait();
            return Err(err!(AiProvider)
                .subject("copilot login")
                .detail("délai dépassé"));
        }
        std::thread::sleep(Duration::from_millis(250));
    }
}

/// Texte envoyé à la CLI : la consigne puis la demande. La CLI garde sa propre consigne
/// d'agent ; la nôtre, dans le message, lui dit de répondre directement.
pub fn prompt_text(prompt: &Prompt) -> String {
    format!(
        "<instructions>\n{}\n\nYou have no tools: answer directly with the requested output \
         only, whatever its length.\n</instructions>\n\n{}\n",
        prompt.system, prompt.user
    )
}

/// Erreur d'après la sortie d'erreur de la CLI.
fn failure(stderr: &str) -> Error {
    let text = stderr.trim();
    let lower = text.to_lowercase();
    if lower.contains("no authentication information")
        || lower.contains("could not be validated")
        || lower.contains("/login")
        || lower.contains("not authenticated")
    {
        return err!(CopilotLogin).detail(text.to_string());
    }
    if lower.contains("rate limit") || lower.contains("quota") {
        return err!(AiBusy)
            .subject("GitHub Copilot")
            .detail(text.to_string());
    }
    err!(AiProvider)
        .subject("GitHub Copilot")
        .detail(text.to_string())
}

/// Ajoute à `pending` les octets lus et rend le texte complet (un caractère UTF-8 coupé
/// entre deux lectures attend la suivante).
fn take_text(pending: &mut Vec<u8>, bytes: &[u8]) -> String {
    pending.extend_from_slice(bytes);
    let valid = match std::str::from_utf8(pending) {
        Ok(_) => pending.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        // Octets invalides : remplacés, rien n'est retenu.
        Err(_) => pending.len(),
    };
    let text = String::from_utf8_lossy(&pending[..valid]).into_owned();
    pending.drain(..valid);
    text
}

/// Envoie `prompt` à Copilot (`model` : `auto` ou vide pour laisser Copilot choisir) ;
/// `on_text` reçoit chaque morceau de texte. Bloquant : à lancer hors du fil principal.
pub fn complete(
    model: &str,
    prompt: &Prompt,
    cancel: Arc<AtomicBool>,
    mut on_text: impl FnMut(&str),
) -> Result<AiText, Error> {
    let program = program().ok_or_else(|| err!(CopilotMissing))?;
    // Dossier de travail vide : rien d'un dépôt n'est chargé (instructions, skills…).
    let work = std::env::temp_dir().join("loginu-copilot");
    std::fs::create_dir_all(&work).map_err(|e| err!(AiProvider).detail(e.to_string()))?;
    let mut cmd = command(&program);
    cmd.args([
        "-s",
        "--no-color",
        "--stream",
        "on",
        "--available-tools",
        "none",
        "--no-custom-instructions",
        "--disable-builtin-mcps",
        "--no-ask-user",
        "--log-level",
        "none",
    ]);
    let model = model.trim();
    if !model.is_empty() && model != "auto" {
        cmd.args(["--model", model]);
    }
    let mut child: Child = cmd
        .current_dir(&work)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| err!(AiProvider).subject("copilot").detail(e.to_string()))?;

    // Entrée et sortie d'erreur dans leurs fils : une longue demande ne bloque pas la
    // lecture de la réponse (tampons des tubes limités).
    let input = prompt_text(prompt);
    let mut stdin = child.stdin.take();
    let writer = std::thread::spawn(move || {
        if let Some(stdin) = stdin.as_mut() {
            let _ = stdin.write_all(input.as_bytes());
        }
        drop(stdin);
    });
    let mut stderr = child.stderr.take();
    let errors = std::thread::spawn(move || {
        let mut text = String::new();
        if let Some(stderr) = stderr.as_mut() {
            let _ = stderr.read_to_string(&mut text);
        }
        text
    });
    let mut stdout = child.stdout.take().ok_or_else(|| err!(AiProvider))?;

    // Surveillance : annulation demandée ou délai dépassé, la CLI est arrêtée (la lecture
    // de la sortie se termine alors d'elle-même).
    let child = Arc::new(Mutex::new(child));
    let done = Arc::new(AtomicBool::new(false));
    let stopped = Arc::new(AtomicBool::new(false));
    let watcher = {
        let child = child.clone();
        let done = done.clone();
        let stopped = stopped.clone();
        let cancel = cancel.clone();
        let started = Instant::now();
        std::thread::spawn(move || {
            while !done.load(Ordering::Relaxed) {
                if cancel.load(Ordering::Relaxed) || started.elapsed() > TIMEOUT {
                    stopped.store(true, Ordering::Relaxed);
                    if let Ok(mut child) = child.lock() {
                        let _ = child.kill();
                    }
                    break;
                }
                std::thread::sleep(Duration::from_millis(100));
            }
        })
    };

    let mut out = AiText::default();
    let mut pending = Vec::new();
    let mut buf = [0u8; 4096];
    loop {
        match stdout.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let text = take_text(&mut pending, &buf[..n]);
                if !text.is_empty() {
                    out.text.push_str(&text);
                    on_text(&text);
                }
            }
        }
    }
    let status = child
        .lock()
        .map_err(|e| err!(AiProvider).detail(e.to_string()))?
        .wait()
        .map_err(|e| err!(AiProvider).detail(e.to_string()))?;
    done.store(true, Ordering::Relaxed);
    let _ = watcher.join();
    let _ = writer.join();
    let stderr = errors.join().unwrap_or_default();
    if stopped.load(Ordering::Relaxed) {
        out.cancelled = cancel.load(Ordering::Relaxed);
        if !out.cancelled {
            return Err(err!(AiBusy)
                .subject("GitHub Copilot")
                .detail("délai dépassé"));
        }
        return Ok(out);
    }
    if !status.success() {
        return Err(failure(&stderr));
    }
    // `-s` termine la réponse par une fin de ligne.
    let trimmed = out.text.trim_end().len();
    out.text.truncate(trimmed);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texte_coupe_entre_deux_lectures() {
        let mut pending = Vec::new();
        let bytes = "é".as_bytes();
        assert_eq!(take_text(&mut pending, &[b'a', bytes[0]]), "a");
        assert_eq!(take_text(&mut pending, &bytes[1..]), "é");
        assert!(pending.is_empty());
    }

    #[test]
    fn erreurs_de_la_cli() {
        assert_eq!(
            failure("Error: No authentication information found.").code,
            loginu_core::ErrorCode::CopilotLogin
        );
        assert_eq!(
            failure("Error: model unknown").code,
            loginu_core::ErrorCode::AiProvider
        );
    }

    #[test]
    fn demande_envoyee() {
        let text = prompt_text(&Prompt {
            system: "Sois bref.".into(),
            user: "<diff>\n+a\n</diff>".into(),
            max_tokens: 10,
            effort: "low",
        });
        assert!(text.starts_with("<instructions>\nSois bref."));
        assert!(text.ends_with("<diff>\n+a\n</diff>\n"));
    }
}
