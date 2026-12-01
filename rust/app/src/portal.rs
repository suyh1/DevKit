use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::Response;
use serde::Deserialize;

use crate::original::{Original, ROOT};

pub const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    file: String,
    #[serde(default)]
    assets: Vec<String>,
    #[serde(default)]
    css: Vec<String>,
    #[serde(default)]
    imports: Vec<String>,
    #[serde(default)]
    dynamic_imports: Vec<String>,
}

pub struct Assets {
    dist: PathBuf,
    files: HashSet<String>,
}

type Portal = Option<Arc<Assets>>;

impl Assets {
    pub async fn load(original: &Original) -> Portal {
        if std::env::var("RUST_ANYTHING_UNIT_PORTAL").as_deref() == Ok("original")
            || !original.serves_public_portal().await
        {
            return None;
        }
        let dist = tokio::fs::canonicalize(Path::new(ROOT).join("dist"))
            .await
            .ok()?;
        let manifest = tokio::fs::read(dist.join(".vite/manifest.json"))
            .await
            .ok()?;
        Some(Arc::new(Self {
            files: public_files(&manifest)?,
            dist,
        }))
    }

    async fn answer(&self, method: &Method, path: &str) -> Option<Response> {
        if path.starts_with("/api/") {
            // The Node host dispatches on WHATWG URL.pathname before decoding. Encoded
            // names stay encoded; dot segments can move a request outside the API.
            let url = reqwest::Url::parse(&format!("http://localhost{path}")).ok()?;
            let api = url.path().strip_prefix("/api/")?;
            let (status, json) = if *method == Method::GET
                && matches!(api, "projects/session" | "sharing/session")
            {
                (StatusCode::OK, r#"{"authenticated":false,"role":"viewer"}"#)
            } else {
                (
                    StatusCode::UNAUTHORIZED,
                    r#"{"error":"请先登录共享工作台。"}"#,
                )
            };
            return Some(response(
                method,
                status,
                "application/json; charset=utf-8",
                json.as_bytes().to_vec(),
            ));
        }
        let file = if path == "/" {
            "portal.html"
        } else {
            let name = path.strip_prefix('/')?;
            if !simple_path(name) || name.starts_with("api/") || name.starts_with("mock/") {
                return None;
            }
            if !self.files.contains(name) {
                return Some(response(
                    method,
                    StatusCode::NOT_FOUND,
                    "application/json; charset=utf-8",
                    r#"{"error":"这里只提供共享工作台。"}"#.as_bytes().to_vec(),
                ));
            }
            // Only ordinary files in the build's assets directory are handled natively.
            if !name.starts_with("assets/") {
                return None;
            }
            name
        };
        let absolute = tokio::fs::canonicalize(self.dist.join(file)).await.ok()?;
        if !absolute.starts_with(&self.dist) {
            return None;
        }
        let bytes = tokio::fs::read(absolute).await.ok()?;
        Some(response(method, StatusCode::OK, mime(file), bytes))
    }
}

fn public_files(manifest: &[u8]) -> Option<HashSet<String>> {
    let entries: HashMap<String, Entry> = serde_json::from_slice(manifest).ok()?;
    let mut pending = vec![entries.get("portal.html")?];
    let mut files = HashSet::new();
    while let Some(entry) = pending.pop() {
        if !files.insert(entry.file.clone()) {
            continue;
        }
        files.extend(entry.css.iter().chain(&entry.assets).cloned());
        pending.extend(
            entry
                .imports
                .iter()
                .chain(&entry.dynamic_imports)
                .rev()
                .filter_map(|key| entries.get(key)),
        );
    }
    files.remove("portal.html");
    Some(files)
}

fn simple_path(path: &str) -> bool {
    path.split('/').all(|part| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    })
}

// Let the session owner handle every possible project token, including expiration.
// Other browser cookies have no effect on the project's anonymous response.
fn public_read(request: &Request) -> bool {
    if !matches!(*request.method(), Method::GET | Method::HEAD)
        || request.uri().scheme().is_some()
        || request.uri().authority().is_some()
        || request
            .headers()
            .get_all(header::COOKIE)
            .iter()
            .any(|value| {
                value
                    .to_str()
                    .ok()
                    .is_none_or(|cookie| cookie.contains("devkit_project_session="))
            })
    {
        return false;
    }
    let mut hosts = request.headers().get_all(header::HOST).iter();
    let Some(host) = hosts.next().and_then(|h| h.to_str().ok()) else {
        return false;
    };
    if hosts.next().is_some() {
        return false;
    }
    let name = if let Some((name, port)) = host.split_once(':') {
        // WHATWG canonicalizes explicit :80 and leading zeros, which the original rejects.
        let Ok(number) = port.parse::<u16>() else {
            return false;
        };
        if number == 80 || number.to_string() != port {
            return false;
        }
        name
    } else {
        host
    };
    matches!(name, "127.0.0.1" | "localhost")
}

fn mime(file: &str) -> &'static str {
    match Path::new(file).extension().and_then(|s| s.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        _ => "application/octet-stream",
    }
}

pub(crate) fn response(
    method: &Method,
    status: StatusCode,
    kind: &'static str,
    bytes: Vec<u8>,
) -> Response {
    // Node's writeHead/end does not declare a Content-Length, even for HEAD.
    let chunk = (*method != Method::HEAD).then_some(Ok::<_, std::io::Error>(bytes));
    let body = Body::from_stream(futures_util::stream::iter(chunk));
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, kind)
        .header(header::CONTENT_SECURITY_POLICY, CSP)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::REFERRER_POLICY, "no-referrer")
        .header(header::X_FRAME_OPTIONS, "DENY")
        .body(body)
        .expect("static portal response headers")
}

pub async fn serve(State(portal): State<Portal>, request: Request, next: Next) -> Response {
    if let Some(portal) = portal
        && public_read(&request)
        && let Some(answer) = portal.answer(request.method(), request.uri().path()).await
    {
        return answer;
    }
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_files_start_at_the_portal_and_follow_its_imports_once() {
        let manifest = br#"{
            "portal.html":{"file":"portal.html","imports":["s"],"assets":["logo.svg"]},
            "s":{"file":"assets/s.js","css":["assets/s.css"],"dynamicImports":["d"]},
            "d":{"file":"assets/d.js","imports":["s","missing"]},
            "index.html":{"file":"assets/private.js"}
        }"#;
        let files = public_files(manifest).unwrap();
        assert_eq!(
            files,
            ["assets/s.js", "assets/d.js", "assets/s.css", "logo.svg"]
                .into_iter()
                .map(str::to_owned)
                .collect()
        );
        assert!(public_files(b"{}").is_none());
    }

    #[test]
    fn subset_excludes_noncanonical_paths_and_authorities() {
        for name in [
            "../file",
            "assets/../file",
            "./file",
            "/file",
            "assets//file",
            "x%2Fy",
            "a\\b",
            "C:/file",
        ] {
            assert!(!simple_path(name), "{name}");
        }
        for host in [
            "example.invalid",
            "LOCALHOST",
            "127.0.0.1:80",
            "localhost:01",
            "127.1",
            "[::1]",
            "localhost:99999",
        ] {
            let req = Request::builder()
                .uri("/")
                .header("host", host)
                .body(Body::empty())
                .unwrap();
            assert!(!public_read(&req), "{host}");
        }
        for req in [
            Request::builder().uri("/"),
            Request::builder()
                .uri("/")
                .header("host", "localhost")
                .header("cookie", "theme=dark")
                .header("cookie", "devkit_project_session=unknown"),
            Request::builder()
                .uri("/")
                .header("host", "localhost")
                .header("host", "unknown"),
            Request::builder()
                .uri("http://unknown/")
                .header("host", "localhost"),
            Request::builder()
                .method("POST")
                .uri("/")
                .header("host", "localhost"),
        ] {
            assert!(!public_read(&req.body(Body::empty()).unwrap()));
        }
        for (method, host) in [("HEAD", "localhost:8765"), ("GET", "127.0.0.1")] {
            assert!(public_read(
                &Request::builder()
                    .method(method)
                    .uri("/?v=1")
                    .header("host", host)
                    .body(Body::empty())
                    .unwrap()
            ));
        }
    }
}
