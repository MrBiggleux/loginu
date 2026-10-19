//! Regroupement des évènements de la vue filtrée selon la valeur d'une colonne.
//!
//! Chaque groupe garde la liste triée des positions (dans la vue filtrée) de ses
//! évènements. La liste est mise à jour par la fin quand des lignes arrivent, et
//! entièrement recalculée quand la requête change.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::HashMap;

use serde::{Deserialize, Serialize};

/// Au-delà, les valeurs les moins représentées sont réunies dans un groupe « autres ».
pub const MAX_GROUPS: usize = 1_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum GroupOrder {
    /// Les groupes les plus fournis d'abord.
    #[default]
    Count,
    /// Ordre des valeurs (numérique si les deux valeurs sont des nombres).
    Value,
    /// Ordre d'apparition dans la vue (chronologique pour une vue triée par heure).
    First,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupSpec {
    pub column: String,
    #[serde(default)]
    pub order: GroupOrder,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupInfo {
    pub value: String,
    pub count: usize,
    /// Nombre de valeurs réunies : 1, ou plus pour le groupe « autres ».
    pub values: usize,
    /// Position (dans la vue filtrée) du premier évènement du groupe.
    pub first: usize,
}

/// Position d'un évènement dans les groupes : groupe affiché et rang dans ce groupe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct GroupPosition {
    pub group: usize,
    pub index: usize,
}

#[derive(Debug)]
enum Shown {
    One(usize),
    Others { members: Vec<u32>, values: usize },
}

#[derive(Debug)]
pub(crate) struct Groups {
    pub spec: GroupSpec,
    values: Vec<String>,
    members: Vec<Vec<u32>>,
    index: HashMap<String, usize>,
    shown: Vec<Shown>,
}

impl Groups {
    pub fn new(spec: GroupSpec) -> Self {
        Self {
            spec,
            values: Vec::new(),
            members: Vec::new(),
            index: HashMap::new(),
            shown: Vec::new(),
        }
    }

    pub fn clear(&mut self) {
        self.values.clear();
        self.members.clear();
        self.index.clear();
        self.shown.clear();
    }

    /// Retire les positions ≥ `from` (elles seront réinsérées par `push`).
    pub fn truncate(&mut self, from: u32) {
        for members in &mut self.members {
            let cut = members.partition_point(|&p| p < from);
            members.truncate(cut);
        }
    }

    /// Ajoute une position, à appeler dans l'ordre croissant.
    pub fn push(&mut self, value: Cow<'_, str>, position: u32) {
        match self.index.get(value.as_ref()) {
            Some(&g) => self.members[g].push(position),
            None => {
                self.index
                    .insert(value.clone().into_owned(), self.values.len());
                self.values.push(value.into_owned());
                self.members.push(vec![position]);
            }
        }
    }

    /// Ajoute des groupes calculés en parallèle (positions croissantes, après les actuelles).
    pub fn extend(&mut self, groups: Vec<(Cow<'_, str>, Vec<u32>)>) {
        for (value, positions) in groups {
            match self.index.get(value.as_ref()) {
                Some(&g) => self.members[g].extend(positions),
                None => {
                    self.index
                        .insert(value.clone().into_owned(), self.values.len());
                    self.values.push(value.into_owned());
                    self.members.push(positions);
                }
            }
        }
    }

    /// Retire les groupes vides et calcule l'ordre d'affichage.
    pub fn finish(&mut self) {
        if self.members.iter().any(Vec::is_empty) {
            let mut kept_values = Vec::new();
            let mut kept_members = Vec::new();
            for (value, members) in self.values.drain(..).zip(self.members.drain(..)) {
                if !members.is_empty() {
                    kept_values.push(value);
                    kept_members.push(members);
                }
            }
            self.values = kept_values;
            self.members = kept_members;
            self.index = self
                .values
                .iter()
                .enumerate()
                .map(|(i, v)| (v.clone(), i))
                .collect();
        }

        let mut order: Vec<usize> = (0..self.values.len()).collect();
        let by_count = |a: &usize, b: &usize| {
            self.members[*b]
                .len()
                .cmp(&self.members[*a].len())
                .then_with(|| self.values[*a].cmp(&self.values[*b]))
        };
        match self.spec.order {
            GroupOrder::Count => order.sort_by(by_count),
            GroupOrder::Value => {
                order.sort_by(|a, b| compare_values(&self.values[*a], &self.values[*b]))
            }
            GroupOrder::First => order.sort_by_key(|&g| self.members[g][0]),
        }

        self.shown.clear();
        if order.len() <= MAX_GROUPS {
            self.shown.extend(order.into_iter().map(Shown::One));
            return;
        }
        // Trop de valeurs : on garde les plus fréquentes, dans l'ordre demandé.
        let mut by_size = order.clone();
        by_size.sort_by(by_count);
        let kept: std::collections::HashSet<usize> =
            by_size[..MAX_GROUPS - 1].iter().copied().collect();
        let mut others = Vec::new();
        let mut values = 0;
        for g in order {
            if kept.contains(&g) {
                self.shown.push(Shown::One(g));
            } else {
                others.extend_from_slice(&self.members[g]);
                values += 1;
            }
        }
        others.sort_unstable();
        self.shown.push(Shown::Others {
            members: others,
            values,
        });
    }

    pub fn members(&self, group: usize) -> Option<&[u32]> {
        match self.shown.get(group)? {
            Shown::One(g) => Some(&self.members[*g]),
            Shown::Others { members, .. } => Some(members),
        }
    }

    pub fn infos(&self) -> Vec<GroupInfo> {
        self.shown
            .iter()
            .map(|shown| match shown {
                Shown::One(g) => GroupInfo {
                    value: self.values[*g].clone(),
                    count: self.members[*g].len(),
                    values: 1,
                    first: self.members[*g][0] as usize,
                },
                Shown::Others { members, values } => GroupInfo {
                    value: String::new(),
                    count: members.len(),
                    values: *values,
                    first: members.first().copied().unwrap_or_default() as usize,
                },
            })
            .collect()
    }

    pub fn locate(&self, position: u32) -> Option<GroupPosition> {
        (0..self.shown.len()).find_map(|group| {
            let index = self.members(group)?.binary_search(&position).ok()?;
            Some(GroupPosition { group, index })
        })
    }
}

/// Valeurs numériques comparées comme des nombres, les autres sans tenir compte de la casse.
fn compare_values(a: &str, b: &str) -> Ordering {
    match (a.trim().parse::<f64>(), b.trim().parse::<f64>()) {
        (Ok(x), Ok(y)) => x.partial_cmp(&y).unwrap_or(Ordering::Equal),
        _ => a
            .to_lowercase()
            .cmp(&b.to_lowercase())
            .then_with(|| a.cmp(b)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn groups(order: GroupOrder, rows: &[&str]) -> Groups {
        let mut groups = Groups::new(GroupSpec {
            column: "level".into(),
            order,
        });
        for (i, value) in rows.iter().enumerate() {
            groups.push(Cow::Borrowed(value), i as u32);
        }
        groups.finish();
        groups
    }

    fn names(groups: &Groups) -> Vec<String> {
        groups.infos().into_iter().map(|g| g.value).collect()
    }

    #[test]
    fn orders_groups() {
        let rows = ["WARN", "INFO", "ERROR", "INFO", "10", "9"];
        assert_eq!(
            names(&groups(GroupOrder::Count, &rows)),
            ["INFO", "10", "9", "ERROR", "WARN"]
        );
        assert_eq!(
            names(&groups(GroupOrder::Value, &rows)),
            ["9", "10", "ERROR", "INFO", "WARN"]
        );
        assert_eq!(
            names(&groups(GroupOrder::First, &rows)),
            ["WARN", "INFO", "ERROR", "10", "9"]
        );
    }

    #[test]
    fn truncates_and_locates() {
        let mut g = groups(GroupOrder::First, &["a", "b", "a", "c"]);
        assert_eq!(g.locate(2), Some(GroupPosition { group: 0, index: 1 }));
        g.truncate(2);
        g.push(Cow::Borrowed("b"), 2);
        g.finish();
        assert_eq!(names(&g), ["a", "b"]);
        assert_eq!(g.members(1), Some(&[1, 2][..]));
        assert_eq!(g.locate(3), None);
    }

    #[test]
    fn folds_rare_values_into_others() {
        let rows: Vec<String> = (0..MAX_GROUPS + 5).map(|i| format!("v{i}")).collect();
        let mut g = Groups::new(GroupSpec {
            column: "x".into(),
            order: GroupOrder::First,
        });
        for (i, value) in rows.iter().enumerate() {
            g.push(Cow::Borrowed(value), i as u32);
        }
        g.push(Cow::Borrowed("v7"), rows.len() as u32);
        g.finish();
        let infos = g.infos();
        assert_eq!(infos.len(), MAX_GROUPS);
        let others = infos.last().unwrap();
        assert_eq!(others.values, 6);
        assert_eq!(infos.iter().map(|i| i.count).sum::<usize>(), rows.len() + 1);
        // Le groupe le plus fourni est conservé, à sa place chronologique.
        assert_eq!(infos[7].value, "v7");
    }
}
