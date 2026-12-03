use anyrender::filters::FilterEffect;
use anyrender::recording::{RenderCommand, Scene};
use anyrender::render_to_buffer;
use anyrender_tiny_skia::TinySkiaImageRenderer;
use anyrender_vello_cpu::VelloCpuImageRenderer;
use blitz_dom::DocumentConfig;
use blitz_html::HtmlDocument;
use blitz_paint::paint_scene;
use blitz_traits::net::{NetHandler, NetProvider, Request};
use blitz_traits::shell::{ColorScheme, Viewport};
use data_url::DataUrl;
use std::error::Error;
use std::fs;
use std::io::BufWriter;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

mod text_area;

#[derive(Default)]
struct EmbeddedResources {
    delivered: AtomicUsize,
    failures: Mutex<Vec<String>>,
}

impl NetProvider for EmbeddedResources {
    fn fetch(&self, _: usize, request: Request, handler: Box<dyn NetHandler>) {
        let href = request.url.as_str();
        let decoded = if request.url.scheme() == "data" {
            DataUrl::process(href)
                .map_err(|error| error.to_string())
                .and_then(|data| data.decode_to_vec().map_err(|error| error.to_string()))
                .map(|(bytes, _)| bytes)
        } else {
            Err(format!("resource was not inlined: {href}"))
        };
        match decoded {
            Ok(bytes) => handler.bytes(href.to_owned(), bytes.into()),
            Err(error) => {
                self.failures.lock().unwrap().push(error.clone());
                handler.error(href.to_owned(), error);
            }
        }
        self.delivered.fetch_add(1, Ordering::Relaxed);
    }
}

fn uses_color_filters(document: &mut HtmlDocument, width: u32, height: u32) -> bool {
    // Inspect the visible paint commands after the cascade, including pseudo-elements.
    // Render the original shapes afterwards: Scene records shape primitives as paths.
    let mut probe = Scene::new();
    paint_scene(&mut probe, document, 1.0, width, height, 0, 0);
    probe.commands.iter().any(|command| {
        let RenderCommand::PushLayer(layer) = command else {
            return false;
        };
        layer.filter.as_ref().is_some_and(|filter| {
            filter.nodes().iter().any(|node| {
                matches!(
                    node.effect,
                    FilterEffect::ColorMatrix(_) | FilterEffect::ComponentTransfer(_)
                )
            })
        })
    })
}

fn render(document: &mut HtmlDocument, width: u32, height: u32) -> (&'static str, Vec<u8>) {
    if uses_color_filters(document, width, height) {
        (
            "Tiny-Skia",
            render_to_buffer::<TinySkiaImageRenderer, _>(
                |scene| paint_scene(scene, document, 1.0, width, height, 0, 0),
                width,
                height,
            ),
        )
    } else {
        (
            "Vello CPU",
            render_to_buffer::<VelloCpuImageRenderer, _>(
                |scene| paint_scene(scene, document, 1.0, width, height, 0, 0),
                width,
                height,
            ),
        )
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [input, width, height, theme, output, selectors @ ..] = args.as_slice() else {
        return Err("Usage: devkit-ui-render-check INPUT.html WIDTH HEIGHT light|dark OUTPUT.png [CSS_SELECTOR ...]".into());
    };
    let width: u32 = width.parse()?;
    let height: u32 = height.parse()?;
    if width == 0 || height == 0 || width as u64 * height as u64 > 16_777_216 {
        return Err("Viewport requires between 1 and 16777216 pixels".into());
    }
    let scheme = match theme.as_str() {
        "light" => ColorScheme::Light,
        "dark" => ColorScheme::Dark,
        _ => return Err("Theme must be light or dark".into()),
    };
    let html = fs::read_to_string(input)?;
    // The original sheets use :has() to size the workspace, among other selectors.
    stylo_static_prefs::set_pref!("layout.css.has-selector.enabled", true);
    stylo_static_prefs::set_pref!("layout.css.container-queries.enabled", true);
    let embedded = Arc::new(EmbeddedResources::default());
    let mut config = DocumentConfig {
        base_url: Some("https://snapshot.invalid/".to_owned()),
        net_provider: Some(embedded.clone()),
        viewport: Some(Viewport::new(width, height, 1.0, scheme)),
        ..Default::default()
    };
    text_area::configure(&mut config);
    let mut document = HtmlDocument::from_html(&html, config);

    // A synchronous provider can queue a second resource while the DOM consumes the first.
    let mut settled = false;
    for _ in 0..64 {
        let count = embedded.delivered.load(Ordering::Relaxed);
        document.resolve(0.0);
        if embedded.delivered.load(Ordering::Relaxed) == count
            && !document.has_pending_critical_resources()
            && !text_area::fit(&mut document)
        {
            settled = true;
            break;
        }
    }
    if !settled {
        return Err("Embedded resources or text area layout did not settle".into());
    }
    {
        let failures = embedded.failures.lock().unwrap();
        if !failures.is_empty() {
            return Err(failures.join("\n").into());
        }
    }
    for selector in selectors {
        let nodes = document
            .query_selector_all(selector)
            .map_err(|_| format!("Invalid selector: {selector}"))?;
        if nodes.is_empty() {
            println!("{selector}\tmissing");
        }
        for (index, node) in nodes.into_iter().enumerate() {
            if let Some(rect) = document.get_client_bounding_rect(node) {
                println!(
                    "{selector}\t{index}\t{}\t{}\t{}\t{}",
                    rect.x, rect.y, rect.width, rect.height
                );
            }
        }
    }
    let (backend, rgba) = render(&mut document, width, height);
    let mut png = png::Encoder::new(BufWriter::new(fs::File::create(output)?), width, height);
    png.set_color(png::ColorType::Rgba);
    png.set_depth(png::BitDepth::Eight);
    let mut writer = png.write_header()?;
    writer.write_image_data(&rgba)?;
    writer.finish()?;
    println!(
        "Rendered {width}×{height} at DPR 1, {theme}, {backend}, {} embedded resource requests",
        embedded.delivered.load(Ordering::Relaxed)
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_text_area_follows_its_displayed_text_and_keeps_the_editable_value() {
        let html = r#"<!doctype html><style>
            body { margin: 0; background: white }
            textarea { display: block; box-sizing: border-box; width: 120px;
                       padding: 3px; border: 1px solid black; font: 16px/20px monospace;
                       color: blue; min-height: 32px; max-height: 80px }
            textarea::placeholder { color: red }
            #fixed { height: 40px }
        </style>
        <textarea id="edit" class="text-control-embedded" rows="5"
            placeholder="First line&#10;Second line"></textarea>
        <textarea id="fixed" class="text-control" rows="5"></textarea>
        <textarea id="standard" rows="2"></textarea>"#;
        let mut config = DocumentConfig {
            viewport: Some(Viewport::new(180, 200, 1.0, ColorScheme::Light)),
            ..Default::default()
        };
        text_area::configure(&mut config);
        let mut document = HtmlDocument::from_html(html, config);
        let edit = document.query_selector("#edit").unwrap().unwrap();
        let fixed = document.query_selector("#fixed").unwrap().unwrap();
        let standard = document.query_selector("#standard").unwrap().unwrap();
        for (i, (text, expected_height)) in [
            ("", 48.0),
            ("typed", 32.0),
            ("中文\n2\n3\n4\n5", 80.0),
            ("", 48.0),
        ]
        .into_iter()
        .enumerate()
        {
            document.resolve(0.0);
            if i > 0 {
                document.with_text_input(edit, |mut driver| {
                    driver.select_all();
                    driver.insert_or_replace_selection(text);
                    driver.refresh_layout();
                });
            }
            if text_area::fit(&mut document) {
                document.resolve(0.0);
            }
            assert!(!text_area::fit(&mut document));
            assert_eq!(
                document.get_client_bounding_rect(edit).unwrap().height,
                expected_height
            );
            assert_eq!(
                document.get_client_bounding_rect(fixed).unwrap().height,
                40.0
            );
            assert_eq!(
                document.get_client_bounding_rect(standard).unwrap().height,
                48.0
            );
            let input = document
                .get_node(edit)
                .unwrap()
                .element_data()
                .unwrap()
                .text_input_data()
                .unwrap();
            assert_eq!(input.editor.raw_text(), text);
            let (_, pixels) = render(&mut document, 180, 200);
            let area = &pixels[..180 * expected_height as usize * 4];
            let (colors, _) = area.as_chunks::<4>();
            let red = colors.iter().any(|p| p[0] > 160 && p[2] < 100);
            let blue = colors.iter().any(|p| p[2] > 160 && p[0] < 100);
            assert_eq!((red, blue), (text.is_empty(), !text.is_empty()));
        }
    }

    #[test]
    fn wrapping_at_a_new_width_resizes_the_control_in_css_pixels() {
        let mut config = DocumentConfig {
            viewport: Some(Viewport::new(400, 400, 2.0, ColorScheme::Light)),
            ..Default::default()
        };
        text_area::configure(&mut config);
        let mut document = HtmlDocument::from_html(
            r#"<style>textarea { box-sizing: content-box; width: 160px; font: 14px/20px monospace;
                padding: 3px; border: 1px solid }</style>
                <textarea class="text-control" placeholder="first second third"></textarea>"#,
            config,
        );
        let id = document.query_selector("textarea").unwrap().unwrap();
        for (width, expected) in [("160px", 28.0), ("60px", 68.0), ("160px", 28.0)] {
            document.set_style_property(id, "width", width);
            document.resolve(0.0);
            if text_area::fit(&mut document) {
                document.resolve(0.0);
            }
            assert_eq!(
                document.get_client_bounding_rect(id).unwrap().height,
                expected
            );
        }
    }

    #[test]
    fn visible_css_filter_chain_applies_to_the_element_colour() {
        for (class, expected_backend, expected_rgb) in [
            ("", "Vello CPU", [255, 0, 0]),
            ("filtered", "Tiny-Skia", [0, 128, 128]),
        ] {
            // An unrelated class and arbitrary solid colours exercise the engine independently
            // of DevKit's theme, background image and captured homepage.
            let html = format!(
                r#"<!doctype html><style>
                body {{ margin: 0; background: black }}
                div {{ width: 24px; height: 24px; background: red }}
                .filtered {{ filter: invert(1) opacity(.5) }}
            </style><div class="{class}"></div>"#
            );
            let mut document = HtmlDocument::from_html(
                &html,
                DocumentConfig {
                    viewport: Some(Viewport::new(32, 32, 1.0, ColorScheme::Light)),
                    ..Default::default()
                },
            );
            document.resolve(0.0);
            let (backend, rgba) = render(&mut document, 32, 32);
            assert_eq!(backend, expected_backend);
            let pixel = &rgba[(12 * 32 + 12) * 4..][..4];
            for (channel, target) in pixel.iter().zip(expected_rgb) {
                assert!(channel.abs_diff(target) <= 1, "{backend}: {pixel:?}");
            }
            assert_eq!(pixel[3], 255);
            assert_eq!(&rgba[(28 * 32 + 28) * 4..][..4], &[0, 0, 0, 255]);
        }
    }
}
