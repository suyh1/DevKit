mod original;
mod portal;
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
    if args.next().as_deref() == Some(std::ffi::OsStr::new("--portal-preview")) {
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
