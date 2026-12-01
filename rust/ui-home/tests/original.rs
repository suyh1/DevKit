use devkit_ui_home::{home_launch_html, shared_home_html_with, shared_shortcut_ids};

#[test]
fn launch_matches_the_mounted_original() {
    assert_eq!(home_launch_html(false), include_str!("../dev/default.html"));
    assert!(home_launch_html(true).contains("<kbd>⌘ V</kbd>"));
}

#[test]
fn pinned_shortcuts_follow_available_modules_and_original_limits() {
    let order = [
        "logs", "monitor", "http", "projects", "git", "jar", "transfer",
    ];
    assert_eq!(shared_shortcut_ids(&order, &[]), order[..4]);
    assert_eq!(
        shared_shortcut_ids(&order, &["missing", "jar", "logs"]),
        ["jar", "logs"]
    );
    assert_eq!(shared_shortcut_ids(&order, &order), order[..6]);
    assert!(shared_home_html_with(&order, &["missing"], false, true, true).is_empty());
    assert!(shared_home_html_with(&order, &[], false, false, true).is_empty());
}
