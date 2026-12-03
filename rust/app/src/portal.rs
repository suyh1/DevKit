use std::borrow::Cow;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::body::{Body, Bytes};
use axum::extract::{Request, State};
use axum::http::{Method, StatusCode, header};
use axum::middleware::Next;
use axum::response::Response;
use devkit_browser_assets::{content_type, public_files};
use percent_encoding::percent_decode_str;
use tokio::io::AsyncRead;
use tokio_util::io::ReaderStream;

use crate::original::{Original, ROOT};

pub const CSP: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const ASSET_CHUNK_SIZE: usize = 64 * 1024;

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
        Self::open(&Path::new(ROOT).join("dist")).await.ok()
    }

    pub async fn open(directory: &Path) -> std::io::Result<Arc<Self>> {
        let dist = tokio::fs::canonicalize(directory).await?;
        let manifest = tokio::fs::read(dist.join(".vite/manifest.json")).await?;
        let files = public_files(&manifest, "portal.html")
            .map_err(|message| std::io::Error::new(std::io::ErrorKind::InvalidData, message))?;
        let page = tokio::fs::canonicalize(dist.join("portal.html")).await?;
        if !page.starts_with(&dist) || !tokio::fs::metadata(page).await?.is_file() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "共享网页入口无效。",
            ));
        }
        Ok(Arc::new(Self {
            files: files.into_iter().collect(),
            dist,
        }))
    }

    async fn answer_read(&self, method: &Method, path: &str) -> Option<Response> {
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
            let name = static_name(path)?;
            if !simple_path(&name) || name.starts_with("api/") || name.starts_with("mock/") {
                return None;
            }
            let Some(file) = self.files.get(name.as_ref()) else {
                return Some(response(
                    method,
                    StatusCode::NOT_FOUND,
                    "application/json; charset=utf-8",
                    r#"{"error":"这里只提供共享工作台。"}"#.as_bytes().to_vec(),
                ));
            };
            // Only ordinary files in the build's assets directory are handled natively.
            if !file.starts_with("assets/") {
                return None;
            }
            file.as_str()
        };
        let absolute = tokio::fs::canonicalize(self.dist.join(file)).await.ok()?;
        if !absolute.starts_with(&self.dist)
            || !tokio::fs::metadata(&absolute).await.ok()?.is_file()
        {
            return None;
        }
        // Open for read even on HEAD: a missing/unreadable build artifact must
        // still fall through before we commit a 200 or any response headers.
        let handle = tokio::fs::File::open(absolute).await.ok()?;
        let kind = content_type(
            Path::new(file)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or(""),
        );
        Some(response_with_body(
            StatusCode::OK,
            kind,
            asset_body(method, handle),
        ))
    }
}

fn asset_body(method: &Method, file: impl AsyncRead + Send + 'static) -> Body {
    if *method == Method::HEAD {
        // Keep length unspecified, just like Node's writeHead/end(undefined).
        Body::from_stream(futures_util::stream::empty::<std::io::Result<Bytes>>())
    } else {
        Body::from_stream(ReaderStream::with_capacity(file, ASSET_CHUNK_SIZE))
    }
}

fn static_name(path: &str) -> Option<Cow<'_, str>> {
    let name = path.strip_prefix('/')?;
    // The host decodes only after API/mock dispatch. Adopt encoded basenames
    // under the literal assets prefix, never encoded directory boundaries.
    if let Some(leaf) = name.strip_prefix("assets/").filter(|s| s.contains('%')) {
        let leaf = percent_decode_str(leaf).decode_utf8().ok()?;
        if leaf.contains('/') {
            return None;
        }
        return Some(Cow::Owned(format!("assets/{leaf}")));
    }
    Some(Cow::Borrowed(name))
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

// The host checks mock routes before Origin, then handles login and logout before
// the anonymous API guard. Never consume a request that needs those managers.
fn anonymous_write(request: &Request) -> Option<Response> {
    let method = request.method();
    if !matches!(
        *method,
        Method::POST | Method::PUT | Method::PATCH | Method::DELETE | Method::OPTIONS
    ) {
        return None;
    }
    let host = request.headers().get(header::HOST)?.to_str().ok()?;
    let origin = format!("http://{host}");
    let base = reqwest::Url::parse(&origin).ok()?;
    let url = base.join(request.uri().path_and_query()?.as_str()).ok()?;
    if url.origin() != base.origin() || url.path().starts_with("/mock/") {
        return None;
    }
    let mut origins = request.headers().get_all(header::ORIGIN).iter();
    let first = origins.next();
    if origins.next().is_some() {
        return None;
    }
    let (status, json) = if first.is_none_or(|value| value.as_bytes() != origin.as_bytes()) {
        (StatusCode::FORBIDDEN, r#"{"error":"拒绝跨来源操作。"}"#)
    } else if *method == Method::POST
        && matches!(
            url.path(),
            "/api/projects/login"
                | "/api/sharing/login"
                | "/api/projects/logout"
                | "/api/sharing/logout"
        )
    {
        return None;
    } else if url.path().starts_with("/api/") {
        (
            StatusCode::UNAUTHORIZED,
            r#"{"error":"请先登录共享工作台。"}"#,
        )
    } else {
        (
            StatusCode::METHOD_NOT_ALLOWED,
            r#"{"error":"Method not allowed"}"#,
        )
    };
    Some(response(
        method,
        status,
        "application/json; charset=utf-8",
        json.as_bytes().to_vec(),
    ))
}

// Let the session owner handle every possible project token, including expiration.
// Other browser cookies have no effect on the project's anonymous response.
fn public_request(request: &Request) -> bool {
    if request.uri().scheme().is_some()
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

pub(crate) fn response(
    method: &Method,
    status: StatusCode,
    kind: &'static str,
    bytes: Vec<u8>,
) -> Response {
    // Node's writeHead/end does not declare a Content-Length, even for HEAD.
    let chunk = (*method != Method::HEAD).then_some(Ok::<_, std::io::Error>(bytes));
    let body = Body::from_stream(futures_util::stream::iter(chunk));
    response_with_body(status, kind, body)
}

fn response_with_body(status: StatusCode, kind: &'static str, body: Body) -> Response {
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
        && public_request(&request)
    {
        let answer = match *request.method() {
            Method::GET | Method::HEAD => {
                portal
                    .answer_read(request.method(), request.uri().path())
                    .await
            }
            _ => anonymous_write(&request),
        };
        if let Some(answer) = answer {
            return answer;
        }
    }
    next.run(request).await
}

pub async fn preview_unavailable(method: Method) -> Response {
    response(
        &method,
        StatusCode::SERVICE_UNAVAILABLE,
        "application/json; charset=utf-8",
        r#"{"error":"当前为只读门户预览，登录和共享服务操作不可用。"}"#
            .as_bytes()
            .to_vec(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn get_reads_the_asset_in_chunks_but_head_never_polls_the_file() {
        use futures_util::StreamExt;
        use std::io::Cursor;
        use std::pin::Pin;
        use std::task::{Context, Poll};
        use tokio::io::ReadBuf;

        struct MustNotRead;
        impl AsyncRead for MustNotRead {
            fn poll_read(
                self: Pin<&mut Self>,
                _: &mut Context<'_>,
                _: &mut ReadBuf<'_>,
            ) -> Poll<std::io::Result<()>> {
                panic!("HEAD read asset contents");
            }
        }
        let mut head = asset_body(&Method::HEAD, MustNotRead).into_data_stream();
        assert!(head.next().await.is_none());

        let size = 3 * ASSET_CHUNK_SIZE + 17;
        let mut get = asset_body(&Method::GET, Cursor::new(vec![42; size])).into_data_stream();
        let mut received = 0;
        while let Some(chunk) = get.next().await {
            let bytes = chunk.unwrap();
            assert!((1..=ASSET_CHUNK_SIZE).contains(&bytes.len()));
            received += bytes.len();
        }
        assert_eq!(received, size);
    }

    #[test]
    fn public_files_start_at_the_portal_and_follow_its_imports_once() {
        let manifest = br#"{
            "portal.html":{"file":"portal.html","imports":["s"],"assets":["logo.svg"]},
            "s":{"file":"assets/s.js","css":["assets/s.css"],"dynamicImports":["d"]},
            "d":{"file":"assets/d.js","imports":["s","missing"]},
            "index.html":{"file":"assets/private.js"}
        }"#;
        let files = public_files(manifest, "portal.html").unwrap();
        assert_eq!(
            files,
            ["logo.svg", "assets/s.js", "assets/s.css", "assets/d.js"]
        );
        assert!(public_files(b"{}", "portal.html").is_err());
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
            assert!(!public_request(&req), "{host}");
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
        ] {
            assert!(!public_request(&req.body(Body::empty()).unwrap()));
        }
        for (method, host) in [("HEAD", "localhost:8765"), ("GET", "127.0.0.1")] {
            assert!(public_request(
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
