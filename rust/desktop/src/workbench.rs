use crate::model::{Draft, Tool};
use eframe::egui::{
    self, Align, Button, Color32, FontFamily, Frame, Layout, RichText, Stroke, TextEdit, Ui, Vec2,
    vec2,
};

const LOGO: &[u8] = include_bytes!("../../../build/icons/128x128.png");

fn fonts(ctx: &egui::Context) {
    #[cfg(target_os = "windows")]
    let candidates = std::env::var_os("WINDIR")
        .map(std::path::PathBuf::from)
        .map(|dir| vec![dir.join("Fonts/msyh.ttc")])
        .unwrap_or_default();
    #[cfg(target_os = "macos")]
    let candidates: Vec<std::path::PathBuf> = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/Supplemental/Songti.ttc",
    ]
    .into_iter()
    .map(Into::into)
    .collect();
    #[cfg(target_os = "linux")]
    let candidates: Vec<std::path::PathBuf> = [
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
    ]
    .into_iter()
    .map(Into::into)
    .collect();
    let mut defs = egui::FontDefinitions::default();
    let cjk = candidates
        .into_iter()
        .find_map(|path| std::fs::read(path).ok())
        .map(egui::FontData::from_owned)
        .unwrap_or_else(|| egui::FontData::from_static(include_bytes!("../assets/NotoSansSC.ttf")));
    defs.font_data.insert("DevKit CJK".into(), cjk.into());
    for family in [FontFamily::Proportional, FontFamily::Monospace] {
        defs.families
            .entry(family)
            .or_default()
            .push("DevKit CJK".into());
    }
    ctx.set_fonts(defs);
}

struct Palette {
    page: Color32,
    paper: Color32,
    ink: Color32,
    muted: Color32,
    line: Color32,
    accent: Color32,
    selected: Color32,
    button: Color32,
    warning: Color32,
}

impl Palette {
    fn new(dark: bool) -> Self {
        let rgb = |light: [u8; 3], night: [u8; 3]| {
            let [r, g, b] = if dark { night } else { light };
            Color32::from_rgb(r, g, b)
        };
        Self {
            page: rgb([246, 248, 247], [23, 30, 28]),
            paper: rgb([255, 255, 255], [31, 39, 36]),
            ink: rgb([26, 43, 36], [227, 236, 231]),
            muted: rgb([88, 108, 98], [167, 184, 175]),
            line: rgb([213, 223, 217], [67, 83, 75]),
            accent: rgb([4, 107, 73], [119, 220, 174]),
            selected: rgb([225, 243, 232], [39, 69, 55]),
            button: rgb([7, 107, 74], [14, 105, 73]),
            warning: rgb([146, 82, 13], [250, 184, 111]),
        }
    }
}

pub fn launch(size: [f32; 2], tool: Tool, drafts: [Draft; 3]) -> eframe::Result {
    let mut viewport = egui::ViewportBuilder::default()
        .with_inner_size(size)
        .with_min_inner_size([320.0, 420.0])
        .with_title("DevKit · 开发者工作台");
    if let Ok(icon) = eframe::icon_data::from_png_bytes(LOGO) {
        viewport = viewport.with_icon(icon);
    }
    eframe::run_native(
        "DevKit",
        eframe::NativeOptions {
            viewport,
            ..Default::default()
        },
        Box::new(move |cc| {
            fonts(&cc.egui_ctx);
            let logo = eframe::icon_data::from_png_bytes(LOGO).ok().map(|icon| {
                cc.egui_ctx.load_texture(
                    "DevKit",
                    egui::ColorImage::from_rgba_unmultiplied(
                        [icon.width as usize, icon.height as usize],
                        &icon.rgba,
                    ),
                    Default::default(),
                )
            });
            Ok(Box::new(Workbench { tool, drafts, logo }))
        }),
    )
}

struct Workbench {
    tool: Tool,
    drafts: [Draft; 3],
    logo: Option<egui::TextureHandle>,
}

fn nav_button(ui: &mut Ui, tool: Tool, current: Tool, colors: &Palette, wide: bool) -> bool {
    let selected = tool == current;
    let text = RichText::new(tool.name()).size(15.0).color(if selected {
        colors.accent
    } else {
        colors.ink
    });
    let size = vec2(if wide { ui.available_width() } else { 0.0 }, 34.0);
    ui.add(
        Button::new(text)
            .selected(selected)
            .min_size(size)
            .fill(if selected {
                colors.selected
            } else {
                Color32::TRANSPARENT
            })
            .stroke(Stroke::NONE)
            .corner_radius(7),
    )
    .clicked()
}

fn tools(ui: &mut Ui, current: &mut Tool, colors: &Palette, wide: bool) {
    for tool in Tool::ALL {
        if wide && matches!(tool, Tool::Base64 | Tool::Hash) {
            ui.add_space(14.0);
            let category = if tool == Tool::Hash {
                "安全与标识"
            } else {
                "编码与解析"
            };
            ui.label(RichText::new(category).size(13.0).color(colors.muted));
            ui.add_space(3.0);
        }
        if nav_button(ui, tool, *current, colors, wide) {
            *current = tool;
        }
    }
}

fn editor(ui: &mut Ui, draft: &mut Draft, tool: Tool, output: bool, height: f32, colors: &Palette) {
    let width = ui.available_width();
    let pane = Frame::NONE
        .fill(colors.paper)
        .stroke(Stroke::new(1.0, colors.line))
        .corner_radius(10)
        .inner_margin(14);
    pane.show(ui, |ui| {
        ui.set_width((width - 30.0).max(32.0));
        ui.horizontal(|ui| {
            ui.label(
                RichText::new(if output { "结果" } else { "输入" })
                    .size(16.0)
                    .strong(),
            );
            if output && draft.stale {
                ui.label(RichText::new("上次结果").color(colors.warning));
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if output {
                    if ui
                        .add_enabled(draft.output.is_some(), Button::new("复制结果"))
                        .clicked()
                        && let Some(value) = &draft.output
                    {
                        ui.ctx().copy_text(value.clone());
                    }
                } else if ui.button("填入示例").clicked() {
                    draft.input = tool.sample(draft.option).to_owned();
                    draft.edited();
                }
            });
        });
        ui.add_space(6.0);
        ui.separator();
        ui.add_space(4.0);
        egui::ScrollArea::vertical()
            .id_salt((tool.id(), output, "scroll"))
            .max_height(height)
            .min_scrolled_height(height)
            .auto_shrink([false, false])
            .show(ui, |ui| {
                let mut result = draft.output.as_deref().unwrap_or_default();
                let hint = if output && draft.output.is_some() {
                    "结果为空"
                } else if output {
                    "运行后在此查看结果"
                } else {
                    "输入或粘贴文本"
                };
                let field: &mut dyn egui::TextBuffer = if output {
                    &mut result
                } else {
                    &mut draft.input
                };
                let edit = TextEdit::multiline(field)
                    .id_salt((tool.id(), output))
                    .font(egui::TextStyle::Monospace)
                    .desired_rows(1)
                    .desired_width(f32::INFINITY)
                    .min_size(vec2(0.0, height))
                    .frame(Frame::NONE)
                    .hint_text(hint);
                let response = ui.add(edit);
                response.widget_info(|| {
                    egui::WidgetInfo::labeled(
                        egui::Role::TextInput,
                        true,
                        if output {
                            "结果文本"
                        } else {
                            "输入文本"
                        },
                    )
                });
                if !output && response.changed() {
                    draft.edited();
                }
            });
    });
}

impl eframe::App for Workbench {
    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        let colors = Palette::new(ui.visuals().dark_mode);
        let wide = ui.available_width() >= 760.0;
        ui.visuals_mut().override_text_color = Some(colors.ink);
        ui.visuals_mut().widgets.noninteractive.bg_stroke = Stroke::new(1.0, colors.line);
        ui.spacing_mut().button_padding = vec2(10.0, 5.0);
        egui::Panel::top("header")
            .exact_size(56.0)
            .resizable(false)
            .frame(
                Frame::NONE
                    .fill(colors.paper)
                    .inner_margin(egui::Margin::symmetric(18, 8)),
            )
            .show(ui, |ui| {
                ui.horizontal_centered(|ui| {
                    if let Some(icon) = &self.logo {
                        ui.image((icon.id(), Vec2::splat(32.0)));
                    }
                    ui.label(RichText::new("DevKit").size(22.0).strong());
                    ui.separator();
                    ui.label(RichText::new("开发者工作台").size(15.0).color(colors.muted));
                });
            });
        if wide {
            egui::Panel::left("navigation")
                .resizable(false)
                .exact_size(183.0)
                .frame(Frame::NONE.fill(colors.paper).inner_margin(14))
                .show(ui, |ui| tools(ui, &mut self.tool, &colors, true));
        } else {
            egui::Panel::top("navigation-small")
                .exact_size(50.0)
                .resizable(false)
                .frame(Frame::NONE.fill(colors.paper).inner_margin(8))
                .show(ui, |ui| {
                    ui.horizontal_wrapped(|ui| tools(ui, &mut self.tool, &colors, false));
                });
        }
        let tool = self.tool;
        let draft = &mut self.drafts[tool as usize];
        egui::CentralPanel::default()
            .frame(
                Frame::NONE
                    .fill(colors.page)
                    .inner_margin(if wide { 24 } else { 12 }),
            )
            .show(ui, |ui| {
                ui.heading(RichText::new(tool.name()).size(if wide { 27.0 } else { 22.0 }));
                ui.add_space(8.0);
                ui.horizontal_wrapped(|ui| {
                    for (index, (label, _)) in tool.options().iter().enumerate() {
                        let selected = index == draft.option;
                        if ui
                            .add(
                                Button::new(*label)
                                    .selected(selected)
                                    .min_size(vec2(0.0, 30.0))
                                    .fill(if selected {
                                        colors.selected
                                    } else {
                                        colors.paper
                                    })
                                    .stroke(Stroke::new(
                                        1.0,
                                        if selected { colors.accent } else { colors.line },
                                    )),
                            )
                            .clicked()
                            && !selected
                        {
                            draft.option = index;
                            draft.edited();
                        }
                    }
                    let run = ui.add(
                        Button::new(RichText::new("运行").color(Color32::WHITE).strong())
                            .fill(colors.button)
                            .min_size(vec2(68.0, 32.0)),
                    );
                    let shortcut =
                        egui::KeyboardShortcut::new(egui::Modifiers::COMMAND, egui::Key::Enter);
                    let pressed = ui.input_mut(|input| input.consume_shortcut(&shortcut));
                    if run.on_hover_text("Ctrl / ⌘ + Enter").clicked() || pressed {
                        draft.run(tool);
                    }
                });
                if let Some(error) = &draft.error {
                    ui.add_space(4.0);
                    ui.colored_label(colors.warning, error);
                }
                ui.add_space(12.0);
                let available = ui.available_height();
                if wide {
                    ui.columns(2, |cols| {
                        editor(
                            &mut cols[0],
                            draft,
                            tool,
                            false,
                            (available - 80.0).max(80.0),
                            &colors,
                        );
                        editor(
                            &mut cols[1],
                            draft,
                            tool,
                            true,
                            (available - 80.0).max(80.0),
                            &colors,
                        );
                    });
                } else {
                    egui::ScrollArea::vertical()
                        .id_salt("stack")
                        .show(ui, |ui| {
                            let height = (available / 2.0 - 80.0).clamp(85.0, 350.0);
                            editor(ui, draft, tool, false, height, &colors);
                            ui.add_space(8.0);
                            editor(ui, draft, tool, true, height, &colors);
                        });
                }
            });
    }
}
