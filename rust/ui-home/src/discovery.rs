//! Search index shared by the tool library and command palette.

#[derive(Default)]
pub struct ToolIndex {
    entries: Vec<Entry>,
}

struct Entry {
    id: String,
    category: String,
    name: Vec<u16>,
    alias: Vec<u16>,
    searchable: Vec<u16>,
}

pub struct LibraryResults {
    pub visible: Vec<u32>,
    /// Total in scope followed by each category in the host's navigation order.
    pub counts: Vec<u32>,
    pub grouped: bool,
}

// ECMAScript WhiteSpace and LineTerminator differ from Unicode White_Space.
fn js_space(unit: &u16) -> bool {
    matches!(*unit, 9..=13 | 32 | 0xa0 | 0x1680 | 0x2000..=0x200a |
        0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff)
}

fn lower(text: &str) -> Vec<u16> {
    text.to_lowercase().encode_utf16().collect()
}

fn contains(text: &[u16], term: &[u16]) -> bool {
    text.windows(term.len()).any(|part| part == term)
}

impl Entry {
    fn score(&self, term: &[u16]) -> Option<usize> {
        if self.alias.split(js_space).any(|word| word == term) {
            Some(32)
        } else if contains(&self.name, term) {
            Some(30)
        } else if contains(&self.alias, term) {
            Some(20)
        } else if contains(&self.searchable, term) {
            Some(5)
        } else if term.len() >= 2 {
            // The original iterates name by code point but indexes term by UTF-16 unit.
            let mut next = 0;
            for &unit in &self.name {
                if !(0xd800..=0xdfff).contains(&unit) && unit == term[next] {
                    next += 1;
                    if next == term.len() {
                        return Some(1);
                    }
                }
            }
            None
        } else {
            None
        }
    }
}

impl ToolIndex {
    pub fn add(
        &mut self,
        id: &str,
        name: &str,
        english: &str,
        category: &str,
        description: &str,
        aliases: &str,
    ) {
        let name = format!("{name} {english} {id}").to_lowercase();
        let alias = aliases.to_lowercase();
        self.entries.push(Entry {
            id: id.to_owned(),
            category: category.to_owned(),
            searchable: lower(&format!("{name} {category} {description} {alias}")),
            name: name.encode_utf16().collect(),
            alias: alias.encode_utf16().collect(),
        });
    }

    /// Lowercased UTF-16 input preserves partial surrogate searches from the host.
    pub fn rank(&self, query: &[u16], favorites: &[String], recent: &[String]) -> Vec<u32> {
        let terms: Vec<_> = query
            .split(js_space)
            .filter(|term| !term.is_empty())
            .collect();
        let mut matches = Vec::new();
        for (index, entry) in self.entries.iter().enumerate() {
            let Some(mut score) = terms
                .iter()
                .map(|term| entry.score(term))
                .sum::<Option<usize>>()
            else {
                continue;
            };
            if favorites.contains(&entry.id) {
                score += 5;
            }
            if let Some(position) = recent.iter().position(|id| id == &entry.id) {
                score += 4usize.saturating_sub(position);
            }
            matches.push((std::cmp::Reverse(score), index as u32));
        }
        matches.sort_unstable();
        matches.into_iter().map(|(_, index)| index).collect()
    }

    pub fn library(
        &self,
        query: &[u16],
        favorites: &[String],
        ranking_history: &[String],
        scope: Option<&[String]>,
        category: &str,
        categories: &[String],
    ) -> LibraryResults {
        let browse = scope.is_none() && query.iter().all(js_space);
        let grouped = browse && category == "全部";
        let mut counts = vec![0; categories.len() + 1];
        let in_scope = |entry: &Entry| scope.is_none_or(|ids| ids.contains(&entry.id));
        for entry in self.entries.iter().filter(|entry| in_scope(entry)) {
            counts[0] += 1;
            if let Some(i) = categories.iter().position(|name| name == &entry.category) {
                counts[i + 1] += 1;
            }
        }
        let mut visible = if browse {
            (0..self.entries.len() as u32).collect()
        } else {
            self.rank(query, favorites, ranking_history)
        };
        visible.retain(|&i| {
            let entry = &self.entries[i as usize];
            in_scope(entry) && (category == "全部" || category == entry.category)
        });
        if grouped {
            visible = categories
                .iter()
                .flat_map(|name| {
                    visible
                        .iter()
                        .copied()
                        .filter(move |&i| &self.entries[i as usize].category == name)
                })
                .collect();
        }
        LibraryResults {
            visible,
            counts,
            grouped,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn search_preserves_utf16_and_javascript_word_boundaries() {
        let mut index = ToolIndex::default();
        index.add("a", "A🦀B", "", "", "", "中文\u{feff}别名");
        index.add("b", "别名", "", "", "", "");
        let rank = |q: &[u16]| index.rank(q, &[], &[]);
        assert_eq!(rank(&lower("别名")), [0, 1]);
        assert_eq!(rank(&lower("AB")), [0]);
        assert_eq!(rank(&[0xd83e]), [0]);
        assert!(rank(&[0xd83e, b'b' as u16]).is_empty());
        assert_eq!(rank(&lower("别名\u{3000}中文")), [0]);
        assert!(rank(&lower("别名\u{85}中文")).is_empty());
        assert_eq!(index.rank(&[], &["b".into()], &["a".into()]), [1, 0]);
    }

    #[test]
    fn library_counts_the_whole_scope_and_ranks_by_the_saved_history() {
        let mut index = ToolIndex::default();
        for (id, category) in [("a", "text"), ("b", "data"), ("c", "text")] {
            index.add(id, "tool", "", category, "", "");
        }
        let categories = ["data".into(), "text".into()];
        let home = index.library(&lower(" "), &[], &["c".into()], None, "全部", &categories);
        assert!(home.grouped);
        assert_eq!(home.visible, [1, 0, 2]);
        assert_eq!(home.counts, [3, 1, 2]);
        let history = ["c".into(), "a".into()];
        let recent = ["a".into(), "b".into(), "c".into()];
        let results = index.library(
            &lower("tool"),
            &[],
            &history,
            Some(&recent),
            "text",
            &categories,
        );
        assert!(!results.grouped);
        assert_eq!(results.visible, [2, 0]);
        assert_eq!(results.counts, [3, 1, 2]);
        assert!(
            index
                .library(&[], &[], &[], Some(&[]), "全部", &categories)
                .visible
                .is_empty()
        );
    }
}
