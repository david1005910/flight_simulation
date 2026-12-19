//! Map3D Studio's server: `server.mjs` in Rust. The standalone binary (`npm start`) and the
//! desktop app (Tauri) both run it through [`serve`].

mod units;

use std::net::SocketAddr;

use axum::serve::ListenerExt;

pub use units::set_settings;

/// The port and host as server.mjs reads them: `Number(PORT) || 5173`, `MAP3D_HOST`.
pub fn port_from_env() -> Result<u16, String> {
    let raw = std::env::var("PORT").unwrap_or_default();
    let n = core_rs::port::num(serde_json::json!(raw), f64::NEG_INFINITY, f64::INFINITY)
        .ok()
        .flatten()
        .unwrap_or(f64::NAN);
    if n == 0.0 || n.is_nan() {
        return Ok(5173);
    }
    match u16::try_from(n as i64) {
        Ok(p) if n.fract() == 0.0 && n >= 0.0 => Ok(p),
        _ => Err(format!(
            "RangeError [ERR_SOCKET_BAD_PORT]: options.port should be >= 0 and < 65536. Received {raw}."
        )),
    }
}

/// A bound listener: `host` as given (a name is looked up), or every address (IPv6 and IPv4,
/// as Node's default `::`) when there is none.
pub async fn bind(host: Option<&str>, port: u16) -> std::io::Result<tokio::net::TcpListener> {
    let addr = match host.filter(|h| !h.is_empty()) {
        Some(h) => tokio::net::lookup_host((h, port))
            .await?
            .next()
            .ok_or_else(|| {
                std::io::Error::new(
                    std::io::ErrorKind::NotFound,
                    format!("getaddrinfo ENOTFOUND {h}"),
                )
            })?,
        None => SocketAddr::from((std::net::Ipv6Addr::UNSPECIFIED, port)),
    };
    let socket = socket2::Socket::new(
        socket2::Domain::for_address(addr),
        socket2::Type::STREAM,
        None,
    )?;
    if addr.is_ipv6() && host.is_none_or(str::is_empty) {
        socket.set_only_v6(false)?;
    }
    socket.set_reuse_address(true)?;
    socket.set_nonblocking(true)?;
    socket.bind(&addr.into())?;
    socket.listen(511)?;
    tokio::net::TcpListener::from_std(socket.into())
}

/// Serve on `listener` until `shutdown` finishes; prints server.mjs's two start-up lines first.
pub async fn serve(
    listener: tokio::net::TcpListener,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> std::io::Result<()> {
    let port = listener.local_addr()?.port();
    println!("{}", units::startup_lines(port));
    let listener = listener.tap_io(|tcp| {
        let _ = tcp.set_nodelay(true);
    });
    axum::serve(listener, units::router())
        .with_graceful_shutdown(shutdown)
        .await
}
