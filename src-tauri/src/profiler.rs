//! Profileur .NET en direct : l'application lance le compagnon `loggy-dotnet` (dossier
//! `dotnet/`), qui s'attache au processus choisi par EventPipe et envoie ses piles d'appels
//! à la réception HTTP de Loggy. Chaque session devient un flux (`profile-<nom>-<pid>`),
//! affiché par le panneau Profil.

use std::collections::HashMap;
use std::io::{ErrorKind, Read};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use loggy_core::{Error, ErrorCode};
use serde::{Deserialize, Serialize};

/// Programme lancé quand aucun chemin n'est réglé : outil .NET global (`dotnet tool install`).
const DEFAULT_PROGRAM: &str = "loggy-dotnet";
/// Délai laissé au compagnon pour envoyer sa dernière fenêtre avant d'être arrêté de force.
const STOP_GRACE: Duration = Duration::from_secs(5);

/// Processus .NET auquel le profileur peut s'attacher (`loggy-dotnet ps --json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetProcess {
    pub pid: u32,
    pub name: String,
    pub command_line: String,
}

/// Session de profilage lancée par Loggy.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfilerSession {
    pub pid: u32,
    pub name: String,
    /// Flux où arrivent les piles (`stream://<source>`).
    pub source: String,
    pub running: bool,
    /// Dernières lignes d'erreur du compagnon (processus disparu, droits…).
    pub message: String,
}

struct Running {
    child: Child,
    name: String,
    source: String,
    stderr: Arc<Mutex<String>>,
}

#[derive(Default)]
pub struct Profilers {
    sessions: Mutex<HashMap<u32, Running>>,
}

fn program(path: &str) -> &str {
    match path.trim() {
        "" => DEFAULT_PROGRAM,
        p => p,
    }
}

fn spawn_error(program: &str, e: &std::io::Error) -> Error {
    if e.kind() == ErrorKind::NotFound {
        Error::new(ErrorCode::ProfilerNotFound).subject(program)
    } else {
        Error::new(ErrorCode::ProfilerFailed).detail(e)
    }
}

/// Processus .NET de la machine (même utilisateur que Loggy).
pub fn processes(path: &str) -> Result<Vec<DotnetProcess>, Error> {
    let program = program(path);
    let output = Command::new(program)
        .args(["ps", "--json"])
        .stdin(Stdio::null())
        .output()
        .map_err(|e| spawn_error(program, &e))?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        return Err(Error::new(ErrorCode::ProfilerFailed).detail(message.trim()));
    }
    serde_json::from_slice(&output.stdout)
        .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))
}

/// Nom du flux d'une session : le même que celui choisi par le compagnon par défaut.
pub fn source_name(name: &str, pid: u32) -> String {
    loggy_core::stream::sanitize_name(&format!("profile-{name}-{pid}"))
}

impl Profilers {
    /// Lance le compagnon sur le processus `pid`, qui envoie à `loggy` (adresse HTTP).
    pub fn start(
        &self,
        path: &str,
        pid: u32,
        name: &str,
        loggy: &str,
    ) -> Result<ProfilerSession, Error> {
        let mut sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(running) = sessions.get_mut(&pid) {
            if matches!(running.child.try_wait(), Ok(None)) {
                return Ok(snapshot(pid, running));
            }
        }
        let program = program(path);
        let source = source_name(name, pid);
        let mut child = Command::new(program)
            .args(["profile", "--pid", &pid.to_string(), "--loggy", loggy])
            .args(["--source", &source])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| spawn_error(program, &e))?;
        // Messages d'erreur du compagnon, gardés pour l'interface (fin du texte seulement).
        let stderr = Arc::new(Mutex::new(String::new()));
        if let Some(mut pipe) = child.stderr.take() {
            let sink = Arc::clone(&stderr);
            std::thread::spawn(move || {
                let mut buffer = [0u8; 1024];
                while let Ok(n) = pipe.read(&mut buffer) {
                    if n == 0 {
                        break;
                    }
                    let mut text = sink.lock().unwrap_or_else(|p| p.into_inner());
                    text.push_str(&String::from_utf8_lossy(&buffer[..n]));
                    let excess = text.len().saturating_sub(4000);
                    if excess > 0 {
                        let cut = (excess..=text.len())
                            .find(|&i| text.is_char_boundary(i))
                            .unwrap_or(text.len());
                        text.drain(..cut);
                    }
                }
            });
        }
        let mut running = Running {
            child,
            name: name.to_owned(),
            source,
            stderr,
        };
        let session = snapshot(pid, &mut running);
        sessions.insert(pid, running);
        Ok(session)
    }

    /// Arrête la session du processus `pid` (sans effet si elle est déjà terminée).
    pub fn stop(&self, pid: u32) {
        let running = self
            .sessions
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&pid);
        if let Some(mut running) = running {
            terminate(&mut running.child);
        }
    }

    /// Sessions lancées, en cours ou terminées (avec le message d'erreur du compagnon).
    pub fn list(&self) -> Vec<ProfilerSession> {
        let mut sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        let mut list: Vec<ProfilerSession> = sessions
            .iter_mut()
            .map(|(&pid, running)| snapshot(pid, running))
            .collect();
        list.sort_by_key(|s| s.pid);
        list
    }
}

/// Fermeture de Loggy : les profileurs lancés s'arrêtent avec lui.
impl Drop for Profilers {
    fn drop(&mut self) {
        let sessions = std::mem::take(self.sessions.get_mut().unwrap_or_else(|p| p.into_inner()));
        for (_, mut running) in sessions {
            terminate(&mut running.child);
        }
    }
}

fn snapshot(pid: u32, running: &mut Running) -> ProfilerSession {
    let running_now = matches!(running.child.try_wait(), Ok(None));
    let message = running
        .stderr
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .lines()
        .rev()
        .take(3)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join("\n");
    ProfilerSession {
        pid,
        name: running.name.clone(),
        source: running.source.clone(),
        running: running_now,
        message,
    }
}

/// Arrêt propre : SIGTERM sous Unix (le compagnon envoie sa dernière fenêtre), arrêt forcé
/// au-delà de `STOP_GRACE` ou sous Windows.
fn terminate(child: &mut Child) {
    #[cfg(unix)]
    {
        let _ = Command::new("kill")
            .args(["-TERM", &child.id().to_string()])
            .status();
        let deadline = Instant::now() + STOP_GRACE;
        while Instant::now() < deadline {
            if !matches!(child.try_wait(), Ok(None)) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Faux compagnon : `ps --json` liste un processus, `profile` tourne jusqu'à l'arrêt.
    fn fake_companion(dir: &std::path::Path) -> String {
        let path = dir.join("loggy-dotnet");
        std::fs::write(
            &path,
            "#!/bin/sh\n\
             if [ \"$1\" = ps ]; then echo '[{\"pid\":42,\"name\":\"Acme.Api\",\"commandLine\":\"dotnet Acme.Api.dll\"}]'; exit 0; fi\n\
             echo \"attaché à $3, envoi vers $5 ($7)\" >&2\n\
             trap 'exit 0' TERM\n\
             while true; do sleep 0.05; done\n",
        )
        .unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.display().to_string()
    }

    #[test]
    fn lists_starts_and_stops_profilers() {
        let dir = tempfile::tempdir().unwrap();
        let program = fake_companion(dir.path());
        let list = processes(&program).unwrap();
        assert_eq!(list[0].name, "Acme.Api");
        assert_eq!(list[0].pid, 42);

        let profilers = Profilers::default();
        let session = profilers
            .start(&program, 42, "Acme.Api", "http://127.0.0.1:5341/")
            .unwrap();
        assert_eq!(session.source, "profile-Acme.Api-42");
        assert!(session.running);
        // Le message du compagnon arrive par son flux d'erreur, lu sur un autre fil.
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut message = String::new();
        while Instant::now() < deadline && message.is_empty() {
            std::thread::sleep(Duration::from_millis(50));
            message = profilers.list()[0].message.clone();
        }
        assert!(
            message.contains("envoi vers http://127.0.0.1:5341/"),
            "{message}"
        );
        profilers.stop(42);
        assert!(profilers.list().is_empty());
    }

    #[test]
    fn reports_a_missing_companion() {
        let error = processes("/chemin/inexistant/loggy-dotnet").unwrap_err();
        assert_eq!(error.code, ErrorCode::ProfilerNotFound);
    }
}
