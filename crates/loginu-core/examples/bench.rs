//! Banc d'essai du moteur : ouvre des fichiers (ou les fichiers de dossiers) dans une vue
//! fusionnée et chronomètre chaque opération que l'interface demande, avec ses paramètres
//! (blocs de 200 lignes, 240 intervalles de chronologie, 100 évènements liés…).
//!
//! cargo run --release -p loginu-core --example bench -- profils.json fichier-ou-dossier…
//!
//! `profils.json` : les profils de format de l'interface (`BUILTIN_PROFILES`), dans l'ordre
//! de détection ; voir docs/PERFORMANCE.md pour le jeu de données et les résultats.

use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use loginu_core::{
    detect_format, ColumnFilter, ExportFormat, FilterOp, GroupSpec, ParserConfig, Profile, Query,
    Sort, SourceSpec, View, SOURCE_COLUMN, TEXT_COLUMN,
};

const CORRELATION: [&str; 5] = [
    "correlationId",
    "X-Correlation-Id",
    "traceId",
    "requestId",
    "X-Request-Id",
];

/// Durée d'une opération : la médiane de `runs` essais (le premier inclus).
fn time<T>(label: &str, runs: usize, mut f: impl FnMut() -> T) -> T {
    let mut times = Vec::with_capacity(runs);
    let mut out = None;
    for _ in 0..runs {
        let started = Instant::now();
        out = Some(f());
        times.push(started.elapsed());
    }
    times.sort();
    report(label, times[times.len() / 2]);
    out.expect("au moins un essai")
}

fn report(label: &str, d: Duration) {
    let ms = d.as_secs_f64() * 1000.0;
    let flag = if ms >= 100.0 {
        "  ◀ lent"
    } else if ms >= 16.0 {
        "  · > 1 image"
    } else {
        ""
    };
    println!("  {label:<52} {ms:>10.2} ms{flag}");
}

fn rss_mb() -> f64 {
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("VmRSS:"))
                .and_then(|l| l.split_whitespace().nth(1)?.parse::<f64>().ok())
        })
        .map_or(0.0, |kb| kb / 1024.0)
}

fn query(view: &mut View, label: &str, q: Query) {
    let started = Instant::now();
    view.set_query(q).expect("requête valide");
    report(label, started.elapsed());
    println!("    {} résultats", view.stats().matched);
}

fn filter(column: &str, op: FilterOp, value: &str, values: &[&str]) -> ColumnFilter {
    ColumnFilter {
        column: column.into(),
        op,
        value: value.into(),
        values: values.iter().map(|v| v.to_string()).collect(),
        case_sensitive: false,
        enabled: true,
    }
}

fn files(args: &[String]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for arg in args {
        let path = PathBuf::from(arg);
        if path.is_dir() {
            let mut entries: Vec<PathBuf> = std::fs::read_dir(&path)
                .expect("dossier lisible")
                .filter_map(|e| e.ok().map(|e| e.path()))
                .filter(|p| p.is_file())
                .collect();
            entries.sort();
            out.extend(entries);
        } else {
            out.push(path);
        }
    }
    out
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        return Err("usage : bench <profils.json> <fichier-ou-dossier>…".into());
    }
    let profiles: Vec<Profile> = serde_json::from_str(&std::fs::read_to_string(&args[0])?)?;
    let candidates: Vec<ParserConfig> = profiles.iter().map(|p| p.parser.clone()).collect();
    let paths = files(&args[1..]);

    println!("Détection et ouverture ({} fichiers)", paths.len());
    let started = Instant::now();
    let mut specs = Vec::new();
    for path in &paths {
        let index = detect_format(path, &candidates)?.unwrap_or(profiles.len() - 1);
        specs.push(SourceSpec {
            path: path.display().to_string(),
            profile: profiles[index].clone(),
            offset_minutes: 0,
        });
    }
    report("détection des formats", started.elapsed());
    let mut formats: Vec<&str> = specs.iter().map(|s| s.profile.id.as_str()).collect();
    formats.sort();
    formats.dedup();
    println!("    formats : {}", formats.join(", "));

    let started = Instant::now();
    let mut view = View::open(&specs)?;
    let load = started.elapsed();
    report("ouverture (lecture, découpage, fusion)", load);
    let size: u64 = view.sources().iter().map(|s| s.size).sum();
    let lines: u64 = view.sources().iter().map(|s| s.lines as u64).sum();
    let stats = view.stats();
    println!(
        "    {} évènements, {} lignes, {:.0} Mo → {:.0} Mo/s, mémoire {:.0} Mo",
        stats.total,
        lines,
        size as f64 / 1e6,
        size as f64 / 1e6 / load.as_secs_f64(),
        rss_mb()
    );
    let names: Vec<String> = view.columns().into_iter().map(|c| c.name).collect();
    println!("    colonnes ({}) : {}", names.len(), names.join(", "));
    let names: Vec<String> = CORRELATION.iter().map(|s| s.to_string()).collect();
    time("colonne de corrélation (set_correlation)", 1, || {
        view.set_correlation(&names)
    })?;

    let total = view.stats().matched;
    let mid = total / 2;
    println!("\nGrille");
    time("bloc de 200 lignes (début)", 9, || view.rows(0, 200));
    time("bloc de 200 lignes (milieu)", 9, || view.rows(mid, 200));
    time("bloc de 200 lignes (fin)", 9, || {
        view.rows(total - 200, 200)
    });
    // Ligne du milieu qui porte un identifiant de corrélation (panneaux Détail et Trace).
    let correlation = view.columns().iter().position(|c| c.name == "@correlation");
    let row = view
        .rows(mid, 2000)
        .into_iter()
        .find(|r| correlation.is_none_or(|c| !r.cells[c].is_empty()))
        .unwrap_or_else(|| view.rows(mid, 1).remove(0));
    let (source, index) = (usize::from(row.source), row.index as usize);
    time("position à une heure (chronologie)", 9, || {
        view.position_at(row.ts.unwrap_or(0))
    });

    println!("\nPanneaux (sélection au milieu)");
    time("détail de l'évènement (get_entry)", 9, || {
        view.entry_detail(source, index)
    });
    let related = time("même identifiant (related, 100)", 5, || {
        view.related(source, index, 100)
    });
    println!("    {} évènements liés", related.map_or(0, |r| r.total));
    let trace = time("trace (5000)", 5, || view.trace(source, index, 5000));
    println!(
        "    {} spans, {} logs",
        trace.as_ref().map_or(0, |t| t.spans.len()),
        trace.as_ref().map_or(0, |t| t.logs.len())
    );
    time("chronologie (240 intervalles)", 5, || view.histogram(240));
    time("statistiques : niveaux (12)", 5, || {
        view.distinct_values("level", 12, true)
    });
    time("statistiques : sources (12)", 5, || {
        view.distinct_values(SOURCE_COLUMN, 12, true)
    });
    time("statistiques : logger (8)", 5, || {
        view.distinct_values("logger", 8, true)
    });
    time(
        "statistiques : corrélation (8, valeurs uniques)",
        3,
        || view.distinct_values("@correlation", 8, true),
    );
    time(
        "statistiques : spanId (8, presque toutes uniques)",
        3,
        || view.distinct_values("spanId", 8, true),
    );
    time("statistiques : message (8)", 3, || {
        view.distinct_values("message", 8, true)
    });
    time(
        "liste du filtre : logger contenant « pay » (200)",
        5,
        || view.distinct_values_matching("logger", 200, false, Some("pay")),
    );
    let marks = time("signets : erreurs (300)", 5, || view.error_marks(300));
    println!("    {} erreurs", marks.total);
    time("signets : erreur suivante (F2)", 9, || {
        view.next_error(Some(mid), true)
    });
    time("profil (flame graph)", 3, || view.flame(None));

    println!("\nRecherche, filtres, tri");
    query(
        &mut view,
        "recherche « timeout »",
        Query {
            text: "timeout".into(),
            ..Default::default()
        },
    );
    query(
        &mut view,
        "recherche regex « paiements? \\d{3} »",
        Query {
            text: r"paiements? \d{3}".into(),
            regex: true,
            ..Default::default()
        },
    );
    query(
        &mut view,
        "filtre niveaux ERROR + WARN",
        Query {
            filters: vec![filter("level", FilterOp::In, "", &["ERROR", "WARN"])],
            ..Default::default()
        },
    );
    query(
        &mut view,
        "suivre un identifiant (texte complet contient)",
        Query {
            filters: vec![filter(TEXT_COLUMN, FilterOp::Contains, "req-0994e", &[])],
            ..Default::default()
        },
    );
    query(&mut view, "retour à la vue complète", Query::default());
    query(
        &mut view,
        "tri par heure, plus récents en haut",
        Query {
            sort: Some(Sort {
                column: String::new(),
                descending: true,
            }),
            ..Default::default()
        },
    );
    query(
        &mut view,
        "tri par colonne (logger)",
        Query {
            sort: Some(Sort {
                column: "logger".into(),
                descending: false,
            }),
            ..Default::default()
        },
    );
    query(
        &mut view,
        "tri par colonne (logger), sens inversé",
        Query {
            sort: Some(Sort {
                column: "logger".into(),
                descending: true,
            }),
            ..Default::default()
        },
    );
    time("bloc de 200 lignes (vue triée, milieu)", 9, || {
        view.rows(mid, 200)
    });
    time("signets : erreurs (vue triée)", 3, || {
        view.error_marks(300)
    });
    query(
        &mut view,
        "retour à l'ordre chronologique",
        Query::default(),
    );

    println!("\nRegroupement");
    time("grouper par logger", 3, || {
        view.set_grouping(Some(GroupSpec {
            column: "logger".into(),
            order: Default::default(),
        }))
    });
    let groups = time("liste des groupes", 5, || view.groups());
    time("200 lignes d'un groupe", 9, || {
        view.group_rows(0, 1000, 200)
    });
    time("localiser une ligne dans les groupes", 9, || {
        view.locate(groups.len())
    });
    view.set_grouping(None);

    println!("\nSuivi en temps réel");
    time("vérification sans changement (poll)", 5, || view.poll())?;
    let first = specs[0].path.clone();
    let sample: String = std::fs::read_to_string(&first)?
        .lines()
        .rev()
        .take(1000)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|l| format!("{l}\n"))
        .collect();
    OpenOptions::new()
        .append(true)
        .open(&first)?
        .write_all(sample.as_bytes())?;
    let change = time("1 000 lignes ajoutées à un fichier (poll)", 1, || {
        view.poll()
    })?;
    println!(
        "    {} évènements, recharger depuis {} (reset : {})",
        view.stats().total,
        change.first_changed,
        change.reset
    );
    // Remet le fichier dans son état (le jeu de données reste identique d'un essai à l'autre).
    let len = std::fs::metadata(&first)?.len() - sample.len() as u64;
    OpenOptions::new().write(true).open(&first)?.set_len(len)?;

    println!("\nExport");
    let out = std::env::temp_dir().join("loginu-bench-export.csv");
    let columns: Vec<String> = ["timestamp", "level", "logger", "message"]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let count = time("export CSV de toute la vue", 1, || {
        view.export(&out, ExportFormat::Csv, &columns, &columns, None)
    })?;
    println!("    {count} évènements");
    let _ = std::fs::remove_file(Path::new(&out));
    Ok(())
}
