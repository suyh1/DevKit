//! Shared-workspace shortcuts in the original Overview launch screen.
#![forbid(unsafe_code)]

struct Workspace {
    id: &'static str,
    name: &'static str,
    icon: &'static str,
}

pub mod discovery;
pub mod gestures;
mod registry;
mod skeleton;
use registry::{ACTION_ICONS, DEFAULT_PINNED, FIELD_ID, LABEL_WIDTHS, QUICK, WORKSPACES};
pub use skeleton::skeleton_layouts;

fn append_shortcut(html: &mut String, item: &Workspace) {
    let name = item
        .name
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    html.push_str(r#"<button type="button" title=""#);
    html.push_str(&name.replace('"', "&quot;"));
    html.push_str(r#"">"#);
    html.push_str(item.icon);
    html.push_str("<span>");
    html.push_str(&name);
    html.push_str("</span></button>");
}

/// The fresh-install card, using the original platform-specific search shortcut.
pub fn shared_home_html(apple: bool) -> String {
    let order: Vec<_> = WORKSPACES.iter().map(|w| w.id).collect();
    shared_home_html_with(&order, DEFAULT_PINNED, apple, true, true)
}

/// Returns the actual button destinations, in DOM order, for the host's event binding.
pub fn shared_shortcut_ids(order: &[&str], pinned: &[&str]) -> Vec<&'static str> {
    selected(order, pinned).into_iter().map(|w| w.id).collect()
}

fn selected(order: &[&str], pinned: &[&str]) -> Vec<&'static Workspace> {
    let find = |id: &&str| WORKSPACES.iter().find(|w| w.id == *id);
    if pinned.is_empty() {
        order.iter().filter_map(find).take(4).collect()
    } else {
        pinned
            .iter()
            .filter(|id| order.contains(id))
            .filter_map(find)
            .take(6)
            .collect()
    }
}

/// Renders Overview's shared card for the supplied module order, pins and available actions.
pub fn shared_home_html_with(
    order: &[&str],
    pinned: &[&str],
    apple: bool,
    open_workspace: bool,
    open_search: bool,
) -> String {
    let ids = shared_shortcut_ids(order, pinned);
    if !open_workspace || ids.is_empty() {
        return String::new();
    }
    let mut html = String::from(r#"<div class="home-bento-card home-bento-shared">"#);
    html.push_str(&shared_card_contents(
        &ids,
        !pinned.is_empty(),
        apple,
        open_search,
    ));
    html.push_str("</div>");
    html
}

/// Contents of the existing shared card. The host supplies the already-visible shortcut IDs.
pub fn shared_card_contents(ids: &[&str], pinned: bool, apple: bool, open_search: bool) -> String {
    let mut html = String::from(r#"<div class="home-bento-head"><span>"#);
    html.push_str(if pinned {
        "常用置顶 · 共享栏目"
    } else {
        "常用共享栏目"
    });
    html.push_str("</span>");
    if open_search {
        html.push_str(r#"<button type="button" class="home-bento-link" aria-label="打开全局搜索" title="全局搜索"><kbd>"#);
        html.push_str(if apple { "⌘ K" } else { "Ctrl K" });
        html.push_str("</kbd></button>");
    }
    html.push_str(r#"</div><div class="home-shared-shortcuts" role="group" aria-label="常用共享栏目快捷入口">"#);
    for id in ids {
        if let Some(entry) = WORKSPACES.iter().find(|w| w.id == *id) {
            append_shortcut(&mut html, entry);
        }
    }
    html.push_str("</div>");
    html
}

fn smart_button(html: &mut String, index: usize, apple: bool) {
    let (button, label) = if index == 0 {
        (
            r#"<button class="secondary-button smart-open-paste motion-button""#,
            "输入内容",
        )
    } else {
        (
            r#"<button disabled="" class="run-button motion-button""#,
            "识别内容",
        )
    };
    html.push_str(button);
    html.push_str(r#" data-motion-feedback="idle" aria-label=""#);
    html.push_str(label);
    html.push_str(r#""><span class="motion-glyph-slot"><span class="motion-original-glyph">"#);
    html.push_str(ACTION_ICONS[index]);
    html.push_str("</span>");
    for icon in &ACTION_ICONS[2..] {
        html.push_str(icon);
    }
    html.push_str(r#"</span><span class="motion-label-slot" style="min-width: "#);
    html.push_str(LABEL_WIDTHS[index]);
    html.push_str(r#";"><span class="motion-label-measure" aria-hidden="true" data-label=""#);
    html.push_str(label);
    html.push_str(r#""></span><span class="motion-text"><span class="motion-text-current">"#);
    for ch in label.chars() {
        html.push_str("<span>");
        html.push(ch);
        html.push_str("</span>");
    }
    html.push_str(
        r#"</span><span class="motion-text-ghosts" aria-hidden="true"></span></span></span>"#,
    );
    if index == 0 {
        html.push_str(if apple {
            "<kbd>⌘ V</kbd>"
        } else {
            "<kbd>Ctrl V</kbd>"
        });
    }
    html.push_str("</button>");
}

/// Default desktop launch section. The surrounding application supplies the original CSS.
/// This renders the initial DOM only, without attaching any event handlers.
pub fn home_launch_html(apple: bool) -> String {
    let mut html = String::from(concat!(
        r#"<section class="home-launch" aria-labelledby="overview-title"><div class="home-launch-layout"><div class="home-launch-content">"#,
        r#"<header class="overview-heading home-heading"><h1 id="overview-title">开发工作台</h1><p>粘贴内容，本机即时匹配工具与共享栏目</p></header>"#,
        r#"<section class="smart-open" aria-label="内容识别"><div class="smart-open-input"><textarea aria-label="待识别内容" rows="3" maxlength="200000" placeholder="粘贴 JSON、JWT、色值、时间戳、链接、配置片段或工具名…" spellcheck="false" class="text-control-embedded" id=""#
    ));
    html.push_str(FIELD_ID);
    html.push_str(r#"" data-headlessui-state=""></textarea><div class="smart-open-actions">"#);
    smart_button(&mut html, 0, apple);
    smart_button(&mut html, 1, apple);
    html.push_str(concat!(
        r#"</div></div></section><div class="home-bento has-shared"><div class="home-bento-card home-bento-primary">"#,
        r#"<div class="home-bento-head"><span>常用工具</span></div><div class="quick-start" role="group" aria-label="常用工具">"#
    ));
    for tool in QUICK {
        append_shortcut(&mut html, tool);
    }
    html.push_str("</div></div>");
    html.push_str(&shared_home_html(apple));
    html.push_str(r#"</div></div><button type="button" class="overview-library-entry" aria-controls="overview-library" title="向下滚动或点击浏览工具库">浏览工具库"#);
    html.push_str(include_str!("browse.svg"));
    html.push_str("</button></div></section>");
    html
}
