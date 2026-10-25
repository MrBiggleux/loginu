//! Connexions de Datanuki (application de bases de données de la même famille) : Loginu les
//! propose pour exécuter les requêtes des logs, sans les ressaisir.
//!
//! Lecture seule : `connections.json` du dossier de configuration de Datanuki (identifiant
//! Tauri `io.github.mrbiggleux.datanuki`), et les mots de passe dans le trousseau du système
//! (service `datanuki`, compte `connection:<id>:password`), lus seulement au moment
//! d'exécuter : ils ne passent jamais par l'interface ni par les réglages de Loginu.

use std::path::{Path, PathBuf};

use loginu_core::{Error, ErrorCode};
use serde::{Deserialize, Serialize};

const IDENTIFIER: &str = "io.github.mrbiggleux.datanuki";
const KEYRING_SERVICE: &str = "datanuki";

/// Fichier des connexions de Datanuki, sous le dossier de configuration du système
/// (`%APPDATA%`, `~/Library/Application Support`, `~/.config`).
pub fn connections_file(config_dir: &Path) -> PathBuf {
    config_dir.join(IDENTIFIER).join("connections.json")
}

/// Connexion telle que Datanuki l'enregistre (champs absents : valeurs par défaut).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    id: String,
    name: String,
    provider: String,
    #[serde(default)]
    host: String,
    #[serde(default)]
    port: Option<u16>,
    #[serde(default)]
    database: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    ssl: String,
    #[serde(default)]
    integrated: bool,
    #[serde(default)]
    color: Option<String>,
    #[serde(default)]
    folder: Option<String>,
    #[serde(default)]
    has_password: bool,
}

/// Connexion proposée à l'interface : sans mot de passe.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatanukiConnection {
    pub id: String,
    pub name: String,
    /// Base selon Datanuki (`postgres`, `sql-server`, `mysql`…).
    pub kind: String,
    /// Base selon Loginu (`sqlserver`, `postgres`, `oracle`) ; `None` : non exécutable ici.
    pub provider: Option<&'static str>,
    /// Chaîne de connexion ADO.NET, sans le mot de passe.
    pub connection_string: String,
    pub color: Option<String>,
    pub folder: Option<String>,
    /// Un mot de passe est enregistré dans le trousseau.
    pub has_password: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatanukiConnections {
    /// Le fichier de Datanuki existe (Datanuki est installé et a servi sur ce poste).
    pub found: bool,
    pub path: String,
    pub connections: Vec<DatanukiConnection>,
}

/// Connexions du fichier ; une connexion illisible (base inconnue, champ invalide) est
/// ignorée, les autres restent proposées.
pub fn list(path: &Path) -> DatanukiConnections {
    let connections = std::fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<serde_json::Value>>(&text).ok())
        .map(|items| {
            items
                .into_iter()
                .filter_map(|v| serde_json::from_value::<Saved>(v).ok())
                .map(|s| DatanukiConnection {
                    provider: provider(&s.provider),
                    connection_string: connection_string(&s).unwrap_or_default(),
                    id: s.id,
                    name: s.name,
                    kind: s.provider,
                    color: s.color,
                    folder: s.folder.filter(|f| !f.trim().is_empty()),
                    has_password: s.has_password,
                })
                .collect()
        })
        .unwrap_or_default();
    DatanukiConnections {
        found: path.is_file(),
        path: path.display().to_string(),
        connections,
    }
}

/// Base de Loginu correspondant à celle de Datanuki.
fn provider(kind: &str) -> Option<&'static str> {
    match kind {
        "sql-server" => Some("sqlserver"),
        "postgres" => Some("postgres"),
        "oracle" => Some("oracle"),
        _ => None,
    }
}

/// Valeur d'une chaîne de connexion, entre guillemets si besoin (`;`, `=`, guillemets,
/// espaces aux extrémités).
fn quote(value: &str) -> String {
    let special = value.contains([';', '=', '"', '\''])
        || value.starts_with(char::is_whitespace)
        || value.ends_with(char::is_whitespace);
    if special {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_owned()
    }
}

/// Chaîne de connexion ADO.NET (sans mot de passe), avec les mêmes choix que Datanuki : port
/// par défaut, chiffrement selon `ssl`, instance nommée de SQL Server, EZConnect d'Oracle.
fn connection_string(s: &Saved) -> Option<String> {
    let mut parts: Vec<(&str, String)> = Vec::new();
    match s.provider.as_str() {
        "sql-server" => {
            // `serveur\instance` : le port vient de SQL Browser.
            let server = match s.port {
                Some(port) if !s.host.contains('\\') => format!("{},{port}", s.host),
                _ => s.host.clone(),
            };
            parts.push(("Server", server));
            if !s.database.is_empty() {
                parts.push(("Database", s.database.clone()));
            }
            if s.integrated {
                parts.push(("Integrated Security", "True".into()));
            } else {
                parts.push(("User Id", s.username.clone()));
            }
            let (encrypt, trust) = match s.ssl.as_str() {
                "disable" => ("False", "True"),
                "verify-full" => ("True", "False"),
                // `prefer` (par défaut) et `require` : chiffré, certificat non vérifié.
                _ => ("True", "True"),
            };
            parts.push(("Encrypt", encrypt.into()));
            parts.push(("TrustServerCertificate", trust.into()));
            parts.push(("Application Name", "Loginu".into()));
        }
        "postgres" => {
            parts.push(("Host", s.host.clone()));
            parts.push(("Port", s.port.unwrap_or(5432).to_string()));
            let database = if s.database.is_empty() {
                "postgres"
            } else {
                &s.database
            };
            parts.push(("Database", database.into()));
            parts.push(("Username", s.username.clone()));
            let mode = match s.ssl.as_str() {
                "disable" => "Disable",
                "require" => "Require",
                "verify-full" => "VerifyFull",
                _ => "Prefer",
            };
            parts.push(("SSL Mode", mode.into()));
            parts.push(("Application Name", "Loginu".into()));
        }
        "oracle" => {
            let source = format!("//{}:{}/{}", s.host, s.port.unwrap_or(1521), s.database);
            parts.push(("Data Source", source));
            parts.push(("User Id", s.username.clone()));
        }
        _ => return None,
    }
    Some(
        parts
            .into_iter()
            .map(|(key, value)| format!("{key}={}", quote(&value)))
            .collect::<Vec<_>>()
            .join(";"),
    )
}

/// Connexion à utiliser pour une requête : base, chaîne de connexion et mot de passe (du
/// trousseau, sauf s'il a été saisi dans l'interface).
pub struct Resolved {
    pub provider: &'static str,
    pub connection_string: String,
    pub password: Option<String>,
}

pub fn resolve(path: &Path, id: &str, typed_password: Option<&str>) -> Result<Resolved, Error> {
    let missing = || Error::new(ErrorCode::DatanukiConnectionNotFound).subject(id.to_owned());
    let text = std::fs::read_to_string(path).map_err(|_| missing())?;
    let saved = serde_json::from_str::<Vec<serde_json::Value>>(&text)
        .ok()
        .and_then(|items| {
            items
                .into_iter()
                .filter_map(|v| serde_json::from_value::<Saved>(v).ok())
                .find(|s| s.id == id)
        })
        .ok_or_else(missing)?;
    let provider = provider(&saved.provider).ok_or_else(missing)?;
    let connection_string = connection_string(&saved).ok_or_else(missing)?;
    let password = match typed_password.filter(|p| !p.is_empty()) {
        Some(typed) => Some(typed.to_owned()),
        None if saved.has_password && !saved.integrated => keyring_password(&saved.id)?,
        None => None,
    };
    Ok(Resolved {
        provider,
        connection_string,
        password,
    })
}

/// Mot de passe enregistré par Datanuki dans le trousseau du système.
fn keyring_password(id: &str) -> Result<Option<String>, Error> {
    let failed = |e: keyring::Error| Error::new(ErrorCode::KeyringFailed).detail(e);
    let entry = keyring::Entry::new(KEYRING_SERVICE, &format!("connection:{id}:password"))
        .map_err(failed)?;
    match entry.get_password() {
        Ok(password) => Ok(Some(password)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(failed(e)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved(json: &str) -> Saved {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn builds_ado_net_connection_strings() {
        let pg = saved(
            r#"{"id":"1","name":"Prod","provider":"postgres","host":"db.local","port":null,"database":"shop","username":"app","ssl":"require"}"#,
        );
        assert_eq!(
            connection_string(&pg).unwrap(),
            "Host=db.local;Port=5432;Database=shop;Username=app;SSL Mode=Require;Application Name=Loginu"
        );
        let mssql = saved(
            r#"{"id":"2","name":"Compta","provider":"sql-server","host":"srv\\SQL2019","port":1433,"database":"compta","integrated":true}"#,
        );
        assert_eq!(
            connection_string(&mssql).unwrap(),
            r"Server=srv\SQL2019;Database=compta;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;Application Name=Loginu"
        );
        let mssql_port = saved(
            r#"{"id":"3","name":"Az","provider":"sql-server","host":"az.database.windows.net","port":1444,"username":"a;b","ssl":"verify-full"}"#,
        );
        assert_eq!(
            connection_string(&mssql_port).unwrap(),
            r#"Server=az.database.windows.net,1444;User Id="a;b";Encrypt=True;TrustServerCertificate=False;Application Name=Loginu"#
        );
        let oracle = saved(
            r#"{"id":"4","name":"ERP","provider":"oracle","host":"ora","database":"FREEPDB1","username":"erp"}"#,
        );
        assert_eq!(
            connection_string(&oracle).unwrap(),
            "Data Source=//ora:1521/FREEPDB1;User Id=erp"
        );
        let mysql = saved(r#"{"id":"5","name":"Blog","provider":"mysql","host":"h"}"#);
        assert_eq!(connection_string(&mysql), None);
    }

    #[test]
    fn lists_readable_connections_and_skips_the_others() {
        let dir = tempfile::tempdir().unwrap();
        let path = connections_file(dir.path());
        assert!(!list(&path).found);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(
            &path,
            r#"[
              {"id":"a","name":"Prod","provider":"postgres","host":"db","database":"shop","username":"app","color":"red","folder":"Clients","hasPassword":true},
              {"id":"b","name":"Fichier","provider":"sqlite","file":"/tmp/x.db"},
              {"id":"c","name":"Futur","provider":"cassandra"},
              {"name":"Sans id","provider":"postgres"}
            ]"#,
        )
        .unwrap();
        let listed = list(&path);
        assert!(listed.found);
        let names: Vec<_> = listed.connections.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["Prod", "Fichier", "Futur"]);
        let prod = &listed.connections[0];
        assert_eq!(prod.provider, Some("postgres"));
        assert!(prod.has_password && !prod.connection_string.contains("Password"));
        assert_eq!(listed.connections[1].provider, None);

        // Mot de passe saisi : le trousseau n'est pas consulté.
        let resolved = resolve(&path, "a", Some("secret")).unwrap();
        assert_eq!(resolved.provider, "postgres");
        assert_eq!(resolved.password.as_deref(), Some("secret"));
        assert_eq!(
            resolve(&path, "zzz", None).err().map(|e| e.code),
            Some(ErrorCode::DatanukiConnectionNotFound)
        );
        assert!(resolve(&path, "b", None).is_err());
    }

    #[test]
    fn quotes_special_values() {
        assert_eq!(quote("plain"), "plain");
        assert_eq!(quote("a;b"), "\"a;b\"");
        assert_eq!(quote("say \"hi\""), "\"say \"\"hi\"\"\"");
        assert_eq!(quote(" pad"), "\" pad\"");
    }
}
