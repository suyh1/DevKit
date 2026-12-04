//! Native Rust views & local persistence for all 23 DevKit Shared Workspaces.
//! Shares the exact `rust-shared/<module>.tsv` storage format with `rust/app --native-api`
//! across Windows x64, Linux amd64/ARM64, and macOS Apple Silicon (never writes inside `.app`).

use crate::icons;
use std::collections::BTreeMap;
use std::fmt::Write;
use std::io;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug)]
pub struct SharedModule {
    pub id: &'static str,
    pub name: &'static str,
    pub group: &'static str,
    pub icon: &'static str,
    pub description: &'static str,
    pub endpoint_hint: &'static str,
}

pub const SHARED_GROUPS: [&str; 4] = [
    "项目与研发",
    "协作与文档",
    "接口与数据",
    "运维与基础设施",
];

/// Exact canonical 23 shared workspace modules matching `shared/sharing.mjs` and `rust/app/src/shared_api.rs`.
pub const SHARED_MODULES: [SharedModule; 23] = [
    SharedModule { id: "projects", name: "项目中心", group: "项目与研发", icon: "folder-open", description: "统一管理项目地址、环境入口、探活与快照", endpoint_hint: "http://127.0.0.1:8080" },
    SharedModule { id: "git", name: "Git 仓库", group: "项目与研发", icon: "code-2", description: "多仓库状态巡检、分支同步与提交记录", endpoint_hint: "origin/main" },
    SharedModule { id: "project-todos", name: "项目待办", group: "项目与研发", icon: "list", description: "研发任务清单、优先级与进度追踪", endpoint_hint: "P1 · 本周迭代" },
    SharedModule { id: "dev-docs", name: "开发文档", group: "协作与文档", icon: "file-code-2", description: "接口规范、架构设计与项目说明文档", endpoint_hint: "docs/api.md" },
    SharedModule { id: "knowledge", name: "团队知识库", group: "协作与文档", icon: "file-json-2", description: "经验沉淀、排障手册与历史版本检索", endpoint_hint: "知识条目" },
    SharedModule { id: "whiteboard", name: "协作白板", group: "协作与文档", icon: "layers", description: "局域网实时架构草图与流程图协作", endpoint_hint: "画布房间" },
    SharedModule { id: "file-shares", name: "文件共享", group: "协作与文档", icon: "folder-cog", description: "只读目录挂载与局域网安全下载", endpoint_hint: "/shared/releases" },
    SharedModule { id: "transfer", name: "局域网快传", group: "协作与文档", icon: "send", description: "临时文件与剪贴板局域网高速互传", endpoint_hint: "快传通道" },
    SharedModule { id: "http", name: "HTTP 调试", group: "接口与数据", icon: "send", description: "共享接口集合、环境变量与实时请求发送", endpoint_hint: "GET http://127.0.0.1:8080/api/shared/catalog" },
    SharedModule { id: "mock", name: "Mock 服务", group: "接口与数据", icon: "braces", description: "自定义模拟接口路由、状态码与响应体", endpoint_hint: "GET /mock/health -> 200" },
    SharedModule { id: "relay", name: "TCP/HTTP 中继", group: "接口与数据", icon: "radio", description: "局域网端口转发、流量观测与联调中继", endpoint_hint: "127.0.0.1:18080 -> 127.0.0.1:8080" },
    SharedModule { id: "db-workbench", name: "数据库工作台", group: "接口与数据", icon: "database", description: "MySQL/PostgreSQL/SQLite/Redis 连接与查询", endpoint_hint: "sqlite://configs/local.db" },
    SharedModule { id: "nginx", name: "Nginx 管理", group: "运维与基础设施", icon: "settings", description: "Nginx 配置编辑、语法校验、备份与重载", endpoint_hint: "/etc/nginx/conf.d/default.conf" },
    SharedModule { id: "jar", name: "后端服务", group: "运维与基础设施", icon: "settings", description: "Java / 后端进程启停、控制台与日志追踪", endpoint_hint: "127.0.0.1:8080" },
    SharedModule { id: "monitor", name: "服务监控", group: "运维与基础设施", icon: "scan-line", description: "端口/HTTP 探活、告警策略与运行趋势", endpoint_hint: "127.0.0.1:8080" },
    SharedModule { id: "logs", name: "日志中心", group: "运维与基础设施", icon: "list", description: "汇聚服务与 Nginx 日志，支持脱敏与导出", endpoint_hint: "logs/app.log" },
    SharedModule { id: "lan-hosts", name: "局域网主机", group: "运维与基础设施", icon: "terminal-square", description: "SSH 终端、SFTP 文件、RDP/VNC 与主机扫描", endpoint_hint: "192.168.1.10:22" },
    SharedModule { id: "containers", name: "容器管理", group: "运维与基础设施", icon: "layers", description: "Docker / Compose 容器状态、日志与编排", endpoint_hint: "docker-compose.yml" },
    SharedModule { id: "cron-jobs", name: "定时任务", group: "运维与基础设施", icon: "clock", description: "计划任务调度、执行记录与开关控制", endpoint_hint: "*/15 * * * *" },
    SharedModule { id: "env-vault", name: "环境变量库", group: "运维与基础设施", icon: "lock-keyhole", description: "分环境密钥与配置模板集中保管", endpoint_hint: "prod/.env" },
    SharedModule { id: "runbooks", name: "运维手册", group: "运维与基础设施", icon: "file-search", description: "标准化应急预案与一键步骤清单", endpoint_hint: "发布回滚预案" },
    SharedModule { id: "audit-release", name: "发布与审计", group: "运维与基础设施", icon: "shield-check", description: "变更发布单、上线检查与审计流水", endpoint_hint: "v3.1.3-rust.2" },
    SharedModule { id: "net-diag", name: "网络诊断", group: "运维与基础设施", icon: "globe", description: "TCP 端口连通性测试、延迟探测与链路诊断", endpoint_hint: "127.0.0.1:8080" },
];

pub fn find_module(id: &str) -> Option<&'static SharedModule> {
    SHARED_MODULES.iter().find(|m| m.id == id)
}

#[derive(Clone, Debug)]
pub struct SharedRecord {
    pub id: String,
    pub title: String,
    pub summary: String,
    pub status: String,
    pub endpoint: String,
    pub updated_at: u64,
}

pub struct SharedStore {
    data_dir: PathBuf,
    records: BTreeMap<String, Vec<SharedRecord>>,
    pub draft_title: String,
    pub draft_endpoint: String,
    pub draft_summary: String,
    pub probe_status: BTreeMap<String, String>,
}

impl Default for SharedStore {
    fn default() -> Self {
        Self::open(default_data_dir())
    }
}

impl SharedStore {
    pub fn open(data_dir: PathBuf) -> Self {
        let mut records = BTreeMap::new();
        for m in &SHARED_MODULES {
            let loaded = load_module_records(&data_dir, m.id);
            records.insert(m.id.to_owned(), loaded);
        }
        Self {
            data_dir,
            records,
            draft_title: String::new(),
            draft_endpoint: String::new(),
            draft_summary: String::new(),
            probe_status: BTreeMap::new(),
        }
    }

    pub fn directory(&self) -> &Path { &self.data_dir }

    pub fn items(&self, module: &str) -> &[SharedRecord] {
        self.records.get(module).map(Vec::as_slice).unwrap_or(&[])
    }

    pub fn add_record(&mut self, module: &str) -> io::Result<bool> {
        let Some(meta) = find_module(module) else {
            return Ok(false);
        };
        let title = if self.draft_title.trim().is_empty() {
            format!("{}记录 #{}", meta.name, self.items(module).len() + 1)
        } else {
            self.draft_title.trim().to_owned()
        };
        let endpoint = if self.draft_endpoint.trim().is_empty() {
            meta.endpoint_hint.to_owned()
        } else {
            self.draft_endpoint.trim().to_owned()
        };
        let summary = if self.draft_summary.trim().is_empty() {
            meta.description.to_owned()
        } else {
            self.draft_summary.trim().to_owned()
        };
        let mut list = self.items(module).to_vec();
        let mut serial = now_secs();
        let id = loop {
            let id = format!("{module}-{serial}");
            if list.iter().all(|item| item.id != id) { break id; }
            serial += 1;
        };
        list.push(SharedRecord {
            id,
            title,
            summary,
            status: "ready".into(),
            endpoint,
            updated_at: now_secs(),
        });
        self.persist(module, &list)?;
        self.records.insert(module.to_owned(), list);
        self.draft_title.clear();
        self.draft_endpoint.clear();
        self.draft_summary.clear();
        Ok(true)
    }

    pub fn remove_record(&mut self, module: &str, id: &str) -> io::Result<bool> {
        let mut list = self.items(module).to_vec();
        let Some(index) = list.iter().position(|r| r.id == id) else { return Ok(false) };
        list.remove(index);
        self.persist(module, &list)?;
        self.records.insert(module.to_owned(), list);
        Ok(true)
    }

    pub fn probe_target(&self, module: &str) -> String {
        if !self.draft_endpoint.trim().is_empty() {
            self.draft_endpoint.trim().to_owned()
        } else {
            self.items(module)
                .first()
                .map(|r| r.endpoint.clone())
                .unwrap_or_else(|| "127.0.0.1:8080".into())
        }
    }

    pub fn probe_endpoint(target: &str) -> String {
        let host_port = target
            .trim_start_matches("http://")
            .trim_start_matches("https://")
            .split('/')
            .next()
            .unwrap_or("127.0.0.1:8080");
        let addr_str = if host_port.contains(':') {
            host_port.to_owned()
        } else {
            format!("{host_port}:80")
        };
        let start = Instant::now();
        match addr_str.to_socket_addrs().ok().and_then(|mut it| it.next()) {
            Some(sock) => match TcpStream::connect_timeout(&sock, Duration::from_millis(400)) {
                Ok(_) => format!("连通成功：{addr_str}（耗时 {} ms）", start.elapsed().as_millis()),
                Err(e) => format!("连接未就绪：{addr_str}（{e}）"),
            },
            None => format!("无法解析地址：{addr_str}"),
        }
    }

    fn persist(&self, module: &str, items: &[SharedRecord]) -> io::Result<()> {
        let dir = self.data_dir.join("rust-shared");
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{module}.tsv"));
        let mut content = String::new();
        for it in items {
            let clean = |s: &str| s.replace(['\t', '\r', '\n'], " ");
            let _ = writeln!(
                content,
                "{}\t{}\t{}\t{}\t{}\t{}",
                clean(&it.id),
                clean(&it.title),
                clean(&it.summary),
                clean(&it.status),
                clean(&it.endpoint),
                it.updated_at
            );
        }
        crate::files::save_text(&path, &content)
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

fn load_module_records(data_dir: &Path, module: &str) -> Vec<SharedRecord> {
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
            Some(SharedRecord {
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

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

pub fn render_shared_pane(store: &SharedStore, module_id: &str) -> String {
    let meta = find_module(module_id).unwrap_or(&SHARED_MODULES[0]);
    let items = store.items(meta.id);

    let mut siblings = String::new();
    for m in SHARED_MODULES.iter().filter(|m| m.group == meta.group) {
        let pressed = m.id == meta.id;
        let _ = write!(
            siblings,
            r#"<button type="button" id="shared-tab-{id}" data-action="shared-{id}" aria-pressed="{pressed}" tabindex="{}">{name}</button>"#,
            if pressed { 0 } else { -1 },
            id = m.id,
            name = m.name
        );
    }

    let mut cards = String::new();
    if items.is_empty() {
        let _ = write!(
            cards,
            r#"<div class="shared-item-card" style="grid-column:1/-1;"><h3>暂无{}记录</h3><p>在上方填写名称与地址后点击「新增记录」，数据将原子保存到本机配置目录并与 <code>rust/app --native-api</code>（<code>/api/{}/list</code>）互通。</p></div>"#,
            meta.name, meta.id
        );
    } else {
        for item in items {
            let _ = write!(
                cards,
                r#"<article class="shared-item-card"><div class="shared-item-head"><h3>{}</h3><button type="button" class="icon-button" data-action="shared-del-{}" aria-label="删除记录" title="删除">{}</button></div><p>{}</p><div class="shared-item-meta"><span>{}</span><span>状态: {}</span></div></article>"#,
                esc(&item.title),
                esc(&item.id),
                icons::svg("clear", 14),
                esc(&item.summary),
                esc(&item.endpoint),
                esc(&item.status),
            );
        }
    }

    let probe_banner = match store.probe_status.get(meta.id) {
        Some(msg) => format!(
            r#"<div class="stale-banner" role="status" style="margin-top:0;"><span id="shared-probe-status">{}</span></div>"#,
            esc(msg)
        ),
        None => String::new(),
    };

    format!(
        r#"<div class="workspace task-pane" id="tool-pane" role="region" aria-label="{name}"><div class="page-heading workspace-banner"><span class="tool-icon page-icon category-code" aria-hidden="true">{icon}</span><div class="page-title"><h1>{name}</h1></div><span class="card-open-badge">{group} · /api/{id}</span><button type="button" data-action="shared-probe" class="secondary-button">{scan}<span>连通探测</span></button><button type="button" data-action="nav-home" class="secondary-button">{back}<span>工作台</span></button></div><div style="display:grid;gap:14px;"><div class="segmented-control" role="group" aria-label="{group}栏目切换">{siblings}</div><div class="shared-create-bar"><input id="shared-new-title" type="text" aria-label="条目标题" placeholder="条目名称（如：{name}示例）" value="{dt}"><input id="shared-new-endpoint" type="text" aria-label="地址或标识" placeholder="{hint}" value="{de}"><input id="shared-new-summary" type="text" aria-label="备注说明" placeholder="简短说明…" value="{ds}"><button type="button" id="shared-add" data-action="shared-add" class="run-button">{plus}<span>新增记录</span></button></div>{probe_banner}<div class="shared-workspace-grid">{cards}</div><div style="font:12px var(--font-mono);color:var(--subtle);padding:4px 2px;">本地共享存储目录：{dir} · 后端路由：POST /api/{id}/{{list,upsert,remove,probe}}</div></div></div>"#,
        name = meta.name,
        id = meta.id,
        group = meta.group,
        icon = icons::svg(meta.icon, 20),
        scan = icons::svg("scan-line", 14),
        back = icons::svg("arrow-left", 14),
        plus = icons::svg("plus", 14),
        hint = esc(meta.endpoint_hint),
        dt = esc(&store.draft_title),
        de = esc(&store.draft_endpoint),
        ds = esc(&store.draft_summary),
        dir = esc(&store.data_dir.display().to_string()),
    )
}
