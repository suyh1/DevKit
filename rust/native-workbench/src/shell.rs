//! Navigation state is independent of editor drafts.
//! Preserves original App.tsx & CategoryNavigation.tsx DOM structure and classes.
use super::{
    Status, Workbench,
    catalog::{self, CATEGORIES, TOOLS},
    views,
};
use crate::icons;
use std::fmt::Write;

pub(super) const MAX_TASKS: usize = 12;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Page {
    Task,
    Home,
    Favorites,
    Recent,
    Settings,
    Shared(&'static str),
}

pub(super) struct TaskTab {
    pub slot: usize,
    pub tool: usize,
    pub id: String,
}

pub(super) struct Navigation {
    pub narrow: bool,
    pub rail: bool,
    pub drawer: bool,
    pub page: Page,
    pub library: Option<&'static str>,
    pub tasks: Vec<TaskTab>,
    pub fresh_search: bool,
    pub task_menu: bool,
    pub favorites: Vec<String>,
    pub recent: Vec<String>,
    pub drawer_trigger: &'static str,
    pub search_open: bool,
    pub search_query: String,
    pub search_scope: &'static str,
    pub smart_inspected: bool,
    pub search_index: usize,
    pub smart_input: String,
    pub overview_library: bool,
    pub library_query: String,
    pub library_category: &'static str,
    pub library_grid: bool,
    pub theme_pref: &'static str,
    pub theme_style: &'static str,
    pub density: &'static str,
    pub display_mode: &'static str,
    pub font_size: u8,
}

impl Default for Navigation {
    fn default() -> Self {
        Self {
            narrow: false,
            rail: false,
            drawer: false,
            page: Page::Home,
            library: None,
            tasks: Vec::new(),
            fresh_search: false,
            task_menu: false,
            favorites: vec!["json".into(), "timestamp".into()],
            recent: Vec::new(),
            drawer_trigger: "sidebar-toggle",
            search_open: false,
            search_query: String::new(),
            search_scope: "all",
            smart_inspected: false,
            search_index: 0,
            smart_input: String::new(),
            overview_library: false,
            library_query: String::new(),
            library_category: "all",
            library_grid: true,
            theme_pref: "system",
            theme_style: "default",
            density: "comfortable",
            display_mode: "normal",
            font_size: 14,
        }
    }
}

impl Navigation {
    fn expanded(&self) -> bool {
        if self.narrow { self.drawer } else { !self.rail }
    }

    fn show_library(&mut self, key: Option<&'static str>) {
        if self.narrow {
            self.drawer = true;
        } else {
            self.rail = false;
        }
        self.library = key;
    }

    pub(super) fn record_recent(&mut self, id: &str) {
        self.recent.retain(|item| item != id);
        self.recent.insert(0, id.to_owned());
    }

    pub(super) fn toggle_favorite(&mut self, id: &str) {
        if let Some(pos) = self.favorites.iter().position(|item| item == id) {
            self.favorites.remove(pos);
        } else {
            self.favorites.push(id.to_owned());
        }
    }

    // None => not a navigation action. Some(false) => recognized but no-op.
    pub(super) fn apply(&mut self, action: &str) -> Option<bool> {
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
                if !self.drawer && self.library.is_none() && !self.search_open {
                    return Some(false);
                }
                self.drawer = false;
                self.library = None;
                self.search_open = false;
            }
            "panel-close" => {
                if self.library.is_none() {
                    return Some(false);
                }
                self.library = None;
            }
            "open-search" | "fresh-search" => {
                self.search_open = true;
                self.search_query.clear();
                self.search_scope = "all";
                self.fresh_search = action == "fresh-search";
                self.search_index = 0;
                self.library = None;
                if self.narrow {
                    self.drawer = false;
                }
            }
            "close-search" => {
                if !self.search_open {
                    return Some(false);
                }
                self.search_open = false;
            }
            "open-tools" => {
                self.drawer_trigger = "open-tools";
                self.search_open = false;
                let next = if self.library == Some("all") && !self.narrow {
                    None
                } else {
                    Some("all")
                };
                self.show_library(next);
            }
            "open-categories" => {
                self.drawer_trigger = "open-categories";
                self.show_library(None);
            }
            "nav-home" => {
                self.page = Page::Home;
                self.overview_library = false;
                self.library = None;
                self.drawer = false;
            }
            "nav-favorites" => {
                self.page = Page::Favorites;
                self.library = None;
                self.drawer = false;
            }
            "nav-recent" => {
                self.page = Page::Recent;
                self.library = None;
                self.drawer = false;
            }
            "nav-settings" => {
                self.page = Page::Settings;
                self.library = None;
                self.drawer = false;
            }
            "overview-library" => {
                self.page = Page::Home;
                self.overview_library = true;
            }
            "overview-launch" => {
                self.page = Page::Home;
                self.overview_library = false;
            }
            "library-view-grid" => self.library_grid = true,
            "library-view-list" => self.library_grid = false,
            "clear-library-filter" => {
                self.library_category = "all";
                self.library_query.clear();
            }
            "libcat-all" => self.library_category = "all",
            "set-theme-system" => self.theme_pref = "system",
            "set-theme-light" => self.theme_pref = "light",
            "set-theme-dark" => self.theme_pref = "dark",
            "set-density-comfortable" => self.density = "comfortable",
            "set-density-compact" => self.density = "compact",
            "set-mode-normal" => self.display_mode = "normal",
            "set-mode-performance" => self.display_mode = "performance",
            "font-dec" => {
                if self.font_size <= 12 {
                    return Some(false);
                }
                self.font_size -= 1;
            }
            "font-inc" => {
                if self.font_size >= 18 {
                    return Some(false);
                }
                self.font_size += 1;
            }
            "nav-all" => self.show_library(Some("all")),
            "nav-tasks" => self.show_library(Some("tasks")),
            "category-shared" => {
                let next = (self.library != Some("shared")).then_some("shared");
                self.show_library(next);
            }
            other if other.starts_with("shared-") => {
                let id = &other["shared-".len()..];
                let Some(meta) = crate::shared_views::find_module(id) else {
                    return None;
                };
                self.page = Page::Shared(meta.id);
                self.library = None;
                self.drawer = false;
                self.search_open = false;
            }
            other if other.starts_with("set-style-") => {
                let style = &other["set-style-".len()..];
                let known = [
                    "default", "minimal", "organic", "editorial", "brutalist", "soft", "glass",
                    "gradient", "retro", "nord", "cyber", "sunset",
                ];
                let Some(&matched) = known.iter().find(|&&k| k == style) else {
                    return Some(false);
                };
                self.theme_style = matched;
            }
            other if other.starts_with("libcat-") => {
                let key = &other["libcat-".len()..];
                let Some(cat) = CATEGORIES.iter().find(|c| c.key == key) else {
                    return Some(false);
                };
                self.library_category = cat.key;
            }
            other if other.starts_with("fav-") => {
                let id = &other["fav-".len()..];
                if !TOOLS.iter().any(|t| t.id == id) {
                    return Some(false);
                }
                self.toggle_favorite(id);
            }
            other if other.starts_with("category-") => {
                let key = &other["category-".len()..];
                let Some(cat) = CATEGORIES.iter().find(|c| c.key == key) else {
                    return Some(false);
                };
                let next = (self.library != Some(cat.key)).then_some(cat.key);
                self.show_library(next);
            }
            _ => return None,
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

    pub fn can_update_overlay(&self) -> bool {
        !self.nav.drawer && self.nav.library.is_none() && !self.nav.task_menu
    }

    pub fn sidebar_inert(&self) -> bool {
        self.nav.narrow || self.nav.search_open || self.dialog.is_some()
    }

    pub fn overlay(&self) -> String {
        if self.dialog.is_some() { self.dialog_html() } else { views::command_palette(self) }
    }

    pub fn search_open(&self) -> bool {
        self.nav.search_open
    }

    pub fn theme_override(&self) -> Option<&'static str> {
        match self.nav.theme_pref {
            "light" => Some("light"),
            "dark" => Some("dark"),
            _ => None,
        }
    }

    pub fn theme_style(&self) -> &'static str {
        self.nav.theme_style
    }

    pub fn display_mode(&self) -> &'static str {
        self.nav.display_mode
    }

    pub fn set_search_query(&mut self, query: String) {
        self.nav.search_query = query;
        self.nav.search_index = 0;
    }

    pub fn set_library_query(&mut self, query: String) {
        self.nav.library_query = query;
    }

    pub fn set_smart_input(&mut self, input: String) -> bool {
        let changed = self.nav.smart_inspected
            || self.nav.smart_input.is_empty() != input.is_empty()
            || self.nav.smart_input.trim().is_empty() != input.trim().is_empty();
        self.nav.smart_input = input;
        self.nav.smart_inspected = false;
        changed
    }

    pub fn step_search_selection(&mut self, delta: isize, count: usize) -> Option<(usize, usize)> {
        let old = self.nav.search_index;
        let next = old.saturating_add_signed(delta).min(count.checked_sub(1)?);
        self.nav.search_index = next;
        (next != old).then_some((old, next))
    }

    pub fn set_scope(&mut self, scope: &str) {
        self.nav.search_scope = match scope { "tool" => "tool", "shared" => "shared", _ => "all" };
        self.nav.search_index = 0;
    }

    /// Preferred focus after native DOM replacement; return IDs without '#'.
    pub fn shell_focus(&self, action: &str) -> Option<String> {
        let id = match action {
            "sidebar-close" => self.nav.drawer_trigger,
            "sidebar-toggle" if self.drawer_open() => "sidebar-close",
            "open-categories" => "category-encode",
            "open-search" | "fresh-search" if self.nav.search_open => "command-search-input",
            "close-search" => "open-search",
            "config-storage" | "save-workspace" | "theme-library" => "config-close",
            "new-task" => return Some(format!("tab-{}", self.active_tab().id)),
            "overview-library" => "overview-library-title",
            "open-tools" | "nav-all" | "nav-tasks" => {
                let group = self.nav.library?;
                let index = (0..TOOLS.len()).find(|&i| matches_library(&self.nav, group, i))?;
                return Some(format!("tool-{}", TOOLS[index].id));
            }
            other if other.starts_with("category-") => {
                let group = self.nav.library?;
                if group == "shared" {
                    return Some("shared-projects".to_owned());
                }
                let index = (0..TOOLS.len()).find(|&i| matches_library(&self.nav, group, i))?;
                return Some(format!("tool-{}", TOOLS[index].id));
            }
            other
                if ["tab-", "tool-", "dismiss-", "fresh-"]
                    .iter()
                    .any(|p| other.starts_with(p)) =>
            {
                return Some(self.nav.tasks.iter().find(|tab| tab.slot == self.active).map_or_else(|| "sidebar-toggle".to_owned(), |tab| format!("tab-{}", tab.id)));
            }
            _ => return None,
        };
        Some(id.to_owned())
    }
}

fn matches_library(nav: &Navigation, group: &str, index: usize) -> bool {
    match group {
        "all" => true,
        "tasks" => nav.tasks.iter().any(|tab| tab.tool == index),
        cat_key => TOOLS[index].category_key == cat_key,
    }
}

fn library_label(group: &str) -> &'static str {
    match group {
        "all" => "全部工具",
        "tasks" => "已打开的任务",
        "shared" => "共享栏目",
        key => CATEGORIES
            .iter()
            .find(|c| c.key == key)
            .map(|c| c.name)
            .unwrap_or("工具列表"),
    }
}

fn workspace_nav(state: &Workbench) -> String {
    let nav = &state.nav;
    if nav.narrow && !nav.drawer {
        return String::new();
    }
    let items: [(Page, &str, &str, &str, Option<usize>); 3] = [
        (Page::Home, "nav-home", "工作台", "grid", Some(TOOLS.len())),
        (
            Page::Favorites,
            "nav-favorites",
            "我的收藏",
            "star",
            Some(nav.favorites.len()),
        ),
        (
            Page::Recent,
            "nav-recent",
            "最近使用",
            "clock",
            Some(nav.recent.len()),
        ),
    ];
    let mut html = String::from(r#"<div class="sidebar-workspace">"#);
    for (page, id, label, glyph, count) in items {
        let active = nav.page == page;
        let _ = write!(
            html,
            r#"<button class="nav-item{}" id="{id}" data-action="{id}"{} title="{label}">{}<span>{label}</span>"#,
            if active { " active" } else { "" },
            if active { r#" aria-current="page""# } else { "" },
            icons::svg(glyph, 17)
        );
        if let Some(n) = count {
            let _ = write!(html, "<small>{n}</small>");
        }
        html.push_str("</button>");
    }
    html.push_str("</div>");
    html
}

fn navigation(state: &Workbench) -> String {
    let nav = &state.nav;
    if nav.narrow && !nav.drawer {
        return String::new();
    }
    let active_cat = if nav.page == Page::Task {
        Some(state.active_tool().category_key)
    } else {
        None
    };
    let open_key = nav.library;
    let shared_open = open_key == Some("shared");
    let mut html = format!(
        r#"<div class="category-navigation{}">"#,
        if open_key.is_some() {
            " has-open-category"
        } else {
            ""
        }
    );
    let _ = write!(
        html,
        r#"<button class="nav-item shared-sidebar-trigger{}" id="category-shared" data-action="category-shared" title="共享栏目" aria-label="共享栏目" aria-expanded="{shared_open}">{}<span class="shared-trigger-label">共享栏目</span><small class="shared-trigger-count">23</small>{}</button>"#,
        if shared_open { " active" } else { "" },
        icons::svg("globe", 17),
        icons::svg_class("chevron-right", 14, "category-trigger-arrow")
    );
    let _ = write!(
        html,
        r#"<div class="nav-caption"><span>按任务分类</span><small>{} 个分组</small></div><nav id="category-list" class="category-list" aria-label="工具分类"{}>"#,
        CATEGORIES.len(),
        if nav.narrow && open_key.is_some() {
            " hidden"
        } else {
            ""
        }
    );
    for cat in &CATEGORIES {
        let is_current = active_cat == Some(cat.key);
        let is_open = open_key == Some(cat.key);
        let _ = write!(
            html,
            r#"<button class="category-trigger{}{}" data-category="{key}" id="category-{key}" data-action="category-{key}" aria-label="{name}，{count} 个工具" title="{name}" aria-expanded="{is_open}"><span class="category-trigger-icon category-{key}">{glyph}</span><span class="category-trigger-name">{name}</span><small>{count}</small>{arrow}</button>"#,
            if is_current { " current-category" } else { "" },
            if is_open { " is-open" } else { "" },
            key = cat.key,
            name = cat.name,
            count = TOOLS.iter().filter(|t| t.category_key == cat.key).count(),
            glyph = icons::svg(cat.icon, 17),
            arrow = icons::svg_class("chevron-right", 14, "category-trigger-arrow"),
        );
    }
    html.push_str("</nav><div id=\"sidebar-scrollbar\" class=\"native-scrollbar\" aria-hidden=\"true\" hidden><i id=\"sidebar-scrollbar-thumb\"></i></div>");
    if let Some(group) = open_key {
        let panel_class = if nav.narrow {
            "category-panel category-panel-inline native-library"
        } else {
            "category-panel native-popover native-library"
        };
        let label = library_label(group);
        let desc = CATEGORIES
            .iter()
            .find(|c| c.key == group)
            .map(|c| format!("<p>{}</p>", c.description))
            .unwrap_or_default();
        let _ = write!(
            html,
            r#"<section class="{panel_class}" aria-label="{label}"><header class="category-panel-heading"><div><h2>{label}</h2>{desc}</div><button id="panel-close" data-action="panel-close" class="icon-button" aria-label="关闭面板">{}</button></header><div class="category-tool-list">"#,
            icons::svg("close", 16)
        );
        let mut count = 0usize;
        if group == "shared" {
            for grp in crate::shared_views::SHARED_GROUPS {
                let _ = write!(html, r#"<div class="shared-group-title">{grp}</div>"#);
                for module in crate::shared_views::SHARED_MODULES
                    .iter()
                    .filter(|m| m.group == grp)
                {
                    count += 1;
                    let active = nav.page == Page::Shared(module.id);
                    let _ = write!(
                        html,
                        r#"<div class="category-tool-row"><button id="shared-{id}" data-action="shared-{id}" class="category-tool{selected}"{current}><span class="tool-icon category-code">{glyph}</span><span class="category-tool-copy"><strong>{name}</strong><small>{desc}</small></span></button></div>"#,
                        id = module.id,
                        selected = if active { " active" } else { "" },
                        current = if active { r#" aria-current="page""# } else { "" },
                        glyph = icons::svg(module.icon, 16),
                        name = module.name,
                        desc = module.description,
                    );
                }
            }
        } else {
            for (index, tool) in TOOLS
                .iter()
                .enumerate()
                .filter(|(i, _)| matches_library(nav, group, *i))
            {
                count += 1;
                let active = nav.page == Page::Task && index == state.active_tab().tool;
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
                    key = tool.category_key,
                    glyph = catalog::icon(tool.id, 16),
                    name = tool.name,
                    hint = tool.hint
                );
            }
        }
        if count == 0 {
            html.push_str(r#"<p class="category-filter-empty">当前分组工具正在迁移至原生 Rust 工作台。</p>"#);
        }
        html.push_str("</div></section>");
    }
    html.push_str("</div>");
    html
}

pub(super) fn tabs(state: &Workbench) -> String {
    let mut html = String::new();
    for (position, tab) in state.nav.tasks.iter().enumerate() {
        let index = tab.slot;
        let tool = &TOOLS[tab.tool];
        let ordinal = state.nav.tasks[..=position].iter().filter(|t| t.tool == tab.tool).count();
        let suffix = if ordinal > 1 { format!(" {ordinal}") } else { String::new() };
        let selected = state.nav.page == Page::Task && index == state.active;
        let dot = match state.drafts[index].status {
            Status::Running(_) => "running",
            Status::Success => "success",
            Status::Error(_) => "error",
            Status::Stale => "stale",
            Status::Idle if !state.drafts[index].input.is_empty() => "stale",
            Status::Idle => "idle",
        };
        let dot_markup = match dot {
            "success" => r#"<i class="tab-state-success" title="已完成" aria-hidden="true"></i>"#,
            "error" => r#"<i class="tab-state-error" title="处理失败" aria-hidden="true"></i>"#,
            "stale" => r#"<i class="tab-state-stale" title="未更新的输入" aria-hidden="true"></i>"#,
            _ => r#"<i aria-hidden="true"></i>"#,
        };
        let _ = write!(
            html,
            r#"<div class="task-tab{}"{active_id} data-status="{dot}"><button role="tab" id="tab-{id}" data-action="tab-{id}" aria-controls="tool-pane" tabindex="{tabstop}" aria-selected="{selected}">{icon}<span>{name}{suffix}</span>{dot_markup}</button><button id="dismiss-{id}" data-action="dismiss-{id}" class="tab-close" tabindex="{close_stop}" aria-label="关闭{name}任务" title="关闭任务">{close}</button></div>"#,
            if selected { " selected" } else { "" },
            id = tab.id,
            tabstop = if selected || (state.nav.page != Page::Task && position == 0) { 0 } else { -1 },
            close_stop = if selected { 0 } else { -1 },
            name = tool.name,
            icon = catalog::icon(tool.id, 14),
            active_id = if selected {
                r#" id="active-task-tab""#
            } else {
                ""
            },
            close = icons::svg("close", 12)
        );
    }
    html
}

pub(super) fn render(state: &Workbench, pane: &str) -> String {
    let nav = &state.nav;
    let expanded = nav.expanded();
    let search_shortcut = if cfg!(target_os = "macos") {
        "⌘ K"
    } else {
        "Ctrl K"
    };
    let shortcut = if cfg!(target_os = "macos") {
        "⌘ ↵"
    } else {
        "Ctrl ↵"
    };
    let brand_inner = format!(
        r#"<button class="brand" id="nav-brand" data-action="nav-home" title="工作台总览"><span class="brand-mark">{}</span><span class="brand-word"><strong>DevKit<span>.</span></strong><small>本地开发工作台</small></span></button>"#,
        icons::svg("brand", 22)
    );
    let brand = if nav.drawer {
        format!(
            r#"<div class="native-brand-row">{brand_inner}<button id="sidebar-close" data-action="sidebar-close" class="icon-button" aria-label="关闭工具导航" title="关闭工具导航">{}</button></div>"#,
            icons::svg("close", 18)
        )
    } else {
        brand_inner
    };
    let narrow_search = if nav.narrow && nav.drawer {
        format!(
            r#"<button class="sidebar-search" id="sidebar-search" data-action="open-search" aria-label="打开工具搜索">{}<span>搜索工具或用途</span><kbd>{search_shortcut}</kbd></button>"#,
            icons::svg("search", 15)
        )
    } else {
        String::new()
    };
    let breadcrumb = match nav.page {
        Page::Task => state.active_tool().category().name,
        Page::Home => "总览",
        Page::Favorites => "我的收藏",
        Page::Recent => "最近使用",
        Page::Settings => "偏好设置",
        Page::Shared(id) => crate::shared_views::find_module(id)
            .map(|m| m.name)
            .unwrap_or("共享栏目"),
    };
    let task_strip = if nav.tasks.is_empty() {
        String::new()
    } else {
        format!(
            r#"<div class="task-strip"><button id="home-tab" data-action="nav-home" class="home-tab{}" aria-label="工作台总览" title="工作台总览">{}</button><div id="native-task-tabs" class="task-tabs" role="tablist" aria-label="已打开的任务">{}</div><div class="task-create"><button id="open-tools" data-action="task-menu" class="icon-button" aria-expanded="{menu_open}" aria-label="新建任务" title="新建任务">{}</button>{menu}</div></div>"#,
            if nav.page != Page::Task {
                " selected"
            } else {
                ""
            },
            icons::svg("grid", 16),
            tabs(state),
            icons::svg("plus", 16),
            menu_open = nav.task_menu,
            menu = if nav.task_menu { r#"<div class="action-popover"><button data-action="open-search">打开工具</button><button data-action="fresh-search">新建独立任务</button></div>"# } else { "" },
        )
    };
    let status_context = if nav.page == Page::Task {
        "文本任务仅保留在内存，主动保存除外"
    } else {
        "本地开发工作台"
    };
    let perf_badge = if nav.display_mode == "performance" {
        r#"<button type="button" class="status-perf-badge" data-action="nav-settings">性能模式</button>"#
    } else {
        ""
    };
    let overlay = state.overlay();
    let toasts = state.toasts.render();
    format!(
        include_str!("shell.html"),
        classes = if nav.drawer {
            "drawer-open"
        } else if nav.rail && !nav.narrow {
            "sidebar-collapsed drawer-closed"
        } else {
            "drawer-closed"
        },
        density = nav.density,
        font_size = nav.font_size,
        backdrop = if nav.drawer {
            r#"<button type="button" class="sidebar-backdrop" tabindex="-1" aria-label="关闭工具导航" data-action="sidebar-close"></button>"#
        } else {
            ""
        },
        sidebar_attrs = if nav.drawer {
            r#" role="dialog" aria-modal="true""#
        } else if nav.narrow || nav.search_open || state.dialog.is_some() {
            " inert"
        } else {
            ""
        },
        main_attrs = if nav.drawer || nav.search_open || state.dialog.is_some() { " inert" } else { "" },
        brand = brand,
        narrow_search = narrow_search,
        workspace_nav = workspace_nav(state),
        navigation = navigation(state),
        settings_active = if nav.page == Page::Settings {
            " active"
        } else {
            ""
        },
        settings_current = if nav.page == Page::Settings {
            r#" aria-current="page""#
        } else {
            ""
        },
        settings_icon = icons::svg("settings", 17),
        version = env!("CARGO_PKG_VERSION"),
        shield = icons::svg("shield", 15),
        toggle_label = if expanded {
            "收起导航"
        } else {
            "展开导航"
        },
        toggle_icon = icons::svg(if expanded { "rail" } else { "expand" }, 18),
        expanded = expanded,
        breadcrumb = breadcrumb,
        search_icon = icons::svg("search", 15),
        search_shortcut = search_shortcut,
        folder_open_icon = icons::svg("folder-open", 15),
        save_disabled = if nav.tasks.iter().all(|tab| TOOLS[tab.tool].id.starts_with("color-")) { " disabled" } else { "" },
        save_icon = icons::svg("save", 15),
        folder_cog_icon = icons::svg("folder-cog", 16),
        radio_icon = icons::svg("radio", 15),
        task_strip = task_strip,
        pane = pane,
        shield_small = icons::svg("shield", 13),
        status_context = status_context,
        perf_badge = perf_badge,
        shortcut = shortcut,
        task_count = nav.tasks.len(),
        overlay = overlay,
        toasts = toasts,
    )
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
            let mut state = Workbench::radix_task();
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
            for tool in &TOOLS[..4] {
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
        let mut state = Workbench::radix_task();
        let first = content(&state);
        assert_eq!(first.matches(r#"role="tab""#).count(), 1);
        assert!(first.contains(r#"id="tab-radix""#));
        assert!(first.contains("1 / 12 个任务"));
        for (action, included) in [
            ("category-encode", vec!["base64", "url", "unicode", "html", "url-inspect", "query-string"]),
            ("category-utility", vec!["radix", "timestamp", "ipv4", "geo-coordinates", "coord-convert", "cron", "snowflake"]),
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
        for tool in &TOOLS[..4] {
            let input = state.saved_input().to_owned();
            state.apply("open-tools", &input);
            assert!(content(&state).contains(&format!(r#"id="tool-{}""#, tool.id)));
            state.apply(&format!("tool-{}", tool.id), &input);
            assert!(content(&state).contains(&format!(r#"aria-labelledby="tab-{}""#, tool.id)));
        }
        let html = content(&state);
        assert_eq!(html.matches(r#"role="tab""#).count(), 4);
        assert!(html.contains("4 / 12 个任务"));
        state.apply("dismiss-unicode", "\\u4F60");
        assert_eq!(state.nav.tasks.len(), 3);
        state.apply("tool-unicode", "other draft");
        assert_eq!(state.saved_input(), "");
        state.apply("tab-radix", "\\u4F60");
        assert_eq!(state.saved_input(), "42");
    }

    #[test]
    fn desktop_rail_is_independent_of_drawer_and_its_return_focus() {
        let mut state = Workbench::radix_task();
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
            assert!(content(&state).contains(r#"<main id="native-main" inert>"#));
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
