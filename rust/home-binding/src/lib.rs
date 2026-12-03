use devkit_ui_home::gestures::{DeckGestures, WheelAction};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
#[derive(Default)]
pub struct ToolSearchIndex(devkit_ui_home::discovery::ToolIndex);

#[wasm_bindgen]
impl ToolSearchIndex {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn add(
        &mut self,
        id: &str,
        name: &str,
        english: &str,
        category: &str,
        description: &str,
        aliases: &str,
    ) {
        self.0
            .add(id, name, english, category, description, aliases);
    }

    pub fn rank(&self, query: &[u16], favorites: Vec<String>, recent: Vec<String>) -> Vec<u32> {
        self.0.rank(query, &favorites, &recent)
    }

    pub fn library(
        &self,
        query: &[u16],
        favorites: Vec<String>,
        history: Vec<String>,
        scope: Option<Vec<String>>,
        category: &str,
        categories: Vec<String>,
    ) -> LibraryResults {
        LibraryResults(self.0.library(
            query,
            &favorites,
            &history,
            scope.as_deref(),
            category,
            &categories,
        ))
    }
}

#[wasm_bindgen]
pub struct LibraryResults(devkit_ui_home::discovery::LibraryResults);

#[wasm_bindgen]
impl LibraryResults {
    #[wasm_bindgen(getter)]
    pub fn visible(&self) -> Vec<u32> {
        self.0.visible.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn counts(&self) -> Vec<u32> {
        self.0.counts.clone()
    }
    #[wasm_bindgen(getter)]
    pub fn grouped(&self) -> bool {
        self.0.grouped
    }
}

#[wasm_bindgen]
pub enum DeckWheelAction {
    Scroll,
    Prevent,
    Switch,
}

#[wasm_bindgen]
#[derive(Default)]
pub struct OverviewGestures(DeckGestures);

#[wasm_bindgen]
impl OverviewGestures {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn switched(&mut self, now: f64) {
        self.0.switched(now);
    }

    pub fn wheel(
        &mut self,
        now: f64,
        delta_y: f64,
        mode: u32,
        library: bool,
        can_scroll: bool,
    ) -> DeckWheelAction {
        match self.0.wheel(now, delta_y, mode, library, can_scroll) {
            WheelAction::Scroll => DeckWheelAction::Scroll,
            WheelAction::Prevent => DeckWheelAction::Prevent,
            WheelAction::Switch => DeckWheelAction::Switch,
        }
    }

    #[wasm_bindgen(js_name = startSwipe)]
    pub fn start_swipe(&mut self, x: f64, y: f64, library: bool) {
        self.0.start_swipe(x, y, library);
    }

    #[wasm_bindgen(js_name = cancelSwipe)]
    pub fn cancel_swipe(&mut self) {
        self.0.cancel_swipe();
    }

    #[wasm_bindgen(js_name = endSwipe)]
    pub fn end_swipe(&mut self, now: f64, x: f64, y: f64, library: bool) -> bool {
        self.0.end_swipe(now, x, y, library)
    }
}

/// The host passes registry IDs only. All markup, text, and SVG originate in the Rust registry.
#[wasm_bindgen(js_name = renderSharedCard)]
pub fn render_shared_card(visible: Vec<String>, pinned: bool, apple: bool, search: bool) -> String {
    let ids: Vec<_> = visible.iter().map(String::as_str).collect();
    devkit_ui_home::shared_card_contents(&ids, pinned, apple, search)
}

#[wasm_bindgen(js_name = skeletonLayouts)]
pub fn skeleton_layouts() -> String {
    devkit_ui_home::skeleton_layouts()
}
