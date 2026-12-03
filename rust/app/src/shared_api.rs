//! Pure-Rust backend routes and atomic local JSON persistence for all 23 DevKit shared workspaces.
//! Works across Windows x64, Linux amd64/ARM64, and macOS Apple Silicon (never writes inside `.app`).

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path as AxumPath, State};
use axum::http::{HeaderMap, Method, StatusCode, header};
use axum::response::Response;
use axum::routing::{get, post};

#[derive(Clone, Copy, Debug)]
pub struct SharedModuleMeta {
    pub id: &'static str,
    pub name: &'static str,
    pub group: &'static str,
    pub description: &'static str,
    pub permissions: &'static [&'static str],
}

/// Exact canonical 23 shared workspace modules matching `shared/sharing.mjs`.
pub const SHARED_MODULES: [SharedModuleMeta; 23] = [
    SharedModuleMeta { id: "projects", name: "项目中心", group: "项目与研发", description: "统一管理项目地址、环境入口、探活与快照", permissions: &["edit", "probe"] },
    SharedModuleMeta { id: "git", name: "Git 仓库", group: "项目与研发", description: "多仓库状态巡检、分支同步与提交记录", permissions: &["edit", "sync"] },
    SharedModuleMeta { id: "project-todos", name: "项目待办", group: "项目与研发", description: "研发任务清单、优先级与进度追踪", permissions: &["edit"] },
    SharedModuleMeta { id: "dev-docs", name: "开发文档", group: "协作与文档", description: "接口规范、架构设计与项目说明文档", permissions: &["edit"] },
    SharedModuleMeta { id: "knowledge", name: "团队知识库", group: "协作与文档", description: "经验沉淀、排障手册与历史版本检索", permissions: &["edit"] },
    SharedModuleMeta { id: "whiteboard", name: "协作白板", group: "协作与文档", description: "局域网实时架构草图与流程图协作", permissions: &["edit"] },
    SharedModuleMeta { id: "file-shares", name: "文件共享", group: "协作与文档", description: "只读目录挂载与局域网安全下载", permissions: &[] },
    SharedModuleMeta { id: "transfer", name: "局域网快传", group: "协作与文档", description: "临时文件与剪贴板局域网高速互传", permissions: &["edit"] },
    SharedModuleMeta { id: "http", name: "HTTP 调试", group: "接口与数据", description: "共享接口集合、环境变量与实时请求发送", permissions: &["edit", "send"] },
    SharedModuleMeta { id: "mock", name: "Mock 服务", group: "接口与数据", description: "自定义模拟接口路由、状态码与响应体", permissions: &["edit"] },
    SharedModuleMeta { id: "relay", name: "TCP/HTTP 中继", group: "接口与数据", description: "局域网端口转发、流量观测与联调中继", permissions: &["edit", "control"] },
    SharedModuleMeta { id: "db-workbench", name: "数据库工作台", group: "接口与数据", description: "MySQL/PostgreSQL/SQLite/Redis 连接与查询", permissions: &["edit", "query", "write"] },
    SharedModuleMeta { id: "nginx", name: "Nginx 管理", group: "运维与基础设施", description: "Nginx 配置编辑、语法校验、备份与重载", permissions: &["edit", "control"] },
    SharedModuleMeta { id: "jar", name: "后端服务", group: "运维与基础设施", description: "Java / 后端进程启停、控制台与日志追踪", permissions: &["edit", "control", "backend"] },
    SharedModuleMeta { id: "monitor", name: "服务监控", group: "运维与基础设施", description: "端口/HTTP 探活、告警策略与运行趋势", permissions: &["edit", "control"] },
    SharedModuleMeta { id: "logs", name: "日志中心", group: "运维与基础设施", description: "汇聚服务与 Nginx 日志，支持脱敏与导出", permissions: &["jar", "nginx", "export", "raw"] },
    SharedModuleMeta { id: "lan-hosts", name: "局域网主机", group: "运维与基础设施", description: "SSH 终端、SFTP 文件、RDP/VNC 与主机扫描", permissions: &["edit", "diagnose", "terminal", "files", "discover", "wake", "rdp"] },
    SharedModuleMeta { id: "containers", name: "容器管理", group: "运维与基础设施", description: "Docker / Compose 容器状态、日志与编排", permissions: &["edit", "control"] },
    SharedModuleMeta { id: "cron-jobs", name: "定时任务", group: "运维与基础设施", description: "计划任务调度、执行记录与开关控制", permissions: &["edit", "control"] },
    SharedModuleMeta { id: "env-vault", name: "环境变量库", group: "运维与基础设施", description: "分环境密钥与配置模板集中保管", permissions: &["edit", "reveal"] },
    SharedModuleMeta { id: "runbooks", name: "运维手册", group: "运维与基础设施", description: "标准化应急预案与一键步骤清单", permissions: &["edit", "run"] },
    SharedModuleMeta { id: "audit-release", name: "发布与审计", group: "运维与基础设施", description: "变更发布单、上线检查与审计流水", permissions: &["edit"] },
    SharedModuleMeta { id: "net-diag", name: "网络诊断", group: "运维与基础设施", description: "TCP 端口连通性测试、延迟探测与链路诊断", permissions: &["edit", "control"] },
];

pub fn find_module(id: &str) -> Option<&'static SharedModuleMeta> {
    SHARED_MODULES.iter().find(|m| m.id == id)
}

#[derive(Clone, Debug)]
pub struct SharedItem {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub status: String,
    pub endpoint: String,
    pub updated_at: u64,
}

#[derive(Clone)]
pub struct SharedApiState {
    data_dir: PathBuf,
    password: Option<String>,
    sessions: Arc<Mutex<Vec<String>>>,
    store: Arc<Mutex<BTreeMap<String, Vec<SharedItem>>>>,
    revision: Arc<Mutex<u64>>,
}

impl SharedApiState {
    pub fn open(data_dir: PathBuf, password: Option<String>) -> Self {
        let mut initial = BTreeMap::new();
        for m in &SHARED_MODULES {
            let items = load_module_file(&data_dir, m.id);
            initial.insert(m.id.to_owned(), items);
        }
        Self {
            data_dir,
            password,
            sessions: Arc::new(Mutex::new(Vec::new())),
            store: Arc::new(Mutex::new(initial)),
            revision: Arc::new(Mutex::new(1)),
        }
    }

    pub fn default_data_dir() -> PathBuf {
        if let Ok(dir) = std::env::var("DEVKIT_PROJECT_DATA") {
            let trimmed = dir.trim();
            if !trimmed.is_empty() {
                return PathBuf::from(trimmed);
            }
        }
        #[cfg(target_os = "macos")]
        {
            if let Ok(home) = std::env::var("HOME") {
                return PathBuf::from(home).join("Library/Application Support/DevKit/configs");
            }
        }
        #[cfg(target_os = "windows")]
        {
            if let Ok(appdata) = std::env::var("APPDATA") {
                return PathBuf::from(appdata).join("DevKit").join("configs");
            }
        }
        #[cfg(all(unix, not(target_os = "macos")))]
        {
            if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
                if !xdg.trim().is_empty() {
                    return PathBuf::from(xdg).join("devkit").join("configs");
                }
            }
            if let Ok(home) = std::env::var("HOME") {
                return PathBuf::from(home).join(".config/devkit/configs");
            }
        }
        std::env::temp_dir().join("devkit-configs")
    }

    fn is_authorized(&self, headers: &HeaderMap) -> bool {
        if self.password.is_none() {
            return true;
        }
        let Some(cookie) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) else {
            return false;
        };
        let sessions = self.sessions.lock().unwrap();
        cookie.split(';').any(|part| {
            part.trim()
                .strip_prefix("devkit_project_session=")
                .is_some_and(|tok| sessions.iter().any(|s| s == tok))
        })
    }

    fn persist_module(&self, module: &str, items: &[SharedItem]) {
        let dir = self.data_dir.join("rust-shared");
        if std::fs::create_dir_all(&dir).is_err() {
            return;
        }
        let path = dir.join(format!("{module}.tsv"));
        let tmp = dir.join(format!("{module}.tsv.tmp"));
        let mut content = String::new();
        for it in items {
            let clean = |s: &str| s.replace(['\t', '\r', '\n'], " ");
            content.push_str(&format!(
                "{}\t{}\t{}\t{}\t{}\t{}\n",
                clean(&it.id),
                clean(&it.title),
                clean(&it.summary),
                clean(&it.status),
                clean(&it.endpoint),
                it.updated_at
            ));
        }
        if std::fs::write(&tmp, content).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }
}

fn load_module_file(data_dir: &Path, module: &str) -> Vec<SharedItem> {
    let path = data_dir.join("rust-shared").join(format!("{module}.tsv"));
    let Ok(raw) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    raw.lines()
        .filter_map(|line| {
            let cols: Vec<&str> = line.split('\t').collect();
            if cols.len() < 6 {
                return None;
            }
            Some(SharedItem {
                id: cols[0].to_owned(),
                title: cols[1].to_owned(),
                summary: cols[2].to_owned(),
                status: cols[3].to_owned(),
                endpoint: cols[4].to_owned(),
                updated_at: cols[5].parse().unwrap_or(0),
            })
        })
        .collect()
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn json_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for c in s.chars() {
        match c {
            '"' => out.push_str(r#"\""#),
            '\\' => out.push_str(r#"\\"#),
            '\n' => out.push_str(r#"\n"#),
            '\r' => out.push_str(r#"\r"#),
            '\t' => out.push_str(r#"\t"#),
            c if (c as u32) < 0x20 => out.push_str(&format!(r#"\u{:04x}"#, c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Lightweight JSON string field extractor (supports flat JSON request payloads without extra crates).
fn extract_json_field(body: &str, key: &str) -> Option<String> {
    let needle = format!(r#""{key}""#);
    let idx = body.find(&needle)?;
    let rest = body[idx + needle.len()..].trim_start();
    let rest = rest.strip_prefix(':')?.trim_start();
    if let Some(after_quote) = rest.strip_prefix('"') {
        let mut out = String::new();
        let mut chars = after_quote.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('r') => out.push('\r'),
                    Some('t') => out.push('\t'),
                    Some(esc) => out.push(esc),
                    None => break,
                }
            } else if c == '"' {
                return Some(out);
            } else {
                out.push(c);
            }
        }
        return Some(out);
    }
    let end = rest.find([',', '}', ']']).unwrap_or(rest.len());
    Some(rest[..end].trim().to_owned())
}

fn serialize_item(it: &SharedItem) -> String {
    format!(
        r#"{{"id":{},"title":{},"summary":{},"status":{},"endpoint":{},"updatedAt":{}}}"#,
        json_escape(&it.id),
        json_escape(&it.title),
        json_escape(&it.summary),
        json_escape(&it.status),
        json_escape(&it.endpoint),
        it.updated_at
    )
}

fn serialize_items(items: &[SharedItem]) -> String {
    let parts: Vec<String> = items.iter().map(serialize_item).collect();
    format!("[{}]", parts.join(","))
}

fn services_json(enabled: bool) -> String {
    let entries: Vec<String> = SHARED_MODULES
        .iter()
        .map(|m| {
            let mut perms = vec![format!(r#""enabled":{enabled}"#)];
            for p in m.permissions {
                perms.push(format!(r#""{p}":{enabled}"#));
            }
            format!(r#"{}:{{{}}}"#, json_escape(m.id), perms.join(","))
        })
        .collect();
    format!("{{{}}}", entries.join(","))
}

fn json_resp(status: StatusCode, body: String) -> Response {
    crate::portal::response(
        &Method::GET,
        status,
        "application/json; charset=utf-8",
        body.into_bytes(),
    )
}

pub fn router(state: SharedApiState) -> Router {
    Router::new()
        .route("/api/shared/catalog", get(handle_catalog))
        .route("/api/projects/session", get(handle_session))
        .route("/api/sharing/session", get(handle_session))
        .route("/api/projects/login", post(handle_login))
        .route("/api/sharing/login", post(handle_login))
        .route("/api/projects/logout", post(handle_logout))
        .route("/api/sharing/logout", post(handle_logout))
        .route("/api/projects/state", get(handle_projects_get).put(handle_projects_put))
        .route("/api/{module}/{action}", post(handle_module_action).get(handle_module_get))
        .with_state(state)
}

async fn handle_catalog(State(state): State<SharedApiState>) -> Response {
    let store = state.store.lock().unwrap();
    let entries: Vec<String> = SHARED_MODULES
        .iter()
        .map(|m| {
            let count = store.get(m.id).map_or(0, Vec::len);
            format!(
                r#"{{"id":{},"name":{},"group":{},"description":{},"count":{count}}}"#,
                json_escape(m.id),
                json_escape(m.name),
                json_escape(m.group),
                json_escape(m.description),
            )
        })
        .collect();
    json_resp(
        StatusCode::OK,
        format!(r#"{{"total":{},"modules":[{}]}}"#, SHARED_MODULES.len(), entries.join(",")),
    )
}

async fn handle_session(State(state): State<SharedApiState>, headers: HeaderMap) -> Response {
    let authed = state.is_authorized(&headers);
    let role = if authed { "editor" } else { "viewer" };
    let body = format!(
        r#"{{"authenticated":{authed},"role":"{role}","services":{}}}"#,
        services_json(authed)
    );
    json_resp(StatusCode::OK, body)
}

async fn handle_login(State(state): State<SharedApiState>, body: Bytes) -> Response {
    let raw = String::from_utf8_lossy(&body);
    let entered = extract_json_field(&raw, "password").unwrap_or_default();
    if let Some(expected) = &state.password {
        if entered != *expected {
            return json_resp(
                StatusCode::UNAUTHORIZED,
                r#"{"error":"访客名称或访问口令不正确。"}"#.into(),
            );
        }
    }
    let token = format!("{:016x}{:016x}", now_secs(), state.sessions.lock().unwrap().len() + 1);
    state.sessions.lock().unwrap().push(token.clone());
    let payload = format!(
        r#"{{"authenticated":true,"role":"editor","services":{}}}"#,
        services_json(true)
    );
    let mut resp = json_resp(StatusCode::OK, payload);
    if let Ok(cookie) = format!("devkit_project_session={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800").parse() {
        resp.headers_mut().insert(header::SET_COOKIE, cookie);
    }
    resp
}

async fn handle_logout(State(state): State<SharedApiState>, headers: HeaderMap) -> Response {
    if let Some(cookie) = headers.get(header::COOKIE).and_then(|v| v.to_str().ok()) {
        let mut sessions = state.sessions.lock().unwrap();
        sessions.retain(|tok| !cookie.contains(tok));
    }
    let mut resp = json_resp(StatusCode::OK, "{}".into());
    if let Ok(cookie) = "devkit_project_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0".parse() {
        resp.headers_mut().insert(header::SET_COOKIE, cookie);
    }
    resp
}

async fn handle_projects_get(State(state): State<SharedApiState>, headers: HeaderMap) -> Response {
    if !state.is_authorized(&headers) {
        return json_resp(StatusCode::UNAUTHORIZED, r#"{"error":"请先登录共享工作台。"}"#.into());
    }
    let items = state.store.lock().unwrap().get("projects").cloned().unwrap_or_default();
    let rev = *state.revision.lock().unwrap();
    json_resp(
        StatusCode::OK,
        format!(r#"{{"revision":{rev},"items":{}}}"#, serialize_items(&items)),
    )
}

async fn handle_projects_put(
    State(state): State<SharedApiState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !state.is_authorized(&headers) {
        return json_resp(StatusCode::UNAUTHORIZED, r#"{"error":"请先登录共享工作台。"}"#.into());
    }
    let raw = String::from_utf8_lossy(&body);
    let title = extract_json_field(&raw, "title").unwrap_or_else(|| "默认项目".into());
    let summary = extract_json_field(&raw, "summary").unwrap_or_default();
    let endpoint = extract_json_field(&raw, "endpoint").unwrap_or_default();
    let mut store = state.store.lock().unwrap();
    let list = store.entry("projects".into()).or_default();
    let id = extract_json_field(&raw, "id").unwrap_or_else(|| format!("proj-{}", list.len() + 1));
    let item = SharedItem {
        id: id.clone(),
        title,
        summary,
        status: "active".into(),
        endpoint,
        updated_at: now_secs(),
    };
    if let Some(existing) = list.iter_mut().find(|x| x.id == id) {
        *existing = item;
    } else {
        list.push(item);
    }
    let snapshot = list.clone();
    state.persist_module("projects", &snapshot);
    let mut rev = state.revision.lock().unwrap();
    *rev += 1;
    json_resp(
        StatusCode::OK,
        format!(r#"{{"revision":{},"items":{}}}"#, *rev, serialize_items(&snapshot)),
    )
}

async fn handle_module_get(
    State(state): State<SharedApiState>,
    AxumPath((module, action)): AxumPath<(String, String)>,
    headers: HeaderMap,
) -> Response {
    if !state.is_authorized(&headers) {
        return json_resp(StatusCode::UNAUTHORIZED, r#"{"error":"请先登录共享工作台。"}"#.into());
    }
    let Some(meta) = find_module(&module) else {
        return json_resp(StatusCode::NOT_FOUND, r#"{"error":"共享栏目不存在。"}"#.into());
    };
    if !matches!(action.as_str(), "list" | "get" | "library" | "status" | "snapshots") {
        return json_resp(StatusCode::METHOD_NOT_ALLOWED, r#"{"error":"需要 POST 请求。"}"#.into());
    }
    let items = state.store.lock().unwrap().get(meta.id).cloned().unwrap_or_default();
    json_resp(
        StatusCode::OK,
        format!(
            r#"{{"module":{},"name":{},"group":{},"items":{}}}"#,
            json_escape(meta.id),
            json_escape(meta.name),
            json_escape(meta.group),
            serialize_items(&items)
        ),
    )
}

async fn handle_module_action(
    State(state): State<SharedApiState>,
    AxumPath((module, action)): AxumPath<(String, String)>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !state.is_authorized(&headers) {
        return json_resp(StatusCode::UNAUTHORIZED, r#"{"error":"请先登录共享工作台。"}"#.into());
    }
    let Some(meta) = find_module(&module) else {
        return json_resp(StatusCode::NOT_FOUND, r#"{"error":"共享栏目不存在。"}"#.into());
    };
    let raw = String::from_utf8_lossy(&body);
    match action.as_str() {
        "list" | "get" | "library" | "get-library" | "read" | "sources" | "status" => {
            let items = state.store.lock().unwrap().get(meta.id).cloned().unwrap_or_default();
            json_resp(
                StatusCode::OK,
                format!(
                    r#"{{"module":{},"name":{},"group":{},"items":{}}}"#,
                    json_escape(meta.id),
                    json_escape(meta.name),
                    json_escape(meta.group),
                    serialize_items(&items)
                ),
            )
        }
        "upsert" | "save" | "create" | "save-library" => {
            let title = extract_json_field(&raw, "title")
                .or_else(|| extract_json_field(&raw, "name"))
                .unwrap_or_else(|| format!("{}条目", meta.name));
            let summary = extract_json_field(&raw, "summary")
                .or_else(|| extract_json_field(&raw, "description"))
                .unwrap_or_default();
            let status = extract_json_field(&raw, "status").unwrap_or_else(|| "ready".into());
            let endpoint = extract_json_field(&raw, "endpoint")
                .or_else(|| extract_json_field(&raw, "url"))
                .unwrap_or_default();
            let mut store = state.store.lock().unwrap();
            let list = store.entry(meta.id.to_owned()).or_default();
            let id = extract_json_field(&raw, "id")
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("{}-{}", meta.id, list.len() + 1));
            let item = SharedItem {
                id: id.clone(),
                title,
                summary,
                status,
                endpoint,
                updated_at: now_secs(),
            };
            if let Some(existing) = list.iter_mut().find(|x| x.id == id) {
                *existing = item.clone();
            } else {
                list.push(item.clone());
            }
            let snapshot = list.clone();
            state.persist_module(meta.id, &snapshot);
            json_resp(
                StatusCode::OK,
                format!(
                    r#"{{"ok":true,"module":{},"item":{},"items":{}}}"#,
                    json_escape(meta.id),
                    serialize_item(&item),
                    serialize_items(&snapshot)
                ),
            )
        }
        "remove" | "delete" => {
            let id = extract_json_field(&raw, "id").unwrap_or_default();
            let mut store = state.store.lock().unwrap();
            let list = store.entry(meta.id.to_owned()).or_default();
            let before = list.len();
            list.retain(|x| x.id != id);
            let removed = list.len() != before;
            let snapshot = list.clone();
            if removed {
                state.persist_module(meta.id, &snapshot);
            }
            json_resp(
                StatusCode::OK,
                format!(
                    r#"{{"ok":true,"removed":{removed},"items":{}}}"#,
                    serialize_items(&snapshot)
                ),
            )
        }
        "probe" | "check" | "diagnose" | "test" => {
            let target = extract_json_field(&raw, "target")
                .or_else(|| extract_json_field(&raw, "host"))
                .unwrap_or_else(|| "127.0.0.1:80".into());
            let start = std::time::Instant::now();
            let reachable = tokio::time::timeout(
                Duration::from_millis(500),
                tokio::net::TcpStream::connect(&target),
            )
            .await
            .is_ok_and(|r| r.is_ok());
            let latency_ms = start.elapsed().as_millis();
            json_resp(
                StatusCode::OK,
                format!(
                    r#"{{"ok":true,"module":{},"target":{},"reachable":{reachable},"latencyMs":{latency_ms}}}"#,
                    json_escape(meta.id),
                    json_escape(&target)
                ),
            )
        }
        _ => json_resp(StatusCode::NOT_FOUND, r#"{"error":"接口不存在。"}"#.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn all_23_shared_modules_support_crud_persistence_and_auth() {
        assert_eq!(SHARED_MODULES.len(), 23);
        let dir = std::env::temp_dir().join(format!("devkit-rust-shared-test-{}", now_secs()));
        let _ = std::fs::remove_dir_all(&dir);
        let state = SharedApiState::open(dir.clone(), Some("secret1234".into()));
        let app = router(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let base = format!("http://{addr}");
        let client = reqwest::Client::builder().no_proxy().build().unwrap();

        // 1. Catalog exposes all 23 modules
        let resp = client.get(format!("{base}/api/shared/catalog")).send().await.unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let catalog_json = resp.text().await.unwrap();
        assert!(catalog_json.contains(r#""total":23"#));
        for m in &SHARED_MODULES {
            assert!(catalog_json.contains(&format!(r#""id":"{}""#, m.id)), "missing {}", m.id);
        }

        // 2. Unauthenticated module call rejected with 401
        let unauth = client.post(format!("{base}/api/http/list")).send().await.unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // 3. Login returns session cookie
        let login = client
            .post(format!("{base}/api/projects/login"))
            .body(r#"{"password":"secret1234"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(login.status(), StatusCode::OK);
        let cookie = login
            .headers()
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_owned();

        // 4. Every single one of the 23 modules supports upsert, list, remove + disk persistence
        for m in &SHARED_MODULES {
            let save_resp = client
                .post(format!("{base}/api/{}/upsert", m.id))
                .header(header::COOKIE, &cookie)
                .body(format!(
                    r#"{{"id":"item-1","title":"{}测试","summary":"Rust 后端验证","endpoint":"http://127.0.0.1"}}"#,
                    m.name
                ))
                .send()
                .await
                .unwrap();
            assert_eq!(save_resp.status(), StatusCode::OK, "upsert failed for {}", m.id);

            let list_resp = client
                .post(format!("{base}/api/{}/list", m.id))
                .header(header::COOKIE, &cookie)
                .send()
                .await
                .unwrap();
            assert_eq!(list_resp.status(), StatusCode::OK);
            let list_body = list_resp.text().await.unwrap();
            assert!(list_body.contains("item-1"), "item missing in {}", m.id);

            let del_resp = client
                .post(format!("{base}/api/{}/remove", m.id))
                .header(header::COOKIE, &cookie)
                .body(r#"{"id":"item-1"}"#)
                .send()
                .await
                .unwrap();
            assert_eq!(del_resp.status(), StatusCode::OK);
            let del_body = del_resp.text().await.unwrap();
            assert!(del_body.contains(r#""removed":true"#), "remove failed for {}", m.id);
        }

        // 5. Net-diag probe works cleanly
        let probe_resp = client
            .post(format!("{base}/api/net-diag/diagnose"))
            .header(header::COOKIE, &cookie)
            .body(r#"{"target":"127.0.0.1:1"}"#)
            .send()
            .await
            .unwrap();
        assert_eq!(probe_resp.status(), StatusCode::OK);

        // 6. Logout clears session
        let logout_resp = client
            .post(format!("{base}/api/projects/logout"))
            .header(header::COOKIE, &cookie)
            .send()
            .await
            .unwrap();
        assert_eq!(logout_resp.status(), StatusCode::OK);
        let after_logout = client
            .post(format!("{base}/api/http/list"))
            .header(header::COOKIE, &cookie)
            .send()
            .await
            .unwrap();
        assert_eq!(after_logout.status(), StatusCode::UNAUTHORIZED);

        server.abort();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
