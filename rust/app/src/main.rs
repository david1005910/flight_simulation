//! `npm start`: Map3D Studio's server on `PORT` (default 5173) and `MAP3D_HOST`.

#[tokio::main]
async fn main() {
    let port = map3d_server::port_from_env().unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1);
    });
    let host = std::env::var("MAP3D_HOST").ok();
    let listener = map3d_server::bind(host.as_deref(), port)
        .await
        .unwrap_or_else(|e| {
            eprintln!("Error: listen {e}");
            std::process::exit(1);
        });
    if let Err(e) = map3d_server::serve(listener, shutdown_signal()).await {
        eprintln!("{e}");
        std::process::exit(1);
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
