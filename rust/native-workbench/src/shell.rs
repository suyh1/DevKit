//! Navigation state is independent of editor drafts. One task per native tool;
//! dismissing its tab leaves input, parameters, result and undo state intact.
use super::{
    Status, Workbench,
    catalog::{self, TOOLS},
};
use std::fmt::Write;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Library {
    All,
    Open,
    Codecs,
    Numbers,
}

impl Library {
    fn category(tool: &str) -> Self {
        if tool == "radix" {
            Self::Numbers
        } else {
            Self::Codecs
        }
    }

    fn key(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Open => "tasks",
            Self::Codecs => "encode",
            Self::Numbers => "utility",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::All => "全部工具",
            Self::Open => "已打开的任务",
            Self::Codecs => "编码与解析",
            Self::Numbers => "时间与数值",
        }
    }

    fn contains(self, nav: &Navigation, index: usize) -> bool {
        match self {
            Self::All => true,
            Self::Open => nav.tasks.contains(&index),
            category => Self::category(TOOLS[index].id) == category,
        }
    }
}

pub(super) struct Navigation {
    narrow: bool,
    rail: bool,
    drawer: bool,
    library: Option<Library>,
    tasks: Vec<usize>,
    drawer_trigger: &'static str,
}

impl Default for Navigation {
    fn default() -> Self {
        Self {
            narrow: false,
            rail: false,
            drawer: false,
            library: None,
            tasks: vec![0],
            drawer_trigger: "sidebar-toggle",
        }
    }
}

impl Navigation {
    fn expanded(&self) -> bool {
        if self.narrow { self.drawer } else { !self.rail }
    }

    fn show(&mut self, library: Option<Library>) {
        if self.narrow {
            self.drawer = true;
        } else {
            self.rail = false;
        }
        self.library = library;
    }

    // None => not a navigation action. Some(false) => recognized but no-op.
    pub(super) fn apply(&mut self, action: &str, active: &mut usize) -> Option<bool> {
        match action {
            "sidebar-toggle" => {
                self.drawer_trigger = "sidebar-toggle";
                if self.narrow {
                    self.drawer = !self.drawer;
                } else {
                    self.rail = !self.rail;
                }
                self.library = None;
            }
            "sidebar-close" => {
                if !self.drawer {
                    return Some(false);
                }
                self.drawer = false;
                self.library = None;
            }
            "open-tools" => {
                self.drawer_trigger = "open-tools";
                self.show(Some(Library::All));
            }
            "open-categories" => {
                self.drawer_trigger = "open-categories";
                self.show(None);
            }
            "nav-all" => self.show(Some(Library::All)),
            "nav-tasks" => self.show(Some(Library::Open)),
            "category-encode" | "category-utility" => {
                let group = if action == "category-encode" {
                    Library::Codecs
                } else {
                    Library::Numbers
                };
                self.show((self.library != Some(group)).then_some(group));
            }
            _ => {
                let (verb, name) = action.split_once('-')?;
                if !matches!(verb, "tool" | "tab" | "dismiss") {
                    return None;
                }
                let Some(index) = TOOLS.iter().position(|t| t.id == name) else {
                    return Some(false);
                };
                if verb == "dismiss" {
                    let Some(pos) = self.tasks.iter().position(|&i| i == index) else {
                        return Some(false);
                    };
                    if self.tasks.len() == 1 {
                        return Some(false);
                    }
                    self.tasks.remove(pos);
                    if *active == index {
                        *active = self.tasks[pos.min(self.tasks.len() - 1)];
                    }
                } else {
                    if !self.tasks.contains(&index) {
                        if verb == "tab" {
                            return Some(false);
                        }
                        self.tasks.push(index);
                    }
                    *active = index;
                }
                self.drawer = false;
                self.library = None;
            }
        }
        Some(true)
    }
}

impl Workbench {
    /// The host supplies the *logical* viewport width's breakpoint. A resize
    /// never opens a drawer and never changes the saved desktop rail setting.
    pub fn set_narrow(&mut self, narrow: bool) -> bool {
        if self.nav.narrow == narrow {
            return false;
        }
        self.nav.narrow = narrow;
        self.nav.drawer = false;
        self.nav.library = None;
        true
    }

    pub fn drawer_open(&self) -> bool {
        self.nav.drawer
    }

    /// Preferred focus after native DOM replacement; return IDs without '#'.
    pub fn shell_focus(&self, action: &str) -> Option<String> {
        let id = match action {
            "sidebar-close" => self.nav.drawer_trigger,
            "sidebar-toggle" if self.drawer_open() => "sidebar-close",
            "open-categories" => "category-encode",
            "open-tools" | "nav-all" | "nav-tasks" | "category-encode" | "category-utility" => {
                let group = self.nav.library?;
                let index = (0..TOOLS.len()).find(|&i| group.contains(&self.nav, i))?;
                return Some(format!("tool-{}", TOOLS[index].id));
            }
            other
                if ["tab-", "tool-", "dismiss-"]
                    .iter()
                    .any(|p| other.starts_with(p)) =>
            {
                return Some(format!("tab-{}", TOOLS[self.active].id));
            }
            _ => return None,
        };
        Some(id.to_owned())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workbench::content;
    use blitz_dom::DocumentConfig;
    use blitz_html::HtmlDocument;
    use blitz_traits::shell::{ColorScheme, Viewport};

    #[test]
    fn rendered_navigation_and_drawer_backdrop_hit_their_visible_controls() {
        for (width, theme) in [(1080, ColorScheme::Light), (390, ColorScheme::Dark)] {
            let mut state = Workbench::default();
            state.set_narrow(width <= 760);
            state.apply("open-tools", "42");
            let mut doc = HtmlDocument::from_html(
                &crate::workbench::page(&state),
                DocumentConfig {
                    viewport: Some(Viewport::new(width, 720, 1., theme)),
                    ..Default::default()
                },
            );
            doc.resolve(0.);
            for tool in &TOOLS {
                let id = doc.get_element_by_id(&format!("tool-{}", tool.id)).unwrap();
                crate::scroll::reveal(&mut doc, id);
                let r = doc.get_client_bounding_rect(id).unwrap();
                assert!(r.width > 40. && r.height > 30.);
                let hit = doc
                    .element_from_point((r.x + r.width / 2.) as f32, (r.y + r.height / 2.) as f32)
                    .unwrap();
                assert!(
                    doc.node_element_ancestors(hit).contains(&id),
                    "{} was covered at width {width}",
                    tool.id
                );
            }
            if state.drawer_open() {
                let hit = doc.element_from_point(width as f32 - 8., 100.).unwrap();
                assert_eq!(Some(hit), doc.query_selector(".sidebar-backdrop").unwrap());
            }
        }
    }

    #[test]
    fn categories_and_all_tools_have_only_catalog_entries_and_unique_task_ids() {
        let mut state = Workbench::default();
        let first = content(&state);
        assert_eq!(first.matches(r#"role="tab""#).count(), 1);
        assert!(first.contains(r#"id="tab-radix""#));
        assert!(first.contains("1 / 4 个任务"));
        for (action, included) in [
            ("category-encode", vec!["base64", "url", "unicode"]),
            ("category-utility", vec!["radix"]),
        ] {
            state.apply(action, "42");
            let html = content(&state);
            for tool in TOOLS {
                assert_eq!(
                    html.contains(&format!(r#"id="tool-{}""#, tool.id)),
                    included.contains(&tool.id)
                );
            }
        }
        for tool in TOOLS {
            let input = state.saved_input().to_owned();
            state.apply("open-tools", &input);
            assert!(content(&state).contains(&format!(r#"id="tool-{}""#, tool.id)));
            state.apply(&format!("tool-{}", tool.id), &input);
            assert!(content(&state).contains(&format!(r#"aria-labelledby="tab-{}""#, tool.id)));
        }
        let html = content(&state);
        assert_eq!(html.matches(r#"role="tab""#).count(), 4);
        assert!(html.contains("4 / 4 个任务"));
        state.apply("dismiss-unicode", "\\u4F60");
        assert_eq!(state.nav.tasks.len(), 3);
        state.apply("tool-unicode", "other draft");
        assert_eq!(state.saved_input(), "\\u4F60");
        state.apply("tab-radix", "\\u4F60");
        assert_eq!(state.saved_input(), "42");
    }

    #[test]
    fn desktop_rail_is_independent_of_drawer_and_its_return_focus() {
        let mut state = Workbench::default();
        state.apply("sidebar-toggle", "255");
        assert!(content(&state).contains("sidebar-collapsed"));
        assert!(state.set_narrow(true));
        assert!(!state.drawer_open());
        assert!(content(&state).contains("drawer-closed"));
        for (action, focus) in [
            ("sidebar-toggle", "sidebar-close"),
            ("open-tools", "tool-radix"),
            ("open-categories", "category-encode"),
        ] {
            state.apply(action, "255");
            assert!(state.drawer_open());
            assert_eq!(state.shell_focus(action).as_deref(), Some(focus));
            assert!(content(&state).contains("<main inert>"));
            state.apply("sidebar-close", "255");
            assert_eq!(state.shell_focus("sidebar-close").as_deref(), Some(action));
        }
        state.apply("open-tools", "255");
        state.apply("tool-url", "255");
        assert!(!state.drawer_open());
        assert_eq!(state.shell_focus("tool-url").as_deref(), Some("tab-url"));
        state.set_narrow(false);
        assert!(state.nav.rail);
        assert!(content(&state).contains("sidebar-collapsed"));
        assert_eq!(state.drafts[0].input, "255");
    }
}

// Installed lucide-react icons from the original App/CategoryNavigation,
// v0.468.0; see rust/ui-home/LICENSE-lucide. No runtime asset requests.
fn icon(id: &str, size: u8) -> String {
    let path = match id {
        "brand" => r#"<path d="m18 16 4-4-4-4"/><path d="m6 8-4 4 4 4"/><path d="m14.5 4-5 16"/>"#,
        "grid" => {
            r#"<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>"#
        }
        "shield" => {
            r#"<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>"#
        }
        "rail" => {
            r#"<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18m7-6-3-3 3-3"/>"#
        }
        "expand" => {
            r#"<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18m5-12 3 3-3 3"/>"#
        }
        "clock" => r#"<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16.5 12"/>"#,
        "list" => r#"<path d="M3 6h18M7 12h10m-7 6h4"/>"#,
        "right" => r#"<path d="m9 18 6-6-6-6"/>"#,
        "down" => r#"<path d="m6 9 6 6 6-6"/>"#,
        "close" => r#"<path d="M18 6 6 18m0-12 12 12"/>"#,
        _ => return catalog::icon(id, size),
    };
    format!(
        r#"<svg width="{size}" height="{size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">{path}</svg>"#
    )
}

fn navigation(state: &Workbench) -> String {
    let nav = &state.nav;
    // The native tab walker does not filter descendants of display:none or
    // inert elements; don't generate buttons for an invisible drawer.
    if nav.narrow && !nav.drawer {
        return String::new();
    }
    let category = Library::category(TOOLS[state.active].id);
    let mut html = String::from(
        r#"<nav class="category-navigation" aria-label="工具导航"><div class="sidebar-workspace">"#,
    );
    for (group, glyph, count) in [
        (Library::All, "grid", TOOLS.len()),
        (Library::Open, "clock", nav.tasks.len()),
    ] {
        let (key, name) = (group.key(), group.label());
        let current = nav.library == Some(group);
        let active = if current { " active" } else { "" };
        let _ = write!(
            html,
            r#"<button class="nav-item{active}" id="nav-{key}" data-action="nav-{key}" aria-expanded="{current}" aria-label="{name}" title="{name}">{}<span>{name}</span><small>{count}</small></button>"#,
            icon(glyph, 17)
        );
    }
    let groups = [(Library::Codecs, "base64"), (Library::Numbers, "clock")];
    let _ = write!(
        html,
        r#"</div><div class="nav-caption"><span>按任务分类</span><small>{} 个分组</small></div><div class="category-list">"#,
        groups.len()
    );
    for (group, glyph) in groups {
        let (key, name) = (group.key(), group.label());
        let current = if group == category {
            " current-category"
        } else {
            ""
        };
        let open = nav.library == Some(group);
        let count = (0..TOOLS.len()).filter(|&i| group.contains(nav, i)).count();
        let _ = write!(
            html,
            r#"<button class="category-trigger category-{key}{current}{}" id="category-{key}" data-action="category-{key}" aria-expanded="{open}" aria-label="{name}" title="{name}"><span class="category-trigger-icon">{}</span><span class="category-trigger-name">{name}</span><small>{count}</small><span class="category-trigger-arrow">{}</span></button>"#,
            if open { " is-open" } else { "" },
            icon(glyph, 17),
            icon(if open { "down" } else { "right" }, 14)
        );
    }
    html.push_str("</div>");
    if let Some(group) = nav.library {
        let _ = write!(
            html,
            r#"<section class="native-library" aria-label="{}"><div class="category-panel-heading"><h2>{}</h2></div><div class="category-tool-list">"#,
            group.label(),
            group.label()
        );
        for (index, tool) in TOOLS
            .iter()
            .enumerate()
            .filter(|(i, _)| group.contains(nav, *i))
        {
            let active = index == state.active;
            let _ = write!(
                html,
                r#"<div class="category-tool-row"><button id="tool-{id}" data-action="tool-{id}" class="category-tool{selected}"{current}><span class="tool-icon category-{key}">{glyph}</span><span class="category-tool-copy"><strong>{name}</strong><small>{hint}</small></span></button></div>"#,
                id = tool.id,
                selected = if active { " active" } else { "" },
                current = if active {
                    r#" aria-current="page""#
                } else {
                    ""
                },
                key = Library::category(tool.id).key(),
                glyph = catalog::icon(tool.id, 16),
                name = tool.name,
                hint = tool.hint
            );
        }
        html.push_str("</div></section>");
    }
    html.push_str("</nav>");
    html
}

fn tabs(state: &Workbench) -> String {
    let mut html = String::new();
    for &index in &state.nav.tasks {
        let tool = &TOOLS[index];
        let selected = index == state.active;
        let dot = match state.drafts[index].status {
            Status::Success => "success",
            Status::Error(_) => "error",
            Status::Stale => "stale",
            _ => "idle",
        };
        let _ = write!(
            html,
            r#"<div class="task-tab{}"{active_id} data-status="{dot}"><button role="tab" id="tab-{id}" data-action="tab-{id}" aria-controls="tool-pane" aria-selected="{selected}">{icon}<span>{name}</span><i aria-hidden="true"></i></button>"#,
            if selected { " selected" } else { "" },
            id = tool.id,
            name = tool.name,
            icon = catalog::icon(tool.id, 14),
            active_id = if selected {
                r#" id="active-task-tab""#
            } else {
                ""
            }
        );
        if state.nav.tasks.len() > 1 {
            let _ = write!(
                html,
                r#"<button id="dismiss-{id}" data-action="dismiss-{id}" class="tab-close" aria-label="收起{name}任务" title="收起任务，保留草稿">{close}</button>"#,
                id = tool.id,
                name = tool.name,
                close = icon("close", 12)
            );
        }
        html.push_str("</div>");
    }
    html
}

pub(super) fn render(state: &Workbench, pane: &str) -> String {
    let nav = &state.nav;
    let expanded = nav.expanded();
    let close_drawer = if nav.drawer {
        format!(
            r#"<button id="sidebar-close" data-action="sidebar-close" class="icon-button" aria-label="关闭工具导航" title="关闭工具导航">{}</button>"#,
            icon("close", 18)
        )
    } else {
        String::new()
    };
    format!(
        include_str!("shell.html"),
        classes = if nav.drawer {
            "drawer-open"
        } else if nav.rail && !nav.narrow {
            "sidebar-collapsed drawer-closed"
        } else {
            "drawer-closed"
        },
        backdrop = if nav.drawer {
            r#"<button type="button" class="sidebar-backdrop" tabindex="-1" aria-label="关闭工具导航" data-action="sidebar-close"></button>"#
        } else {
            ""
        },
        sidebar_attrs = if nav.drawer {
            r#" role="dialog" aria-modal="true""#
        } else if nav.narrow {
            " inert"
        } else {
            ""
        },
        main_attrs = if nav.drawer { " inert" } else { "" },
        toggle_label = if expanded {
            "收起导航"
        } else {
            "展开导航"
        },
        toggle_icon = icon(if expanded { "rail" } else { "expand" }, 18),
        expanded = expanded,
        brand_icon = icon("brand", 22),
        version = env!("CARGO_PKG_VERSION"),
        category = Library::category(TOOLS[state.active].id).label(),
        navigation = navigation(state),
        grid = icon("grid", 16),
        close_drawer = close_drawer,
        tools_icon = icon("list", 15),
        shield = icon("shield", 15),
        shield_small = icon("shield", 13),
        shortcut = if cfg!(target_os = "macos") {
            "⌘ ↵"
        } else {
            "Ctrl ↵"
        },
        task_count = nav.tasks.len(),
        tool_count = TOOLS.len(),
        pane = pane,
        tabs = tabs(state)
    )
}
