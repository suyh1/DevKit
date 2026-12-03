mod original;
mod portal;
mod shared_api;
mod units;

use std::net::SocketAddr;
use std::path::Path;

use axum::serve::ListenerExt;
use original::shutdown_signal;

#[tokio::main]
async fn main() -> std::io::Result<()> {
    let port = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    // Both the isolated parity runner and the read-only preview are loopback-only.
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port))).await?;
    let mut args = std::env::args_os().skip(1);
    let first_arg = args.next();
    if first_arg.as_deref() == Some(std::ffi::OsStr::new("--native-api")) {
        let data_dir = shared_api::SharedApiState::default_data_dir();
        let password = std::env::var("DEVKIT_PROJECT_PASSWORD")
            .ok()
            .filter(|s| !s.is_empty());
        let state = shared_api::SharedApiState::open(data_dir.clone(), password);
        let app = shared_api::router(state);
        println!(
            "DevKit 原生 Rust 23 共享栏目服务：http://{} (数据目录: {})",
            listener.local_addr()?,
            data_dir.display()
        );
        return axum::serve(listener, app)
            .with_graceful_shutdown(shutdown_signal())
            .await;
    }
    if first_arg.as_deref() == Some(std::ffi::OsStr::new("--portal-preview")) {
        let directory = args
            .next()
            .filter(|_| args.next().is_none())
            .ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::InvalidInput,
                    "用法：start --portal-preview <dist>",
                )
            })?;
        let assets = portal::Assets::open(Path::new(&directory)).await?;
        let app = axum::Router::new()
            .fallback(portal::preview_unavailable)
            .layer(axum::middleware::from_fn_with_state(
                Some(assets),
                portal::serve,
            ));
        println!("DevKit 只读门户预览：http://{}", listener.local_addr()?);
        return axum::serve(listener, app)
            .with_graceful_shutdown(shutdown_signal())
            .await;
    }
    original::report_fallbacks();
    let original = original::Original::start().await;
    let assets = portal::Assets::load(&original).await;
    let app = units::router()
        .layer(axum::middleware::from_fn_with_state(assets, portal::serve))
        .with_state(original.clone());
    let listener = listener.tap_io(|tcp| {
        let _ = tcp.set_nodelay(true);
    });
    let result = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await;
    original.stop();
    result
}
