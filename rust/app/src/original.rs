use std::ffi::OsString;
use std::io::Write;
use std::net::TcpListener;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Request, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response};

pub(super) const ROOT: &str = match option_env!("RUST_ANYTHING_REPO") {
    Some(root) => root,
    None => concat!(env!("CARGO_MANIFEST_DIR"), "/../.."),
};
const RUN: &[&str] = &["node", "server/start.mjs"];
const FALLBACK_LOG: &str = "RUST_ANYTHING_FALLBACK_LOG";
const READY: Option<&str> = Some("HEAD /");

fn resolve(word: &str, port: u16) -> OsString {
    let word = word.replace("{port}", &port.to_string());
    if word.starts_with('-') {
        return word.into();
    }
    let path = Path::new(ROOT).join(&word);
    let looks_like_path = word.contains('/') || word.contains('\\') || path.is_file();
    if looks_like_path && path.exists() {
        return std::path::absolute(&path).unwrap_or(path).into_os_string();
    }
    word.into()
}

fn log() -> Option<std::fs::File> {
    let path = std::env::var_os(FALLBACK_LOG)?;
    std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .ok()
}

/// Tells `rust-anything app replay` this build counts its fallbacks, even when it makes none.
pub fn report_fallbacks() {
    let _ = log();
}

/// The original server, started on a free port of its own.
#[derive(Clone)]
pub struct Original {
    base: String,
    client: reqwest::Client,
    child: Arc<Mutex<Option<Child>>>,
}

impl Original {
    pub async fn start() -> Self {
        let port = TcpListener::bind("127.0.0.1:0")
            .and_then(|l| l.local_addr())
            .map(|a| a.port())
            .expect("a free port");
        let (program, rest) = RUN.split_first().expect("the original's command");
        let mut child = Command::new(resolve(program, port))
            .args(rest.iter().map(|w| resolve(w, port)))
            .args(std::env::args_os().skip(1))
            .current_dir(ROOT)
            .env("HOST", "127.0.0.1")
            .env("PORT", port.to_string())
            .env_remove(FALLBACK_LOG)
            .stdin(Stdio::null())
            .spawn()
            .expect("starting the original");
        let deadline = Instant::now().checked_add(Duration::from_secs(12));
        let client = reqwest::Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(10))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("an HTTP client");
        loop {
            // Each attempt gets only the budget that is left, so a connect that never answers
            // still honours `--ready-timeout`.
            let left = deadline.map_or(Duration::from_secs(5), |d| {
                d.saturating_duration_since(Instant::now())
                    .min(Duration::from_secs(5))
            });
            let up = if let Some(request) = READY {
                // A framework opens the port before its routes answer, so the configured request
                // has to succeed: an open port alone is not ready.
                let (method, path) = request.split_once(' ').unwrap_or(("GET", request));
                let method =
                    reqwest::Method::from_bytes(method.as_bytes()).unwrap_or(reqwest::Method::GET);
                let url = format!("http://127.0.0.1:{port}{path}");
                left > Duration::ZERO
                    && tokio::time::timeout(left, client.request(method, url).send())
                        .await
                        .is_ok_and(|r| r.is_ok_and(|resp| resp.status().is_success()))
            } else {
                left > Duration::ZERO
                    && tokio::time::timeout(
                        left,
                        tokio::net::TcpStream::connect(("127.0.0.1", port)),
                    )
                    .await
                    .is_ok_and(|r| r.is_ok())
            };
            if up {
                break;
            }
            if let Ok(Some(status)) = child.try_wait() {
                panic!("the original exited ({status}) before listening on port {port}");
            }
            if !deadline.is_none_or(|d| Instant::now() < d) {
                // Dropping a `Child` neither kills nor reaps it, and `Original` is not built yet,
                // so the server has to be stopped here.
                let _ = child.kill();
                let _ = child.wait();
                panic!("the original did not listen on port {port}");
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Original {
            base: format!("http://127.0.0.1:{port}"),
            client,
            child: Arc::new(Mutex::new(Some(child))),
        }
    }

    /// Only activate the native public-file route for a ready, plain-HTTP project host.
    /// This internal startup probe does not answer any inbound client request.
    pub async fn serves_public_portal(&self) -> bool {
        let url = format!("{}/", self.base);
        // start.mjs binds before its asynchronous settings save marks the host ready.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(3);
        let response = loop {
            let Ok(response) = self
                .client
                .head(&url)
                .timeout(deadline.saturating_duration_since(tokio::time::Instant::now()))
                .send()
                .await
            else {
                return false;
            };
            if response.status() != StatusCode::SERVICE_UNAVAILABLE {
                break response;
            }
            if tokio::time::Instant::now() >= deadline {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        };
        response.status() == StatusCode::OK
            && response
                .headers()
                .get(header::CONTENT_TYPE)
                .is_some_and(|v| v == "text/html; charset=utf-8")
            && response
                .headers()
                .get(header::CONTENT_SECURITY_POLICY)
                .is_some_and(|v| v == crate::portal::CSP)
            && !response
                .headers()
                .contains_key(header::STRICT_TRANSPORT_SECURITY)
    }

    pub fn stop(&self) {
        if let Ok(mut slot) = self.child.lock()
            && let Some(mut child) = slot.take()
        {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn check_absolute_uri(
    method: &axum::http::Method,
    uri: &axum::http::Uri,
    headers: &HeaderMap,
) -> Option<Response> {
    if uri.scheme().is_none() && uri.authority().is_none() {
        return None;
    }
    let host = headers
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .filter(|h| !h.is_empty());
    let Some(host) = host else {
        return Some(crate::portal::response(
            method,
            StatusCode::FORBIDDEN,
            "application/json; charset=utf-8",
            r#"{"error":"Host required"}"#.as_bytes().to_vec(),
        ));
    };
    let origin = reqwest::Url::parse(&uri.to_string())
        .ok()
        .map(|u| u.origin().ascii_serialization());
    if origin.as_deref() != Some(&format!("http://{host}")) {
        return Some(crate::portal::response(
            method,
            StatusCode::FORBIDDEN,
            "application/json; charset=utf-8",
            r#"{"error":"未知访问地址，请使用共享面板提供的 IP 地址。"}"#
                .as_bytes()
                .to_vec(),
        ));
    }
    None
}

/// Sends the request to the original and passes its answer through. Each call is one fallback.
pub async fn proxy(State(original): State<Original>, req: Request) -> Response {
    let (mut parts, body) = req.into_parts();
    // Do not discard the authority of an absolute-form URI before the origin check.
    if let Some(rejection) = check_absolute_uri(&parts.method, &parts.uri, &parts.headers) {
        return rejection;
    }
    let target = parts
        .uri
        .path_and_query()
        .map_or("/", |p| p.as_str())
        .to_string();
    if let Some(mut file) = log() {
        let _ = writeln!(file, "{} {target}", parts.method);
    }
    strip_hop_headers(&mut parts.headers);
    // The reference server owns Host and Origin validation, including a missing Host.
    parts
        .headers
        .entry(header::HOST)
        .or_insert(axum::http::HeaderValue::from_static(""));
    let request = original
        .client
        .request(parts.method, format!("{}{target}", original.base))
        .headers(parts.headers)
        .body(reqwest::Body::wrap_stream(body.into_data_stream()));
    match request.send().await {
        Ok(mut answer) => {
            let status = answer.status();
            let mut headers = std::mem::take(answer.headers_mut());
            strip_hop_headers(&mut headers);
            let mut response = Response::new(Body::from_stream(answer.bytes_stream()));
            *response.status_mut() = status;
            *response.headers_mut() = headers;
            response
        }
        Err(e) => (
            StatusCode::BAD_GATEWAY,
            format!("front door: the original did not answer: {e}"),
        )
            .into_response(),
    }
}

fn strip_hop_headers(headers: &mut HeaderMap) {
    let named: Vec<String> = headers
        .get_all(header::CONNECTION)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(|name| name.trim().to_string())
        .collect();
    for name in &named {
        headers.remove(name.as_str());
    }
    for name in [
        "connection",
        "keep-alive",
        "proxy-connection",
        "proxy-authenticate",
        "proxy-authorization",
        "te",
        "trailer",
        "transfer-encoding",
        "upgrade",
    ] {
        headers.remove(name);
    }
}

/// Ctrl-C or SIGTERM: stop taking requests and finish the open ones.
pub async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("a SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = term.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::to_bytes;
    use axum::http::{Method, Uri};

    #[tokio::test]
    async fn absolute_uri_without_host_returns_host_required() {
        let uri: Uri = "http://127.0.0.1:8765/".parse().unwrap();
        let headers = HeaderMap::new();
        let resp = check_absolute_uri(&Method::GET, &uri, &headers).unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        let body = to_bytes(resp.into_body(), 1024).await.unwrap();
        assert_eq!(body.as_ref(), br#"{"error":"Host required"}"#);

        let mut mismatch = HeaderMap::new();
        mismatch.insert(header::HOST, "localhost:8765".parse().unwrap());
        let resp = check_absolute_uri(&Method::GET, &uri, &mismatch).unwrap();
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);
        let body = to_bytes(resp.into_body(), 1024).await.unwrap();
        assert_eq!(
            body.as_ref(),
            "{\"error\":\"未知访问地址，请使用共享面板提供的 IP 地址。\"}".as_bytes()
        );

        let mut matching = HeaderMap::new();
        matching.insert(header::HOST, "127.0.0.1:8765".parse().unwrap());
        assert!(check_absolute_uri(&Method::GET, &uri, &matching).is_none());
    }
}
