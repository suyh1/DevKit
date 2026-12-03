//! Scroll a control inside its own pane; moving the root viewport would also move
//! the navigation and status bar. Keep the same nearest-edge rule for keyboard
//! focus and the input-driven renderer check.
use blitz_dom::{BaseDocument, BoundingRect, NodeId, ScrollBehavior};

pub fn frame(dom: &BaseDocument, id: NodeId) -> Option<BoundingRect> {
    let mut rect = dom.get_client_bounding_rect(id)?;
    // The pinned Blitz geometry subtracts the node's own scroll as well as
    // its ancestors'. Its border box, unlike its contents, does not move.
    let offset = dom.get_node(id)?.scroll_offset();
    rect.x += offset.x;
    rect.y += offset.y;
    Some(rect)
}

fn nearest(start: f64, end: f64, minimum: f64, maximum: f64) -> f64 {
    if start < minimum && end > maximum {
        0.0
    } else if start < minimum {
        start - minimum
    } else if end > maximum {
        end - maximum
    } else {
        0.0
    }
}

pub fn reveal(dom: &mut BaseDocument, id: NodeId) {
    let ancestors = dom.node_element_ancestors(id);
    for &ancestor in ancestors.iter().rev().skip(1) {
        let Some(node) = dom.get_node(ancestor) else {
            continue;
        };
        if !node.is_scroll_container() {
            continue;
        }
        let (Some(target), Some(area)) = (frame(dom, id), frame(dom, ancestor)) else {
            continue;
        };
        let layout = node.final_layout();
        let top = area.y + f64::from(layout.border.top);
        let left = area.x + f64::from(layout.border.left);
        let dx = nearest(
            target.x,
            target.x + target.width,
            left,
            left + f64::from(node.client_width()),
        );
        let dy = nearest(
            target.y,
            target.y + target.height,
            top,
            top + f64::from(node.client_height()),
        );
        if dx != 0.0 || dy != 0.0 {
            let offset = *node.scroll_offset();
            dom.scroll_to(
                ancestor,
                (offset.x + dx).round(),
                (offset.y + dy).round(),
                ScrollBehavior::Instant,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn visible_or_spanning_controls_dont_move_the_viewport() {
        assert_eq!(nearest(20., 30., 10., 70.), 0.);
        assert_eq!(nearest(0., 90., 10., 70.), 0.);
        assert_eq!(nearest(0., 20., 10., 70.), -10.);
        assert_eq!(nearest(65., 90., 10., 70.), 20.);
    }
}
