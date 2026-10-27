//! Suivi de dossiers : recherche des fichiers dont le nom correspond à un motif.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Nombre maximal de fichiers suivis par dossier (les plus récents) : un dossier d'archives
/// de logs tournants peut en contenir des milliers.
pub const MAX_FILES_PER_FOLDER: usize = 200;
/// Profondeur maximale de l'exploration des sous-dossiers.
const MAX_DEPTH: usize = 8;

/// Motifs de noms de fichiers séparés par `;` ou `,` (`*.log;*.txt`), avec les jokers `*`
/// et `?`, sans distinction de casse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NamePattern {
    patterns: Vec<Vec<char>>,
}

impl NamePattern {
    pub fn new(spec: &str) -> Self {
        let mut patterns: Vec<Vec<char>> = spec
            .split([';', ','])
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(|p| p.to_lowercase().chars().collect())
            .collect();
        if patterns.is_empty() {
            patterns.push(vec!['*']);
        }
        Self { patterns }
    }

    pub fn matches(&self, name: &str) -> bool {
        let name: Vec<char> = name.to_lowercase().chars().collect();
        self.patterns.iter().any(|p| wildcard(p, &name))
    }
}

/// Correspondance avec `*` (toute suite) et `?` (un caractère), par retour arrière limité.
fn wildcard(pattern: &[char], text: &[char]) -> bool {
    let (mut p, mut t) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while t < text.len() {
        match pattern.get(p) {
            Some('*') => {
                star = Some((p, t));
                p += 1;
            }
            Some(&c) if c == '?' || c == text[t] => {
                p += 1;
                t += 1;
            }
            _ => match star {
                Some((sp, st)) => {
                    p = sp + 1;
                    t = st + 1;
                    star = Some((sp, st + 1));
                }
                None => return false,
            },
        }
    }
    pattern[p..].iter().all(|&c| c == '*')
}

/// Fichiers du dossier correspondant au motif : les `MAX_FILES_PER_FOLDER` plus récents,
/// triés par chemin. Les dossiers illisibles sont ignorés.
pub fn scan(root: &Path, pattern: &NamePattern, recursive: bool) -> Vec<PathBuf> {
    let mut found = walk(root, pattern, recursive);
    found.sort_by_key(|(modified, _)| std::cmp::Reverse(*modified));
    found.truncate(MAX_FILES_PER_FOLDER);
    let mut paths: Vec<PathBuf> = found.into_iter().map(|(_, p)| p).collect();
    paths.sort();
    paths
}

/// Tous les fichiers du dossier correspondant au motif, sans limite de nombre, triés par
/// chemin (pour vider le dossier). Les liens symboliques vers des dossiers ne sont pas suivis.
pub fn matching_files(root: &Path, pattern: &NamePattern, recursive: bool) -> Vec<PathBuf> {
    let mut paths: Vec<PathBuf> = walk(root, pattern, recursive)
        .into_iter()
        .map(|(_, p)| p)
        .collect();
    paths.sort();
    paths
}

/// Parcours du dossier (et de ses sous-dossiers jusqu'à `MAX_DEPTH`) : fichiers dont le nom
/// correspond au motif, avec leur date de modification.
fn walk(root: &Path, pattern: &NamePattern, recursive: bool) -> Vec<(SystemTime, PathBuf)> {
    let mut found: Vec<(SystemTime, PathBuf)> = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                if recursive && depth < MAX_DEPTH {
                    stack.push((path, depth + 1));
                }
            } else if pattern.matches(&entry.file_name().to_string_lossy()) {
                let modified = entry
                    .metadata()
                    .and_then(|m| m.modified())
                    .unwrap_or(SystemTime::UNIX_EPOCH);
                found.push((modified, path));
            }
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_wildcards_case_insensitively() {
        let p = NamePattern::new("*.log; app-??.txt ,");
        assert!(p.matches("server.log"));
        assert!(p.matches("SERVER.LOG"));
        assert!(p.matches("app-01.txt"));
        assert!(!p.matches("app-001.txt"));
        assert!(!p.matches("server.log.1"));
        assert!(NamePattern::new("*.log*").matches("server.log.1"));
        assert!(NamePattern::new("").matches("anything"));
        assert!(NamePattern::new("a*b*c").matches("aXXbYYc"));
        assert!(!NamePattern::new("a*b*c").matches("aXXbYY"));
    }

    #[test]
    fn scans_folder_optionally_recursively() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("archive");
        fs::create_dir(&sub).unwrap();
        for (path, text) in [
            (dir.path().join("b.log"), "b"),
            (dir.path().join("a.log"), "a"),
            (dir.path().join("notes.md"), "x"),
            (sub.join("old.log"), "o"),
        ] {
            fs::write(path, text).unwrap();
        }
        let pattern = NamePattern::new("*.log");
        let names = |paths: Vec<PathBuf>| -> Vec<String> {
            paths
                .iter()
                .map(|p| p.strip_prefix(dir.path()).unwrap().display().to_string())
                .collect()
        };
        assert_eq!(names(scan(dir.path(), &pattern, false)), ["a.log", "b.log"]);
        let recursive = names(scan(dir.path(), &pattern, true));
        assert_eq!(recursive.len(), 3);
        assert!(recursive.iter().any(|p| p.ends_with("old.log")));
    }

    #[test]
    fn matching_files_are_not_limited() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..=MAX_FILES_PER_FOLDER {
            fs::write(dir.path().join(format!("{i:03}.log")), "x").unwrap();
        }
        let pattern = NamePattern::new("*.log");
        assert_eq!(
            scan(dir.path(), &pattern, false).len(),
            MAX_FILES_PER_FOLDER
        );
        let all = matching_files(dir.path(), &pattern, false);
        assert_eq!(all.len(), MAX_FILES_PER_FOLDER + 1);
        assert!(all.windows(2).all(|w| w[0] < w[1]));
    }
}
