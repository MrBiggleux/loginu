//! Compagnon .NET `loginu-dotnet` (dossier `dotnet/`), lancé par l'application :
//!
//! - **profileur en direct** : il s'attache au processus choisi par EventPipe et envoie ses
//!   piles d'appels à la réception HTTP de Loginu ; chaque session devient un flux
//!   (`profile-<nom>-<pid>`), affiché par le panneau Profil ;
//! - **applications lancées** (`loginu-dotnet run`) : une application .NET démarrée avec le
//!   startup hook de Loginu, dont les requêtes SQL (flux `sql-<nom>`) et la sortie console
//!   (`console-<nom>`) arrivent dans Loginu sans modifier son code ;
//! - **commandes ponctuelles** : variables d'environnement à poser ailleurs (`env`),
//!   installation de l'intercepteur EF6 dans une application .NET Framework (`ef6`),
//!   requête sur une base SQL Server, PostgreSQL ou Oracle (`sql`, JSON sur l'entrée).
//!
//! Le compagnon est livré avec l'application (ressources `dotnet/`, lancé par `dotnet`) ;
//! un chemin réglé, ou `loginu-dotnet` dans le PATH, le remplace.

use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use loginu_core::{Error, ErrorCode};
use serde::{Deserialize, Serialize};

/// Programme lancé quand aucun chemin n'est réglé ni livré : outil .NET global.
const DEFAULT_PROGRAM: &str = "loginu-dotnet";
/// Compagnon livré avec l'application (ressources), lancé par l'hôte `dotnet`.
const BUNDLED_DLL: &str = "loginu-dotnet.dll";
/// Nom du compagnon dans les versions ≤ 0.2 (Loggy).
const LEGACY_PROGRAM: &str = "loggy-dotnet";

/// Programme trouvé dans le PATH (avec les extensions de Windows).
fn on_path(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    let names: Vec<String> = if cfg!(windows) {
        ["exe", "cmd", "bat"]
            .iter()
            .map(|ext| format!("{name}.{ext}"))
            .collect()
    } else {
        vec![name.to_string()]
    };
    std::env::split_paths(&path).any(|dir| names.iter().any(|n| dir.join(n).is_file()))
}
/// Délai laissé au compagnon pour envoyer sa dernière fenêtre avant d'être arrêté de force.
const STOP_GRACE: Duration = Duration::from_secs(5);

/// Processus .NET auquel le profileur peut s'attacher (`loginu-dotnet ps --json`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DotnetProcess {
    pub pid: u32,
    pub name: String,
    pub command_line: String,
}

/// Session de profilage lancée par Loginu.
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

/// Application .NET lancée par Loginu (`loginu-dotnet run`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchSession {
    pub id: u32,
    pub name: String,
    /// Projet, DLL ou exécutable lancé.
    pub target: String,
    /// Flux des requêtes SQL.
    pub source: String,
    /// Flux de la sortie console (si demandée).
    pub console: Option<String>,
    pub running: bool,
    /// Dernières lignes du compagnon (démarrage, fin, erreurs).
    pub message: String,
}

/// Ce que l'interface demande au lancement.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchRequest {
    pub target: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub console: bool,
    #[serde(default)]
    pub profile: bool,
}

/// Programme du compagnon et ses premiers arguments (`dotnet loginu-dotnet.dll …`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Companion {
    program: String,
    prefix: Vec<String>,
}

impl Companion {
    fn command(&self) -> Command {
        let mut command = Command::new(&self.program);
        command.args(&self.prefix);
        command
    }

    fn spawn_error(&self, e: &std::io::Error) -> Error {
        match e.kind() {
            // Compagnon livré, mais pas d'hôte .NET pour le lancer.
            ErrorKind::NotFound if self.program == "dotnet" => {
                Error::new(ErrorCode::DotnetNotFound).subject("dotnet")
            }
            ErrorKind::NotFound => Error::new(ErrorCode::ProfilerNotFound).subject(&self.program),
            _ => Error::new(ErrorCode::ProfilerFailed).detail(e),
        }
    }
}

struct Running {
    child: Child,
    name: String,
    source: String,
    stderr: Arc<Mutex<String>>,
    /// Applications lancées : fermer l'entrée standard arrête le compagnon et l'application.
    stdin: Option<ChildStdin>,
    target: String,
    console: Option<String>,
}

#[derive(Default)]
pub struct Profilers {
    sessions: Mutex<HashMap<u32, Running>>,
    launches: Mutex<HashMap<u32, Running>>,
    next_launch: AtomicU32,
    /// Dossier du compagnon livré (ressources `dotnet/`).
    bundled: OnceLock<PathBuf>,
}

/// Nom du flux d'une session : le même que celui choisi par le compagnon par défaut.
pub fn source_name(name: &str, pid: u32) -> String {
    loginu_core::stream::sanitize_name(&format!("profile-{name}-{pid}"))
}

/// Nom d'une application lancée : celui du projet, de la DLL ou de l'exécutable.
fn launch_name(target: &str) -> String {
    let path = Path::new(target.trim_end_matches(['/', '\\']));
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("app");
    loginu_core::stream::sanitize_name(stem)
}

impl Profilers {
    /// Dossier du compagnon livré avec l'application (ressources).
    pub fn set_bundled(&self, folder: PathBuf) {
        let _ = self.bundled.set(folder);
    }

    /// Compagnon à lancer : chemin réglé (un `.dll` passe par `dotnet`), sinon celui livré,
    /// sinon `loginu-dotnet` du PATH.
    pub fn companion(&self, path: &str) -> Companion {
        let path = path.trim();
        let dll = |file: &Path| Companion {
            program: "dotnet".into(),
            prefix: vec![file.display().to_string()],
        };
        if !path.is_empty() {
            return if path.to_ascii_lowercase().ends_with(".dll") {
                dll(Path::new(path))
            } else {
                Companion {
                    program: path.into(),
                    prefix: Vec::new(),
                }
            };
        }
        match self.bundled.get().map(|f| f.join(BUNDLED_DLL)) {
            Some(file) if file.is_file() => dll(&file),
            _ => Companion {
                // Outil global installé par une version ≤ 0.2 (Loggy), s'il est le seul.
                program: if !on_path(DEFAULT_PROGRAM) && on_path(LEGACY_PROGRAM) {
                    LEGACY_PROGRAM.into()
                } else {
                    DEFAULT_PROGRAM.into()
                },
                prefix: Vec::new(),
            },
        }
    }

    /// Processus .NET de la machine (même utilisateur que Loginu).
    pub fn processes(&self, path: &str) -> Result<Vec<DotnetProcess>, Error> {
        let stdout = self.output(path, &["ps", "--json"])?;
        serde_json::from_str(&stdout).map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))
    }

    /// Lance une commande du compagnon jusqu'à son terme et renvoie sa sortie (`env`, `ef6`…).
    pub fn output(&self, path: &str, args: &[&str]) -> Result<String, Error> {
        self.output_with_input(path, args, None)
    }

    /// Comme `output`, avec `input` écrit sur l'entrée standard du compagnon (`sql` : la
    /// demande en JSON, qui ne passe pas par la ligne de commande, mot de passe compris).
    pub fn output_with_input(
        &self,
        path: &str,
        args: &[&str],
        input: Option<&str>,
    ) -> Result<String, Error> {
        let companion = self.companion(path);
        let mut child = companion
            .command()
            .args(args)
            .stdin(if input.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| companion.spawn_error(&e))?;
        if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
            // Fermée à la fin du bloc : le compagnon lit jusqu'à la fin de l'entrée.
            stdin
                .write_all(input.as_bytes())
                .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))?;
        }
        let output = child
            .wait_with_output()
            .map_err(|e| Error::new(ErrorCode::ProfilerFailed).detail(e))?;
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let message = if stderr.trim().is_empty() {
                &stdout
            } else {
                stderr.trim()
            };
            return Err(Error::new(ErrorCode::ProfilerFailed).detail(message));
        }
        Ok(stdout)
    }

    /// Lance le compagnon sur le processus `pid`, qui envoie à `loginu` (adresse HTTP).
    pub fn start(
        &self,
        path: &str,
        pid: u32,
        name: &str,
        loginu: &str,
    ) -> Result<ProfilerSession, Error> {
        let mut sessions = self.sessions.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(running) = sessions.get_mut(&pid) {
            if matches!(running.child.try_wait(), Ok(None)) {
                return Ok(snapshot(pid, running));
            }
        }
        let source = source_name(name, pid);
        let pid_arg = pid.to_string();
        let args = [
            "profile", "--pid", &pid_arg, "--loginu", loginu, "--source", &source,
        ];
        let mut running = self.spawn(path, &args, false)?;
        running.name = name.to_owned();
        running.source = source;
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
            terminate(&mut running);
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

    /// Lance une application .NET avec le startup hook (`loginu-dotnet run --attached`).
    pub fn launch(
        &self,
        path: &str,
        request: &LaunchRequest,
        loginu: &str,
    ) -> Result<LaunchSession, Error> {
        let name = launch_name(&request.target);
        let source = format!("sql-{name}");
        let console = request.console.then(|| format!("console-{name}"));
        let mut args: Vec<&str> = vec![
            "run",
            &request.target,
            "--attached",
            "--loginu",
            loginu,
            "--source",
            &source,
        ];
        if let Some(console) = &console {
            args.extend(["--console", "--console-source", console]);
        }
        if request.profile {
            args.push("--profile");
        }
        if !request.args.is_empty() {
            args.push("--");
            args.extend(request.args.iter().map(String::as_str));
        }
        let mut running = self.spawn(path, &args, true)?;
        running.name = name;
        running.source = source;
        running.target = request.target.clone();
        running.console = console;
        let id = self.next_launch.fetch_add(1, Ordering::Relaxed) + 1;
        let session = launch_snapshot(id, &mut running);
        self.launches
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .insert(id, running);
        Ok(session)
    }

    /// Arrête une application lancée (et son compagnon).
    pub fn stop_launch(&self, id: u32) {
        let running = self
            .launches
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id);
        if let Some(mut running) = running {
            terminate(&mut running);
        }
    }

    /// Applications lancées, en cours ou terminées.
    pub fn launches(&self) -> Vec<LaunchSession> {
        let mut launches = self.launches.lock().unwrap_or_else(|p| p.into_inner());
        let mut list: Vec<LaunchSession> = launches
            .iter_mut()
            .map(|(&id, running)| launch_snapshot(id, running))
            .collect();
        list.sort_by_key(|s| s.id);
        list
    }

    /// Lance le compagnon en arrière-plan ; son flux d'erreur est gardé pour l'interface.
    fn spawn(&self, path: &str, args: &[&str], attached: bool) -> Result<Running, Error> {
        let companion = self.companion(path);
        let mut child = companion
            .command()
            .args(args)
            .stdin(if attached {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| companion.spawn_error(&e))?;
        // Messages du compagnon, gardés pour l'interface (fin du texte seulement).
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
        let stdin = child.stdin.take();
        Ok(Running {
            child,
            name: String::new(),
            source: String::new(),
            stderr,
            stdin,
            target: String::new(),
            console: None,
        })
    }
}

/// Fermeture de Loginu : les compagnons lancés s'arrêtent avec lui.
impl Drop for Profilers {
    fn drop(&mut self) {
        for map in [&mut self.sessions, &mut self.launches] {
            let sessions = std::mem::take(map.get_mut().unwrap_or_else(|p| p.into_inner()));
            for (_, mut running) in sessions {
                terminate(&mut running);
            }
        }
    }
}

/// Dernières lignes du flux d'erreur du compagnon.
fn last_lines(running: &Running, count: usize) -> String {
    running
        .stderr
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .lines()
        .rev()
        .take(count)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect::<Vec<_>>()
        .join("\n")
}

fn snapshot(pid: u32, running: &mut Running) -> ProfilerSession {
    ProfilerSession {
        pid,
        name: running.name.clone(),
        source: running.source.clone(),
        running: matches!(running.child.try_wait(), Ok(None)),
        message: last_lines(running, 3),
    }
}

fn launch_snapshot(id: u32, running: &mut Running) -> LaunchSession {
    LaunchSession {
        id,
        name: running.name.clone(),
        target: running.target.clone(),
        source: running.source.clone(),
        console: running.console.clone(),
        running: matches!(running.child.try_wait(), Ok(None)),
        message: last_lines(running, 4),
    }
}

/// Arrêt propre : entrée standard fermée (application lancée) ou SIGTERM sous Unix (le
/// compagnon envoie sa dernière fenêtre), arrêt forcé au-delà de `STOP_GRACE`.
fn terminate(running: &mut Running) {
    let child = &mut running.child;
    let graceful = running.stdin.take().is_some() || ask_to_stop(child);
    if graceful {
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

/// SIGTERM sous Unix (le compagnon envoie sa dernière fenêtre puis s'arrête) ; `false`
/// ailleurs, où seul l'arrêt forcé reste possible.
#[cfg(unix)]
fn ask_to_stop(child: &Child) -> bool {
    let _ = Command::new("kill")
        .args(["-TERM", &child.id().to_string()])
        .status();
    true
}

#[cfg(not(unix))]
fn ask_to_stop(_child: &Child) -> bool {
    false
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// Faux compagnon : `ps --json` liste un processus, `env` écrit une variable, `profile`
    /// tourne jusqu'à l'arrêt, `run` jusqu'à la fermeture de son entrée standard.
    fn fake_companion(dir: &std::path::Path) -> String {
        let path = dir.join("loginu-dotnet");
        std::fs::write(
            &path,
            "#!/bin/sh\n\
             if [ \"$1\" = ps ]; then echo '[{\"pid\":42,\"name\":\"Acme.Api\",\"commandLine\":\"dotnet Acme.Api.dll\"}]'; exit 0; fi\n\
             if [ \"$1\" = env ]; then echo \"LOGINU_URL=$5\"; exit 0; fi\n\
             if [ \"$1\" = ef6 ]; then echo 'introuvable' >&2; exit 1; fi\n\
             if [ \"$1\" = sql ]; then cat; exit 0; fi\n\
             if [ \"$1\" = run ]; then echo \"lancement de $2 vers $5 ($7)\" >&2; cat > /dev/null; echo 'arrêté' >&2; exit 0; fi\n\
             echo \"attaché à $3, envoi vers $5 ($7)\" >&2\n\
             trap 'exit 0' TERM\n\
             while true; do sleep 0.05; done\n",
        )
        .unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path.display().to_string()
    }

    /// Attend qu'une condition soit vraie (messages lus sur un autre fil).
    fn eventually(mut check: impl FnMut() -> bool) -> bool {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if check() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        false
    }

    #[test]
    fn lists_starts_and_stops_profilers() {
        let dir = tempfile::tempdir().unwrap();
        let program = fake_companion(dir.path());
        let profilers = Profilers::default();
        let list = profilers.processes(&program).unwrap();
        assert_eq!(list[0].name, "Acme.Api");
        assert_eq!(list[0].pid, 42);

        let session = profilers
            .start(&program, 42, "Acme.Api", "http://127.0.0.1:5341/")
            .unwrap();
        assert_eq!(session.source, "profile-Acme.Api-42");
        assert!(session.running);
        let mut message = String::new();
        assert!(eventually(|| {
            message = profilers.list()[0].message.clone();
            message.contains("envoi vers http://127.0.0.1:5341/")
        }));
        profilers.stop(42);
        assert!(profilers.list().is_empty());
    }

    #[test]
    fn launches_an_application_and_stops_it_by_closing_its_input() {
        let dir = tempfile::tempdir().unwrap();
        let program = fake_companion(dir.path());
        let profilers = Profilers::default();
        let request = LaunchRequest {
            target: "/src/Acme.Orders/Acme.Orders.csproj".into(),
            args: vec!["--port".into(), "5000".into()],
            console: true,
            profile: false,
        };
        let session = profilers
            .launch(&program, &request, "http://127.0.0.1:5341/")
            .unwrap();
        assert_eq!(session.name, "Acme.Orders");
        assert_eq!(session.source, "sql-Acme.Orders");
        assert_eq!(session.console.as_deref(), Some("console-Acme.Orders"));
        assert!(eventually(|| {
            profilers.launches()[0]
            .message
            .contains("lancement de /src/Acme.Orders/Acme.Orders.csproj vers http://127.0.0.1:5341/ (sql-Acme.Orders)")
        }));

        profilers.stop_launch(session.id);
        assert!(profilers.launches().is_empty());
    }

    #[test]
    fn runs_one_shot_commands() {
        let dir = tempfile::tempdir().unwrap();
        let program = fake_companion(dir.path());
        let profilers = Profilers::default();
        let env = profilers
            .output(
                &program,
                &["env", "--shell", "text", "--loginu", "http://x:1"],
            )
            .unwrap();
        assert_eq!(env, "LOGINU_URL=http://x:1");
        let error = profilers.output(&program, &["ef6", "install"]).unwrap_err();
        assert_eq!(error.code, ErrorCode::ProfilerFailed);
        assert_eq!(error.detail.as_deref(), Some("introuvable"));
        // `sql` : la demande arrive par l'entrée standard.
        let echoed = profilers
            .output_with_input(&program, &["sql"], Some(r#"{"sql":"SELECT 1"}"#))
            .unwrap();
        assert_eq!(echoed, r#"{"sql":"SELECT 1"}"#);
    }

    #[test]
    fn prefers_the_configured_then_the_bundled_companion() {
        let dir = tempfile::tempdir().unwrap();
        let profilers = Profilers::default();
        assert_eq!(profilers.companion("").program, "loginu-dotnet");
        std::fs::write(dir.path().join(BUNDLED_DLL), "").unwrap();
        profilers.set_bundled(dir.path().to_path_buf());
        let bundled = profilers.companion(" ");
        assert_eq!(bundled.program, "dotnet");
        assert_eq!(
            bundled.prefix,
            [dir.path().join(BUNDLED_DLL).display().to_string()]
        );
        assert_eq!(
            profilers.companion("/opt/loginu-dotnet").program,
            "/opt/loginu-dotnet"
        );
        assert_eq!(
            profilers.companion("C:/x/loginu-dotnet.DLL").program,
            "dotnet"
        );
    }

    #[test]
    fn reports_a_missing_companion() {
        let error = Profilers::default()
            .processes("/chemin/inexistant/loginu-dotnet")
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::ProfilerNotFound);
    }
}
