use crate::model::{Draft, PAGE_BYTES, Tool, page_range};
use eframe::egui::{
    self, Align, Button, Color32, FontFamily, Frame, Layout, RichText, Stroke, TextEdit, Ui, vec2,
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
    button_ink: Color32,
    success: Color32,
    warning: Color32,
}

impl Palette {
    fn new(dark: bool) -> Self {
        let rgb = |light: [u8; 3], night: [u8; 3]| {
            let [r, g, b] = if dark { night } else { light };
            Color32::from_rgb(r, g, b)
        };
        Self {
            page: rgb([238, 242, 246], [22, 29, 40]),
            paper: rgb([255, 255, 255], [32, 42, 56]),
            ink: rgb([32, 51, 78], [237, 242, 251]),
            muted: rgb([82, 101, 125], [185, 198, 217]),
            line: rgb([209, 220, 232], [57, 71, 93]),
            accent: rgb([54, 95, 174], [180, 202, 255]),
            selected: rgb([233, 240, 253], [48, 63, 90]),
            button_ink: rgb([255, 255, 255], [23, 29, 48]),
            success: rgb([40, 119, 70], [138, 197, 160]),
            warning: rgb([148, 98, 13], [226, 187, 127]),
        }
    }
}

pub fn launch(
    size: [f32; 2],
    theme: egui::ThemePreference,
    tool: Tool,
    drafts: [Draft; 3],
) -> eframe::Result {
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
            cc.egui_ctx.set_theme(theme);
            Ok(Box::new(Workbench { tool, drafts }))
        }),
    )
}

struct Workbench {
    tool: Tool,
    drafts: [Draft; 3],
}

#[cfg(test)]
#[path = "interaction_tests.rs"]
mod interaction_tests;

fn brand(ui: &mut Ui, colors: &Palette, subtitle: bool) {
    let (rect, _) = ui.allocate_exact_size(vec2(32.0, 32.0), egui::Sense::hover());
    ui.painter().rect_filled(rect, 8, colors.accent);
    let at = |x, y| rect.min + vec2(x, y);
    let pen = Stroke::new(1.8, colors.button_ink);
    for (a, b) in [
        (at(11., 12.), at(7., 16.)),
        (at(7., 16.), at(11., 20.)),
        (at(18., 9.), at(14., 23.)),
        (at(21., 12.), at(25., 16.)),
        (at(25., 16.), at(21., 20.)),
    ] {
        ui.painter().line_segment([a, b], pen);
    }
    ui.vertical(|ui| {
        ui.spacing_mut().item_spacing.y = 0.0;
        ui.label(
            RichText::new("DevKit.")
                .size(18.0)
                .strong()
                .color(colors.ink),
        );
        if subtitle {
            ui.label(
                RichText::new("本地开发工作台")
                    .size(12.0)
                    .color(colors.muted),
            );
        }
    });
}

fn theme_menu(ui: &mut Ui, colors: &Palette) {
    let current = ui.ctx().options(|v| v.theme_preference);
    let choices = [
        (egui::ThemePreference::System, "跟随系统"),
        (egui::ThemePreference::Light, "浅色"),
        (egui::ThemePreference::Dark, "深色"),
    ];
    let label = choices
        .iter()
        .find(|(v, _)| *v == current)
        .map(|(_, s)| *s)
        .unwrap_or("跟随系统");
    egui::ComboBox::from_id_salt("theme")
        .width(86.0)
        .selected_text(RichText::new(label).color(colors.muted))
        .show_ui(ui, |ui| {
            for (value, name) in choices {
                if ui.selectable_label(value == current, name).clicked() {
                    ui.ctx().set_theme(value);
                }
            }
        })
        .response
        .on_hover_text("界面主题");
}

fn focus_ring(ui: &Ui, response: &egui::Response, colors: &Palette) {
    if response.has_focus() {
        ui.painter().rect_stroke(
            response.rect,
            6,
            Stroke::new(2.0, colors.accent),
            egui::StrokeKind::Inside,
        );
    }
}

fn action_button(ui: &mut Ui, label: &str, enabled: bool, colors: &Palette) -> egui::Response {
    let button = Button::new(RichText::new(label).size(13.0).color(colors.accent)).frame(false);
    let response = ui.add_enabled(enabled, button);
    focus_ring(ui, &response, colors);
    response
}

fn modes(ui: &mut Ui, tool: Tool, draft: &mut Draft, colors: &Palette) {
    Frame::NONE
        .fill(colors.selected)
        .stroke(Stroke::new(1.0, colors.line))
        .corner_radius(9)
        .inner_margin(3)
        .show(ui, |ui| {
            ui.horizontal(|ui| {
                ui.spacing_mut().item_spacing.x = 2.0;
                for (index, (label, _)) in tool.options().iter().enumerate() {
                    let selected = index == draft.option;
                    let text = RichText::new(*label).size(13.0).color(if selected {
                        colors.accent
                    } else {
                        colors.muted
                    });
                    let response = ui.add(
                        Button::new(text)
                            .selected(selected)
                            .min_size(vec2(0.0, 27.0))
                            .fill(if selected {
                                colors.paper
                            } else {
                                Color32::TRANSPARENT
                            })
                            .corner_radius(6)
                            .stroke(Stroke::NONE),
                    );
                    focus_ring(ui, &response, colors);
                    if response.clicked() && !selected {
                        draft.option = index;
                        draft.edited();
                    }
                }
            });
        });
}

fn nav_button(ui: &mut Ui, tool: Tool, current: Tool, colors: &Palette, wide: bool) -> bool {
    let selected = tool == current;
    let text = RichText::new(tool.name()).size(15.0).color(if selected {
        colors.accent
    } else {
        colors.ink
    });
    let size = vec2(if wide { ui.available_width() } else { 0.0 }, 34.0);
    let response = ui.add(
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
    );
    focus_ring(ui, &response, colors);
    response.clicked()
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
            let title = match (tool, output) {
                (Tool::Hash, false) => "待计算摘要的文本",
                (Tool::Hash, true) => "消息摘要",
                (_, false) => "输入文本",
                (_, true) => "转换结果",
            };
            ui.label(RichText::new(title).size(16.0).strong());
            if output && draft.stale {
                ui.label(RichText::new("上次结果").color(colors.warning));
            }
            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                if output {
                    if action_button(
                        ui,
                        if tool == Tool::Hash {
                            "复制摘要"
                        } else {
                            "复制全文"
                        },
                        draft.output.is_some(),
                        colors,
                    )
                    .clicked()
                        && let Some(value) = &draft.output
                    {
                        ui.ctx().copy_text(value.clone());
                    }
                } else if action_button(ui, "填入示例", true, colors).clicked() {
                    draft.input = tool.sample(draft.option).to_owned();
                    draft.input_page = 0;
                    draft.edited();
                }
            });
        });
        ui.add_space(6.0);
        ui.separator();
        ui.add_space(4.0);
        let text = if output {
            draft.output.as_deref().unwrap_or_default()
        } else {
            &draft.input
        };
        let pages = text.len().div_ceil(PAGE_BYTES).max(1);
        let page = if output {
            &mut draft.output_page
        } else {
            &mut draft.input_page
        };
        *page = (*page).min(pages - 1);
        if pages > 1 {
            ui.horizontal_wrapped(|ui| {
                if ui.add_enabled(*page > 0, Button::new("上一页")).clicked() {
                    *page -= 1;
                }
                ui.label(format!("{} / {pages} 页", *page + 1));
                if ui
                    .add_enabled(*page + 1 < pages, Button::new("下一页"))
                    .clicked()
                {
                    *page += 1;
                }
            });
        }
        let page = *page;
        let range = page_range(text, page);
        let hash_result = output && tool == Tool::Hash && draft.output.is_some() && !draft.stale;
        if hash_result {
            ui.colored_label(
                colors.muted,
                format!("{} · HEX", tool.options()[draft.option].1),
            );
        }
        let height = (height - 23.0 - if pages > 1 { 32.0 } else { 0.0 }).max(48.0);
        let height = if hash_result {
            height.min(74.0)
        } else {
            height
        };
        egui::ScrollArea::vertical()
            .id_salt((tool.id(), output, page, "scroll"))
            .max_height(height)
            .min_scrolled_height(height)
            .auto_shrink([false, false])
            .show(ui, |ui| {
                let mut result: &str;
                let mut page_input = String::new();
                let hint = if output && draft.output.is_some() {
                    "结果为空"
                } else if output {
                    "运行后在此查看结果"
                } else {
                    "输入或粘贴文本"
                };
                let field: &mut dyn egui::TextBuffer = if output {
                    result = &draft.output.as_deref().unwrap_or_default()[range.clone()];
                    &mut result
                } else if pages > 1 {
                    page_input.push_str(&draft.input[range.clone()]);
                    &mut page_input
                } else {
                    &mut draft.input
                };
                let edit = TextEdit::multiline(field)
                    .id(egui::Id::unique(("editor", tool.id(), output, page)))
                    .font(egui::TextStyle::Monospace)
                    .desired_rows(1)
                    .desired_width(f32::INFINITY)
                    .min_size(vec2(0.0, height))
                    .frame(Frame::NONE)
                    .hint_text(hint);
                let response = ui.add(edit);
                focus_ring(ui, &response, colors);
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
                    if pages > 1 {
                        draft.input.replace_range(range, &page_input);
                    }
                    draft.edited();
                }
            });
        if hash_result {
            ui.separator();
            ui.label("核对已有值");
            ui.add(
                TextEdit::singleline(&mut draft.expected)
                    .hint_text("粘贴已有值进行核对")
                    .frame(
                        Frame::NONE
                            .fill(colors.page)
                            .stroke(Stroke::new(1.0, colors.line))
                            .corner_radius(6)
                            .inner_margin(6),
                    )
                    .desired_width(f32::INFINITY),
            );
            let expected = draft.expected.trim();
            if !expected.is_empty() {
                let equal = draft
                    .output
                    .as_deref()
                    .is_some_and(|v| v.eq_ignore_ascii_case(expected));
                ui.colored_label(
                    if equal {
                        colors.success
                    } else {
                        colors.warning
                    },
                    if equal {
                        "完全一致"
                    } else {
                        "值不一致"
                    },
                );
            }
        }
        ui.separator();
        let counts = if output {
            format!("{} 字符", draft.output_units)
        } else {
            format!(
                "{} 行 · {} 字符",
                draft.input_newlines + 1,
                draft.input_units
            )
        };
        ui.label(RichText::new(counts).small().color(colors.muted));
    });
}

impl eframe::App for Workbench {
    fn ui(&mut self, ui: &mut Ui, _: &mut eframe::Frame) {
        self.draw(ui);
    }
}

impl Workbench {
    fn draw(&mut self, ui: &mut Ui) {
        let colors = Palette::new(ui.visuals().dark_mode);
        let wide = ui.available_width() >= 760.0;
        ui.visuals_mut().override_text_color = Some(colors.ink);
        ui.visuals_mut().widgets.noninteractive.bg_stroke = Stroke::new(1.0, colors.line);
        ui.spacing_mut().button_padding = vec2(10.0, 5.0);
        ui.painter().rect_filled(ui.max_rect(), 0, colors.page);
        let floating = Frame::NONE
            .fill(colors.paper)
            .stroke(Stroke::new(1.0, colors.line))
            .corner_radius(11)
            .outer_margin(8);
        if wide {
            egui::Panel::left("navigation")
                .exact_size(212.0)
                .resizable(false)
                .show_separator_line(false)
                .frame(floating.inner_margin(14))
                .show(ui, |ui| {
                    ui.horizontal(|ui| brand(ui, &colors, true));
                    ui.add_space(16.0);
                    ui.separator();
                    tools(ui, &mut self.tool, &colors, true);
                });
        }
        egui::Panel::top("header")
            .exact_size(63.0)
            .resizable(false)
            .show_separator_line(false)
            .frame(floating.inner_margin(egui::Margin::symmetric(13, 5)))
            .show(ui, |ui| {
                ui.horizontal_centered(|ui| {
                    if wide {
                        ui.label(RichText::new("工作台").color(colors.muted));
                        ui.label(RichText::new("/").color(colors.muted));
                        ui.label(
                            RichText::new(if self.tool == Tool::Hash {
                                "安全与标识"
                            } else {
                                "编码与解析"
                            })
                            .strong(),
                        );
                    } else {
                        brand(ui, &colors, false);
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        theme_menu(ui, &colors)
                    });
                });
            });
        if !wide {
            egui::Panel::top("navigation-small")
                .exact_size(40.0)
                .resizable(false)
                .show_separator_line(false)
                .frame(
                    Frame::NONE
                        .fill(colors.page)
                        .inner_margin(egui::Margin::symmetric(8, 0)),
                )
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
                ui.heading(RichText::new(tool.name()).size(if wide { 23.0 } else { 21.0 }));
                ui.add_space(8.0);
                ui.label(
                    RichText::new(if tool == Tool::Hash {
                        "算法"
                    } else {
                        "模式"
                    })
                    .small()
                    .color(colors.muted),
                );
                ui.horizontal_wrapped(|ui| {
                    modes(ui, tool, draft, &colors);
                    let action = if tool == Tool::Hash {
                        "计算摘要"
                    } else if draft.option == 0 {
                        "编码文本"
                    } else {
                        "解码文本"
                    };
                    let command = if cfg!(target_os = "macos") {
                        "⌘ ↵"
                    } else {
                        "Ctrl ↵"
                    };
                    let label = if wide {
                        format!("{action}    {command}")
                    } else {
                        action.into()
                    };
                    let run = ui.add(
                        Button::new(RichText::new(label).color(colors.button_ink).strong())
                            .fill(colors.accent)
                            .min_size(vec2(68.0, 32.0)),
                    );
                    let shortcut =
                        egui::KeyboardShortcut::new(egui::Modifiers::COMMAND, egui::Key::Enter);
                    let pressed = ui.input_mut(|input| input.consume_shortcut(&shortcut));
                    focus_ring(ui, &run, &colors);
                    if run.on_hover_text("Ctrl / ⌘ + Enter").clicked() || pressed {
                        draft.run(tool);
                    }
                });
                if let Some(error) = &draft.error {
                    ui.add_space(4.0);
                    ui.colored_label(colors.warning, error);
                } else if draft.output.is_some() {
                    ui.add_space(4.0);
                    if draft.stale {
                        ui.colored_label(colors.warning, "输入已更改 · 待重新运行");
                    } else {
                        ui.colored_label(
                            colors.success,
                            format!("已完成 · {} ms", draft.elapsed.as_millis()),
                        );
                    }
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
