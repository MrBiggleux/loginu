//! Ouvre des fichiers dans une vue fusionnée et affiche un résumé et les temps de traitement.
//! Le format de chaque fichier est détecté parmi quelques profils intégrés.
//!
//! cargo run --release -p loginu-core --example inspect -- fichier1.log fichier2.xml …

use std::path::Path;
use std::time::Instant;

use loginu_core::{
    detect_format, CustomColumn, FormatKind, ParserConfig, Profile, Query, SourceSpec, View,
    RAW_SOURCE,
};

fn custom(name: &str, pattern: &str) -> CustomColumn {
    CustomColumn {
        name: name.into(),
        source: RAW_SOURCE.into(),
        pattern: pattern.into(),
    }
}

fn profiles() -> Vec<(&'static str, ParserConfig)> {
    vec![
        (
            "log4j XML",
            ParserConfig {
                format: FormatKind::Log4jXml,
                ..Default::default()
            },
        ),
        (
            "W3C",
            ParserConfig {
                format: FormatKind::W3c,
                ..Default::default()
            },
        ),
        (
            "Exception Management",
            ParserConfig {
                pattern: r"^-{3,} Exception Log Entry -{3,}\s*$".into(),
                multiline: true,
                default_level: "ERROR".into(),
                custom_columns: vec![
                    custom("timestamp", r"ExceptionManager\.TimeStamp: (?<value>[^\n]*)"),
                    custom("message", r"Entry -+[^\n]*\n(?<value>[^\n]*)"),
                    custom("machine", r"ExceptionManager\.MachineName: (?<value>[^\n]*)"),
                ],
                ..Default::default()
            },
        ),
        (
            "générique",
            ParserConfig {
                pattern: r"^(?<timestamp>\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\s+\[?(?<level>TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL|CRITICAL)\]?\s+(?:\[(?<thread>[^\]]+)\]\s+)?(?:(?<logger>[\w.$:-]+)\s+-\s+)?(?<message>.*)$".into(),
                multiline: true,
                ..Default::default()
            },
        ),
        (
            "JSON",
            ParserConfig {
                format: FormatKind::Json,
                ..Default::default()
            },
        ),
        (
            "profil CPU",
            ParserConfig {
                format: FormatKind::CpuProfile,
                ..Default::default()
            },
        ),
        ("texte brut", ParserConfig::default()),
    ]
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let paths: Vec<String> = std::env::args().skip(1).collect();
    if paths.is_empty() {
        return Err("usage: inspect <file>…".into());
    }
    let profiles = profiles();
    let candidates: Vec<ParserConfig> = profiles.iter().map(|(_, c)| c.clone()).collect();

    let mut specs = Vec::new();
    for path in &paths {
        let index = detect_format(Path::new(path), &candidates)?.unwrap_or(profiles.len() - 1);
        println!("{path}\n  → format : {}", profiles[index].0);
        specs.push(SourceSpec {
            path: path.clone(),
            profile: Profile {
                id: profiles[index].0.into(),
                name: profiles[index].0.into(),
                parser: candidates[index].clone(),
            },
            offset_minutes: 0,
        });
    }

    let started = Instant::now();
    let mut view = View::open(&specs)?;
    println!("\nChargement : {:?}", started.elapsed());
    for source in view.sources() {
        println!(
            "  {} : {} évènements, {} lignes, {} octets",
            source.name, source.total, source.lines, source.size
        );
    }
    let stats = view.stats();
    println!("Total : {} évènements", stats.total);

    let names: Vec<String> = view.columns().into_iter().map(|c| c.name).collect();
    println!("Colonnes ({}) : {}", names.len(), names.join(", "));

    let started = Instant::now();
    view.set_query(Query {
        text: "exception".into(),
        ..Default::default()
    })?;
    println!(
        "\nRecherche « exception » : {} résultats en {:?}",
        view.stats().matched,
        started.elapsed()
    );
    view.set_query(Query::default())?;

    let started = Instant::now();
    let levels = view.distinct_values("level", 10, false);
    println!("Niveaux ({:?}) :", started.elapsed());
    for v in levels {
        println!("  {:>8}  {}", v.count, v.value);
    }

    let started = Instant::now();
    let histogram = view.histogram(100);
    println!(
        "Histogramme : {} intervalles de {} s, {} erreurs ({:?})",
        histogram.buckets.len(),
        histogram.step / 1000,
        histogram.totals.errors,
        started.elapsed()
    );

    let shown: Vec<usize> = ["@source", "timestamp", "level", "message"]
        .iter()
        .filter_map(|n| names.iter().position(|c| c == n))
        .collect();
    println!("\nPremières lignes :");
    for row in view.rows(0, 8) {
        let cells: Vec<String> = shown
            .iter()
            .map(|&i| row.cells[i].chars().take(70).collect())
            .collect();
        println!("  {}", cells.join(" | "));
    }

    // Profil (spans ou piles échantillonnées) : les appels les plus coûteux.
    let started = Instant::now();
    let profile = view.flame(None);
    if profile.items > 0 {
        println!(
            "\nProfil ({:?}, {} éléments, {:?}) :",
            profile.mode,
            profile.items,
            started.elapsed()
        );
        print_node(&profile.root, profile.root.total, 0);
    }
    Ok(())
}

fn print_node(node: &loginu_core::FlameNode, total: f64, depth: usize) {
    for child in node.children.iter().take(4) {
        println!(
            "  {:indent$}{:>5.1} %  {}",
            "",
            child.total / total * 100.0,
            child.name.chars().take(70).collect::<String>(),
            indent = depth * 2
        );
        if depth < 6 {
            print_node(child, total, depth + 1);
        }
    }
}
