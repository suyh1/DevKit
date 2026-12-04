use super::{Workbench, catalog::TOOLS};
use serde_json::{Value, json};
use std::{fs, io};

impl Workbench {
    pub fn save_preferences(&self) -> io::Result<()> {
        let nav = &self.nav;
        let data = json!({
            "theme": nav.theme_pref, "themeStyle": nav.theme_style, "displayMode": nav.display_mode,
            "fontSize": nav.font_size, "density": nav.density, "grid": nav.library_grid, "favorites": nav.favorites
        });
        let dir = self.shared.directory();
        fs::create_dir_all(dir)?;
        crate::files::save_text(&dir.join("native-preferences.json"), &data.to_string())
    }

    pub fn load_preferences(&mut self) -> io::Result<()> {
        let path = self.shared.directory().join("native-preferences.json");
        let bytes = match crate::files::read_limited(&path, 256_000) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            result => result?,
        };
        let data: Value = serde_json::from_slice(&bytes)?;
        for (key, prefix) in [
            ("theme", "theme"),
            ("themeStyle", "style"),
            ("density", "density"),
            ("displayMode", "mode"),
        ] {
            if let Some(value) = data[key].as_str() {
                self.nav.apply(&format!("set-{prefix}-{value}"));
            }
        }
        if let Some(n @ 12..=18) = data["fontSize"].as_u64() {
            self.nav.font_size = n as u8;
        }
        if let Some(grid) = data["grid"].as_bool() {
            self.nav.library_grid = grid;
        }
        if let Some(saved) = data["favorites"].as_array() {
            self.nav.favorites.clear();
            for id in saved.iter().filter_map(Value::as_str) {
                if TOOLS.iter().any(|t| t.id == id) && !self.nav.favorites.iter().any(|v| v == id) {
                    self.nav.favorites.push(id.to_owned());
                }
            }
        }
        Ok(())
    }
}
