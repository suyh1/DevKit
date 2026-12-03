use blitz_dom::{BaseDocument, DocumentConfig, Node, UserAgentStylesheet};

// These are the two appearances of DevKit's TextArea component. Ordinary HTML
// textareas continue to use the browser's rows-based intrinsic size.
const CONTROLS: &str = "textarea.text-control, textarea.text-control-embedded";
const HEIGHT: &str = "--devkit-native-textarea-height";

pub fn configure(config: &mut DocumentConfig) {
    // Setting a UA default instead of an inline height leaves authored height,
    // min-height and max-height in control of the final used size.
    config
        .ua_stylesheets
        .push(UserAgentStylesheet::parse(&format!(
            "{CONTROLS} {{ height: var({HEIGHT}, auto) }}"
        )));
}

fn visible_text_height(node: &Node) -> Option<f32> {
    let input = node.element_data()?.text_input_data()?;
    let editor = if input.editor.raw_text().is_empty() {
        input
            .placeholder
            .as_ref()
            .map_or(&input.editor, |p| &p.editor)
    } else {
        &input.editor
    };
    let layout = editor.try_layout()?;
    Some(layout.height() / layout.scale())
}

/// Run after the resolved width, text or placeholder changes. The layout is
/// already shaped and wrapped by the native control, in device pixels.
pub fn fit(document: &mut BaseDocument) -> bool {
    let nodes = document
        .query_selector_all(CONTROLS)
        .expect("static selector");
    let mut changed = false;
    for id in nodes {
        let Some(node) = document.get_node(id) else {
            continue;
        };
        let Some(mut height) = visible_text_height(node) else {
            continue;
        };
        let box_layout = node.unrounded_layout();
        if box_layout.size.width <= 0.0 {
            continue;
        }
        if document.resolved_style_value(id, "box-sizing") == "border-box" {
            height += box_layout.padding.top
                + box_layout.padding.bottom
                + box_layout.border.top
                + box_layout.border.bottom;
        }
        let value = format!("{height}px");
        if document.resolved_style_value(id, HEIGHT).trim() != value {
            document.set_style_property(id, HEIGHT, &value);
            changed = true;
        }
    }
    changed
}
