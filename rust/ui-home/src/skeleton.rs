/// A React element is described by its tag, static properties and ordered children.
/// The sole text child carries the default announcement and accepts a host text slot.
pub fn skeleton_layouts() -> String {
    let mut layouts = String::from("{");
    for (kind, announcement, rows) in [
        ("editor", "正在准备编辑器…", 7),
        ("projects", "正在加载项目中心…", 5),
        ("list", "正在加载项目中心…", 3),
    ] {
        if kind != "editor" {
            layouts.push(',');
        }
        layouts.push_str(&format!(
            r#""{kind}":["div",{{"className":"loading-skeleton skeleton-{kind}","role":"status","aria-busy":"true"}},["span",{{"className":"sr-only"}},"{announcement}"],"#
        ));
        if kind == "projects" {
            layouts.push_str(r#"["div",{"className":"skeleton-top","aria-hidden":"true"},["i",null],["i",null],["i",null]],"#);
        }
        layouts.push_str(r#"["div",{"className":"skeleton-lines","aria-hidden":"true"}"#);
        for _ in 0..rows {
            layouts.push_str(r#",["span",null]"#);
        }
        layouts.push_str("]]");
    }
    layouts.push('}');
    layouts
}
