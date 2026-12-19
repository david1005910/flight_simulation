//! Written by `rust-anything app lift`: every route is answered in Rust.

use std::collections::HashMap;

use axum::Router;
use axum::extract::Request;
use axum::response::Response;
use axum::routing::{any, get};

mod core;

pub use core::{set_settings, startup_lines};

pub fn router() -> Router {
    Router::new()
        .route("/api/feedback", any(route_1))
        .route("/api/status", get(route_0).fallback(fallback))
        .route("/api/visitors", any(route_2))
        .fallback(fallback)
}

async fn route_0(req: Request) -> Response {
    core::handle("GET /api/status", HashMap::new(), req).await
}

async fn route_1(req: Request) -> Response {
    core::handle("/api/feedback", HashMap::new(), req).await
}

async fn route_2(req: Request) -> Response {
    core::handle("/api/visitors", HashMap::new(), req).await
}

async fn fallback(req: Request) -> Response {
    core::handle("*", HashMap::new(), req).await
}
