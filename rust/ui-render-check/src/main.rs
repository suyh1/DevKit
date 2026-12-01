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
    let mut document = HtmlDocument::from_html(
        &html,
        DocumentConfig {
            base_url: Some("https://snapshot.invalid/".to_owned()),
            net_provider: Some(embedded.clone()),
            viewport: Some(Viewport::new(width, height, 1.0, scheme)),
            ..Default::default()
        },
    );

    // A synchronous provider can queue a second resource while the DOM consumes the first.
    let mut settled = false;
    for _ in 0..64 {
        let count = embedded.delivered.load(Ordering::Relaxed);
        document.resolve(0.0);
        if embedded.delivered.load(Ordering::Relaxed) == count
            && !document.has_pending_critical_resources()
        {
            settled = true;
            break;
        }
    }
    if !settled {
        return Err("Embedded resource loading did not settle".into());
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
