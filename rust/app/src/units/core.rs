//! Glue from the front door to `core-rs`: the whole Map3D Studio server (`server.mjs`) in Rust.
//! The pure logic is `core_rs::port`; this file does what server.mjs does around it: the routes,
//! the outgoing calls with their cache and daily limits, the Nominatim gate, the tile and map
//! proxies, Overpass, feedback and visitor files, and static files.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::body::{Body, to_bytes};
use axum::extract::Request;
use axum::http::{HeaderValue, Method, StatusCode, header};
use axum::response::Response;
use core_rs::{js, port};
use futures::future::{BoxFuture, FutureExt, join_all};
use indexmap::IndexMap;
use serde_json::{Map, Value as V, json};

// ── 설정 ──

struct Keys {
    vworld: String,
    data_go: String,
    subway: String,
    bus: String,
    naver_id: String,
    naver_secret: String,
    google: String,
    referer: String,
}

struct Config {
    root: String,
    keys: Keys,
    upstream: String,
    data_dir: PathBuf,
}

/// Settings the embedding app gives (the desktop app's MAP3D_* values): they win over the
/// process environment, which a running app should not change.
static SETTINGS: std::sync::OnceLock<HashMap<String, String>> = std::sync::OnceLock::new();

/// Give the server its settings before it starts (`MAP3D_ROOT`, `MAP3D_ENV_FILE`, ...).
pub fn set_settings(pairs: HashMap<String, String>) -> Result<(), HashMap<String, String>> {
    SETTINGS.set(pairs)
}

fn setting(k: &str) -> Option<String> {
    SETTINGS
        .get()
        .and_then(|m| m.get(k).cloned())
        .or_else(|| std::env::var(k).ok())
}

/// The web app folder (index.html, js/, css/), ending with `/` as server.mjs's `root` does:
/// `MAP3D_ROOT`, else the folder the server is started in (`npm start` runs in the repository).
fn app_root() -> String {
    let dir = setting("MAP3D_ROOT").unwrap_or_else(|| ".".into());
    let dir = std::fs::canonicalize(&dir).unwrap_or_else(|_| PathBuf::from(&dir));
    let text = dir.to_string_lossy().replace('\\', "/");
    let text = text.strip_prefix("//?/").unwrap_or(&text).to_string();
    if text.ends_with('/') {
        text
    } else {
        format!("{text}/")
    }
}

static CONFIG: LazyLock<Config> = LazyLock::new(|| {
    let root = app_root();
    let env_file = setting("MAP3D_ENV_FILE").unwrap_or_else(|| format!("{root}.env"));
    let mut env: HashMap<String, String> = std::env::vars().collect();
    env.extend(SETTINGS.get().cloned().unwrap_or_default());
    if let Ok(text) = std::fs::read_to_string(&env_file)
        && let Ok(V::Object(parsed)) = port::parse_env(text)
    {
        for (k, v) in parsed {
            env.entry(k)
                .or_insert_with(|| v.as_str().unwrap_or("").to_string());
        }
    }
    let var = |k: &str| env.get(k).cloned().filter(|v| !v.is_empty());
    let keys = Keys {
        vworld: var("VWORLD_KEY").unwrap_or_default(),
        data_go: var("DATA_GO_KR_KEY").unwrap_or_default(),
        subway: var("SEOUL_SUBWAY_KEY").unwrap_or_default(),
        bus: var("SEOUL_BUS_KEY")
            .or_else(|| var("DATA_GO_KR_KEY"))
            .unwrap_or_default(),
        naver_id: var("NAVER_CLIENT_ID").unwrap_or_default(),
        naver_secret: var("NAVER_CLIENT_SECRET").unwrap_or_default(),
        google: var("GOOGLE_MAPS_KEY").unwrap_or_default(),
        referer: var("VWORLD_DOMAIN").unwrap_or_else(|| "http://localhost".into()),
    };
    let data_dir =
        var("MAP3D_DATA_DIR").map_or_else(|| PathBuf::from(format!("{root}data")), PathBuf::from);
    Config {
        root,
        keys,
        upstream: var("MAP3D_UPSTREAM").unwrap_or_default(),
        data_dir,
    }
});

fn keys() -> &'static Keys {
    &CONFIG.keys
}

/// The two lines server.mjs prints once it listens.
pub fn startup_lines(port: u16) -> String {
    let s = status();
    let skip = ["feedback", "visitors", "naverClientId", "googleMapsKey"];
    let list = s
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| !skip.contains(&k.as_str()));
    let list: Vec<String> = list
        .map(|(k, v)| {
            format!(
                "{k}={}",
                if truthy(v) {
                    "있음"
                } else {
                    "없음(공개 데이터로 대체)"
                }
            )
        })
        .collect();
    format!(
        "Map3D Studio: http://localhost:{port}/\n공공데이터 키: {}",
        list.join(", ")
    )
}

// ── JS 값 ──

fn und() -> V {
    js::undefined()
}

fn nullish(v: &V) -> bool {
    v.is_null() || js::is_undefined(v)
}

fn truthy(v: &V) -> bool {
    match v {
        V::Null => false,
        V::Bool(b) => *b,
        V::Number(n) => n.as_f64() != Some(0.0),
        V::String(t) => !t.is_empty(),
        V::Array(_) => true,
        V::Object(_) => {
            !js::is_undefined(v) && js::as_number(v).is_none_or(|f| f != 0.0 && !f.is_nan())
        }
    }
}

fn prop(v: &V, k: &str) -> V {
    v.as_object()
        .and_then(|o| o.get(k).cloned())
        .unwrap_or_else(und)
}

/// `String(v)` for the values the server writes into URLs and messages.
fn text(v: &V) -> String {
    match v {
        V::String(t) => t.clone(),
        V::Null => "null".into(),
        V::Bool(b) => b.to_string(),
        _ if js::is_undefined(v) => "undefined".into(),
        _ => match (js::as_number(v), js::string_units(v)) {
            (Some(f), _) => js::number_to_string(f),
            (_, Some(u)) => String::from_utf16_lossy(&u),
            _ if v.is_array() => v
                .as_array()
                .into_iter()
                .flatten()
                .map(|e| if nullish(e) { String::new() } else { text(e) })
                .collect::<Vec<_>>()
                .join(","),
            _ => "[object Object]".into(),
        },
    }
}

fn num_v(n: Option<f64>) -> V {
    n.map_or(V::Null, js::number)
}

/// `num(p[k], lo, hi)`
fn num(p: &V, k: &str, lo: f64, hi: f64) -> Option<f64> {
    port::num(prop(p, k), lo, hi).ok().flatten()
}

/// `String(p[k] || '')`
fn param(p: &V, k: &str) -> String {
    let v = prop(p, k);
    if truthy(&v) { text(&v) } else { String::new() }
}

fn js_trim(t: &str) -> &str {
    t.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

/// `text.slice(0, n)` in UTF-16 units (a cut surrogate stays a lone one, as in JS).
fn slice16(t: &str, n: usize) -> V {
    let u: Vec<u16> = t.encode_utf16().collect();
    js::utf16_string(&u[..n.min(u.len())])
}

/// `JSON.stringify(v)`: undefined members dropped (null in arrays), NaN and Infinity as null,
/// numbers as JS prints them, lone surrogates escaped.
fn stringify(v: &V) -> String {
    let mut out = String::new();
    write_json(v, &mut out);
    out
}

fn write_json(v: &V, out: &mut String) {
    if let Some(units) = v
        .as_object()
        .filter(|o| o.len() == 1 && o.contains_key("$utf16"))
        .and(js::string_units(v))
    {
        out.push('"');
        for c in char::decode_utf16(units.iter().copied()) {
            match c {
                Ok(c) => {
                    let one = serde_json::to_string(&c.to_string()).unwrap_or_default();
                    out.push_str(&one[1..one.len() - 1]);
                }
                Err(e) => out.push_str(&format!("\\u{:04x}", e.unpaired_surrogate())),
            }
        }
        out.push('"');
        return;
    }
    match v {
        V::Number(n) => out.push_str(&js::number_to_string(n.as_f64().unwrap_or(0.0))),
        V::Array(a) => {
            out.push('[');
            for (i, e) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if js::is_undefined(e) {
                    out.push_str("null")
                } else {
                    write_json(e, out)
                }
            }
            out.push(']');
        }
        V::Object(_) if js::is_undefined(v) => out.push_str("null"),
        V::Object(_) if js::as_number(v).is_some() => {
            let f = js::as_number(v).unwrap_or(f64::NAN);
            out.push_str(&if f.is_finite() {
                js::number_to_string(f)
            } else {
                "null".into()
            });
        }
        V::Object(o) => {
            out.push('{');
            let mut first = true;
            for (k, e) in o.iter().filter(|(_, e)| !js::is_undefined(e)) {
                if !std::mem::take(&mut first) {
                    out.push(',');
                }
                out.push_str(&serde_json::to_string(k).unwrap_or_default());
                out.push(':');
                write_json(e, out);
            }
            out.push('}');
        }
        other => out.push_str(&serde_json::to_string(other).unwrap_or_default()),
    }
}

/// `JSON.parse(text)` as JS holds the result: array-index keys first.
fn js_parse(t: &str) -> Result<V, String> {
    fn order(v: V) -> V {
        match v {
            V::Array(a) => V::Array(a.into_iter().map(order).collect()),
            V::Object(o) => {
                let index = |k: &str| {
                    k.parse::<u32>()
                        .ok()
                        .filter(|i| i.to_string() == k && *i < u32::MAX)
                };
                let mut ints: Vec<(u32, String, V)> = Vec::new();
                let mut rest = Map::new();
                for (k, v) in o {
                    match index(&k) {
                        Some(i) => ints.push((i, k, order(v))),
                        None => drop(rest.insert(k, order(v))),
                    }
                }
                ints.sort_by_key(|e| e.0);
                V::Object(
                    ints.into_iter()
                        .map(|(_, k, v)| (k, v))
                        .chain(rest)
                        .collect(),
                )
            }
            other => other,
        }
    }
    serde_json::from_str::<V>(t)
        .map(order)
        .map_err(|e| e.to_string())
}

fn obj(pairs: Vec<(&str, V)>) -> V {
    V::Object(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

/// `qs({...})` through the port.
fn qs(pairs: Vec<(&str, V)>) -> String {
    port::qs(obj(pairs)).unwrap_or_default()
}

// ── 오류·응답 ──

#[derive(Debug)]
struct ApiError {
    status: Option<u16>,
    message: String,
}

type Res<T> = Result<T, ApiError>;

fn fail(status: u16, message: impl Into<String>) -> ApiError {
    ApiError {
        status: Some(status),
        message: message.into(),
    }
}

/// An error the port returned (`"Class: message"`), with the status server.mjs gives it.
fn from_port(e: String, status: Option<u16>) -> ApiError {
    let message = e
        .split_once(": ")
        .map_or(e.as_str(), |(_, m)| m)
        .to_string();
    ApiError { status, message }
}

fn send(code: u16, body: &V) -> Response {
    let mut res = Response::new(Body::from(stringify(body)));
    *res.status_mut() = StatusCode::from_u16(code).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
    let h = res.headers_mut();
    h.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json; charset=utf-8"),
    );
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    res
}

fn error_body(message: &str) -> V {
    json!({ "error": message })
}

fn bytes_response(
    code: u16,
    content_type: Option<&str>,
    cache: Option<&'static str>,
    body: Vec<u8>,
) -> Response {
    let mut res = Response::new(Body::from(body));
    *res.status_mut() = StatusCode::from_u16(code).unwrap_or(StatusCode::OK);
    if let Some(ct) = content_type.and_then(|c| HeaderValue::from_str(c).ok()) {
        res.headers_mut().insert(header::CONTENT_TYPE, ct);
    }
    if let Some(c) = cache {
        res.headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static(c));
    }
    res
}

// ── 바깥 호출 ──

static CLIENT: LazyLock<reqwest::Client> =
    LazyLock::new(|| client(reqwest::redirect::Policy::default()));
static NO_REDIRECT: LazyLock<reqwest::Client> =
    LazyLock::new(|| client(reqwest::redirect::Policy::none()));

fn client(policy: reqwest::redirect::Policy) -> reqwest::Client {
    // INFALLIBLE: a client with these options always builds (rustls, no system proxy lookup).
    reqwest::Client::builder()
        .no_proxy()
        .redirect(policy)
        .user_agent("node")
        .build()
        .expect("an HTTP client")
}

/// In the recording setup (`MAP3D_UPSTREAM`) calls go out one at a time, in the order made.
static OUT_QUEUE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Reply {
    status: u16,
    headers: reqwest::header::HeaderMap,
    body: Vec<u8>,
}

fn fetch_error(e: &reqwest::Error) -> ApiError {
    let message = if e.is_timeout() {
        "The operation was aborted due to timeout"
    } else {
        "fetch failed"
    };
    ApiError {
        status: None,
        message: message.into(),
    }
}

async fn fetch(
    url: &str,
    headers: &[(&str, &str)],
    timeout_ms: u64,
    post_form: Option<String>,
    follow: bool,
) -> Res<Reply> {
    let test = !CONFIG.upstream.is_empty();
    let _turn = if test {
        Some(OUT_QUEUE.lock().await)
    } else {
        None
    };
    let target = port::upstream_url(CONFIG.upstream.clone(), url.to_string())
        .map_err(|e| from_port(e, None))?;
    let c = if follow { &*CLIENT } else { &*NO_REDIRECT };
    let mut req = match &post_form {
        Some(body) => c
            .post(&target)
            .header(
                header::CONTENT_TYPE,
                "application/x-www-form-urlencoded;charset=UTF-8",
            )
            .body(body.clone()),
        None => c.get(&target),
    };
    req = req
        .header("accept-language", "*")
        .header("sec-fetch-mode", "cors")
        .timeout(Duration::from_millis(timeout_ms));
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let r = req.send().await.map_err(|e| fetch_error(&e))?;
    let (status, headers) = (r.status().as_u16(), r.headers().clone());
    let body = r.bytes().await.map_err(|e| fetch_error(&e))?.to_vec();
    Ok(Reply {
        status,
        headers,
        body,
    })
}

/// `Response.text()`: UTF-8 with replacement, a leading BOM dropped.
fn body_text(b: &[u8]) -> String {
    let t = String::from_utf8_lossy(b);
    t.strip_prefix('\u{feff}').unwrap_or(&t).to_string()
}

struct Opts<'a> {
    headers: &'a [(&'a str, &'a str)],
    ttl: u64,
    bucket: &'a str,
    limit: u32,
    timeout: u64,
}

const DEFAULT: Opts<'static> = Opts {
    headers: &[],
    ttl: 600_000,
    bucket: "default",
    limit: 5000,
    timeout: 15_000,
};

struct State {
    cache: IndexMap<String, (V, Instant)>,
    daily: HashMap<String, u32>,
    overpass: IndexMap<String, (V, Instant)>,
    photon_paused: Option<Instant>,
    nominatim_paused: Option<Instant>,
    vworld_down: Option<Instant>,
    visitors: Option<V>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| {
    Mutex::new(State {
        cache: IndexMap::new(),
        daily: HashMap::new(),
        overpass: IndexMap::new(),
        photon_paused: None,
        nominatim_paused: None,
        vworld_down: None,
        visitors: None,
    })
});

fn state() -> std::sync::MutexGuard<'static, State> {
    STATE
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn paused(until: Option<Instant>) -> bool {
    until.is_some_and(|u| Instant::now() < u)
}

/// `upstream(url, opts)`: a short memory cache and a per-bucket daily limit around a JSON GET.
async fn upstream(url: String, o: Opts<'_>) -> Res<V> {
    {
        let mut st = state();
        if let Some((body, until)) = st.cache.get(&url)
            && *until > Instant::now()
        {
            return Ok(body.clone());
        }
        let key = format!("{}:{}", o.bucket, chrono::Utc::now().format("%Y-%m-%d"));
        let n = st.daily.get(&key).copied().unwrap_or(0) + 1;
        if n > o.limit {
            return Err(fail(429, "daily limit"));
        }
        st.daily.insert(key, n);
    }
    let referer = keys().referer.as_str();
    let mut headers = vec![("accept", "application/json"), ("referer", referer)];
    headers.extend_from_slice(o.headers);
    let r = fetch(&url, &headers, o.timeout, None, true).await?;
    let t = body_text(&r.body);
    if !(200..300).contains(&r.status) {
        return Err(fail(
            502,
            format!("upstream HTTP {}: {}", r.status, text(&slice16(&t, 200))),
        ));
    }
    let body = js_parse(&t).map_err(|_| {
        fail(
            502,
            format!("upstream returned non-JSON: {}", text(&slice16(&t, 200))),
        )
    })?;
    let mut st = state();
    if port::cacheable(body.clone()).unwrap_or(false) {
        st.cache.insert(
            url,
            (body.clone(), Instant::now() + Duration::from_millis(o.ttl)),
        );
    }
    if st.cache.len() > 2000 {
        st.cache.shift_remove_index(0);
    }
    Ok(body)
}

fn data_go_items(j: &V) -> Res<Vec<V>> {
    port::data_go_items(j.clone()).map_err(|e| from_port(e, Some(502)))
}

/// Nominatim's policy: one call a second (1.1 s after the last one ended), in order.
static NOMINATIM: tokio::sync::Mutex<Option<Instant>> = tokio::sync::Mutex::const_new(None);

async fn nominatim_gate(job: BoxFuture<'_, Res<Vec<V>>>) -> Res<Vec<V>> {
    if paused(state().nominatim_paused) {
        return Ok(Vec::new());
    }
    let mut last = NOMINATIM.lock().await;
    if let Some(t) = *last {
        tokio::time::sleep_until((t + Duration::from_millis(1100)).into()).await;
    }
    let out = job.await;
    *last = Some(Instant::now());
    out
}

// ── API ──

fn need(ok: bool, what: &str) -> Res<()> {
    if ok { Ok(()) } else { Err(fail(503, what)) }
}

fn status() -> V {
    let k = keys();
    let (v, d, n) = (
        !k.vworld.is_empty(),
        !k.data_go.is_empty(),
        !k.naver_id.is_empty() && !k.naver_secret.is_empty(),
    );
    let or_null = |s: &str| {
        if s.is_empty() {
            V::Null
        } else {
            V::String(s.into())
        }
    };
    json!({
        "vworld": v, "vworldTiles": v, "register": d && v, "tour": d, "store": d, "medical": d, "bus": !k.bus.is_empty(),
        "naverRoute": n, "naverPano": !k.naver_id.is_empty(), "naverMap": n, "subwayLive": !k.subway.is_empty(),
        "naverClientId": or_null(&k.naver_id), "googleMap": !k.google.is_empty(), "googleMapsKey": or_null(&k.google),
        "feedback": true, "visitors": true,
    })
}

async fn search(p: V) -> Res<Vec<V>> {
    need(!keys().vworld.is_empty(), "VWORLD_KEY 없음")?;
    let q = slice16(&param(&p, "q"), 80);
    let vw = |kind: &'static str, extra: Vec<(&'static str, V)>| {
        let mut pairs = vec![
            ("service", json!("search")),
            ("request", json!("search")),
            ("version", json!("2.0")),
            ("crs", json!("EPSG:4326")),
        ];
        pairs.extend([
            ("size", json!(25)),
            ("page", json!(1)),
            ("query", q.clone()),
            ("type", json!(kind)),
            ("format", json!("json")),
        ]);
        pairs.push(("key", json!(keys().vworld)));
        pairs.extend(extra);
        let url = format!("https://api.vworld.kr/req/search?{}", qs(pairs));
        async move {
            match upstream(
                url,
                Opts {
                    bucket: "vworld",
                    ttl: 3_600_000,
                    timeout: 6000,
                    ..DEFAULT
                },
            )
            .await
            {
                Ok(j) => port::vworld_items(j).unwrap_or_else(|_| V::Array(Vec::new())),
                Err(e) => {
                    eprintln!("vworld {kind} {}", e.message);
                    V::Array(Vec::new())
                }
            }
        }
    };
    let (place, district, road, parcel) = futures::join!(
        vw("place", vec![]),
        vw("district", vec![("category", json!("L4"))]),
        vw("address", vec![("category", json!("road"))]),
        vw("address", vec![("category", json!("parcel"))]),
    );
    port::adapt_search(place, district, road, parcel).map_err(|e| from_port(e, None))
}

const UA: &str = "Map3DStudio/0.2 (self-hosted map viewer)";

async fn geocode(p: V) -> Res<V> {
    let q0 = js_trim(&param(&p, "q")).to_string();
    let q0 = text(&slice16(&q0, 100));
    if q0.is_empty() {
        return Ok(json!([]));
    }
    let near = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let headers: &[(&str, &str)] = &[("user-agent", UA), ("accept-language", "ko,en")];
    let photon = |q: String, extra: Vec<(&'static str, V)>| -> BoxFuture<'static, Vec<V>> {
        if paused(state().photon_paused) {
            return async { Vec::new() }.boxed();
        }
        let mut pairs = vec![
            ("q", json!(q)),
            ("limit", json!(10)),
            ("lat", num_v(near.0)),
            ("lon", num_v(near.1)),
        ];
        pairs.extend(extra);
        let url = format!("https://photon.komoot.io/api/?{}", qs(pairs));
        async move {
            let got = upstream(
                url,
                Opts {
                    headers,
                    bucket: "photon",
                    limit: 5000,
                    ttl: 3_600_000,
                    timeout: 5000,
                },
            )
            .await;
            match got.and_then(|j| port::adapt_photon(j).map_err(|e| from_port(e, None))) {
                Ok(list) => list,
                Err(e) => {
                    eprintln!("photon {}", e.message);
                    state().photon_paused = Some(Instant::now() + Duration::from_secs(60));
                    Vec::new()
                }
            }
        }
        .boxed()
    };
    let nominatim = |q: String| -> BoxFuture<'static, Vec<V>> {
        let url = format!(
            "https://nominatim.openstreetmap.org/search?{}",
            qs(vec![
                ("format", json!("jsonv2")),
                ("limit", json!(10)),
                ("accept-language", json!("ko")),
                ("q", json!(q))
            ])
        );
        async move {
            let job = async move {
                let j = upstream(
                    url,
                    Opts {
                        headers,
                        bucket: "nominatim",
                        limit: 3000,
                        ttl: 3_600_000,
                        timeout: 7000,
                    },
                )
                .await?;
                port::adapt_nominatim(j).map_err(|e| from_port(e, None))
            };
            nominatim_gate(job.boxed()).await.unwrap_or_else(|e| {
                eprintln!("nominatim {}", e.message);
                if ["HTTP 403", "HTTP 429", "HTTP 629"]
                    .iter()
                    .any(|c| e.message.contains(c))
                {
                    state().nominatim_paused = Some(Instant::now() + Duration::from_secs(15 * 60));
                }
                Vec::new()
            })
        }
        .boxed()
    };
    let wiki = |q: String, lang: &'static str| -> BoxFuture<'static, Vec<V>> {
        let pairs = vec![
            ("action", json!("query")),
            ("format", json!("json")),
            ("generator", json!("search")),
            ("gsrsearch", json!(q)),
        ];
        let pairs = [
            pairs,
            vec![
                ("gsrlimit", json!(5)),
                ("prop", json!("coordinates")),
                ("colimit", json!(5)),
                ("redirects", json!(1)),
            ],
        ]
        .concat();
        let url = format!("https://{lang}.wikipedia.org/w/api.php?{}", qs(pairs));
        async move {
            let got = upstream(
                url,
                Opts {
                    headers,
                    bucket: "wiki",
                    limit: 20000,
                    ttl: 86_400_000,
                    timeout: 5000,
                },
            )
            .await;
            got.and_then(|j| port::adapt_wiki(j, lang.into()).map_err(|e| from_port(e, None)))
                .unwrap_or_else(|e| {
                    eprintln!("wiki {}", e.message);
                    Vec::new()
                })
        }
        .boxed()
    };
    // /(역|station)$/i: without `u`, `i` folds ASCII letters only
    let is_station = {
        let t = js_trim(&q0);
        t.ends_with('역')
            || t.len() >= 7
                && t.is_char_boundary(t.len() - 7)
                && t[t.len() - 7..].eq_ignore_ascii_case("station")
    };
    for q in port::geocode_tries(q0.clone()).unwrap_or_default() {
        let qv = port::variants(q.clone()).unwrap_or_default();
        let last = qv.last().cloned().unwrap_or_default();
        // 순서: 브이월드 · Photon · (Nominatim) · 위키 — Nominatim은 줄 세운 뒤라 맨 나중에 나간다
        let mut jobs: Vec<BoxFuture<'static, Vec<V>>> = Vec::new();
        if !keys().vworld.is_empty() {
            for v in &qv {
                jobs.push(
                    search(json!({ "q": v }))
                        .map(|r| r.unwrap_or_default())
                        .boxed(),
                );
            }
        }
        jobs.push(photon(last.clone(), vec![]));
        let wiki_at = jobs.len();
        jobs.push(wiki(last.clone(), "ko"));
        if has_three_letters(&q) {
            jobs.push(wiki(q.clone(), "en"));
        }
        if is_station {
            jobs.push(photon(
                station_suffix(&q),
                vec![("osm_tag", json!("railway"))],
            ));
        }
        jobs.push(nominatim(last));
        let mut results = join_all(jobs).await;
        let nominatim_result = results.pop().unwrap_or_default();
        results.insert(wiki_at, nominatim_result);
        let all = V::Array(results.into_iter().flatten().collect());
        let near_lat = near.0;
        let kept = port::geocode_rank(
            q0.clone(),
            near_lat,
            near.1,
            json!(qv),
            all,
            truthy(&prop(&p, "debug")),
        )
        .map_err(|e| from_port(e, None))?;
        if let Some(kept) = kept {
            return Ok(V::Array(kept));
        }
    }
    Ok(json!([]))
}

/// `/[a-z]{3}/i.test(q)`
fn has_three_letters(q: &str) -> bool {
    q.as_bytes()
        .windows(3)
        .any(|w| w.iter().all(u8::is_ascii_alphabetic))
}

/// `q.replace(/\s*station$/i, ' station')`
fn station_suffix(q: &str) -> String {
    let n = q.len();
    if n >= 7 && q.is_char_boundary(n - 7) && q[n - 7..].eq_ignore_ascii_case("station") {
        let head = q[..n - 7].trim_end_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
        return format!("{head} station");
    }
    q.to_string()
}

async fn address(lat: Option<f64>, lon: Option<f64>) -> Res<V> {
    need(!keys().vworld.is_empty(), "VWORLD_KEY 없음")?;
    let point = format!("{},{}", text(&num_v(lon)), text(&num_v(lat)));
    let pairs = vec![
        ("service", json!("address")),
        ("request", json!("getAddress")),
        ("version", json!("2.0")),
        ("crs", json!("epsg:4326")),
    ];
    let pairs = [
        pairs,
        vec![
            ("point", json!(point)),
            ("type", json!("both")),
            ("format", json!("json")),
            ("key", json!(keys().vworld)),
        ],
    ]
    .concat();
    let j = upstream(
        format!("https://api.vworld.kr/req/address?{}", qs(pairs)),
        Opts {
            bucket: "vworld",
            ..DEFAULT
        },
    )
    .await?;
    port::adapt_address(j).map_err(|e| from_port(e, None))
}

async fn reverse(p: V) -> Res<V> {
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let (Some(la), Some(lo)) = (lat, lon) else {
        return Err(fail(400, "좌표"));
    };
    if !keys().vworld.is_empty() {
        match address(lat, lon).await {
            Ok(v) => return Ok(v),
            Err(e) => eprintln!("vworld address {}", e.message),
        }
    }
    let pairs = vec![
        ("format", json!("jsonv2")),
        ("lat", json!(to_fixed6(la))),
        ("lon", json!(to_fixed6(lo))),
        ("zoom", json!(18)),
        ("accept-language", json!("ko")),
    ];
    let url = format!("https://nominatim.openstreetmap.org/reverse?{}", qs(pairs));
    let j = upstream(
        url,
        Opts {
            headers: &[("user-agent", UA)],
            bucket: "nominatim",
            limit: 3000,
            ttl: 86_400_000,
            ..DEFAULT
        },
    )
    .await?;
    port::adapt_reverse(j).map_err(|e| from_port(e, None))
}

/// `n.toFixed(6)` for a coordinate already checked to be finite and in range.
fn to_fixed6(n: f64) -> String {
    let exact = format!("{:.1100}", n.abs());
    let (int, frac) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut digits: Vec<u8> = format!("0{int}{}", &frac[..6]).into_bytes();
    let mut carry = frac.as_bytes()[6] >= b'5';
    let mut i = digits.len();
    while carry {
        i -= 1;
        carry = digits[i] == b'9';
        digits[i] = if carry { b'0' } else { digits[i] + 1 };
    }
    let all = String::from_utf8_lossy(&digits).into_owned();
    let all = all
        .strip_prefix('0')
        .filter(|t| t.len() > 6)
        .map_or(all.clone(), str::to_string);
    let (head, tail) = all.split_at(all.len() - 6);
    format!("{}{head}.{tail}", if n < 0.0 { "-" } else { "" })
}

async fn register(p: V) -> Res<V> {
    need(
        !keys().vworld.is_empty() && !keys().data_go.is_empty(),
        "VWORLD_KEY·DATA_GO_KR_KEY 필요",
    )?;
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let filter = format!("POINT({} {})", text(&num_v(lon)), text(&num_v(lat)));
    let pairs = vec![
        ("service", json!("data")),
        ("request", json!("GetFeature")),
        ("data", json!("LP_PA_CBND_BUBUN")),
        ("geomFilter", json!(filter)),
    ];
    let pairs = [
        pairs,
        vec![
            ("geometry", json!("false")),
            ("attribute", json!("true")),
            ("crs", json!("EPSG:4326")),
            ("format", json!("json")),
            ("key", json!(keys().vworld)),
        ],
    ]
    .concat();
    let parcel = upstream(
        format!("https://api.vworld.kr/req/data?{}", qs(pairs)),
        Opts {
            bucket: "vworld",
            ttl: 86_400_000,
            ..DEFAULT
        },
    )
    .await?;
    let info = port::parcel_info(parcel).map_err(|e| from_port(e, None))?;
    let (pnu, addr) = (prop(&info, "pnu"), prop(&info, "addr"));
    if !truthy(&pnu) {
        return Ok(json!({ "pnu": null, "items": [], "source": "register" }));
    }
    let Some(pnu_text) = pnu.as_str() else {
        return Err(ApiError {
            status: None,
            message: "pnu.slice is not a function".into(),
        });
    };
    let mut pairs = vec![("serviceKey", json!(keys().data_go))];
    if let Ok(V::Object(parts)) = port::pnu_query(pnu_text.to_string()) {
        let keys_: Vec<(String, V)> = parts.into_iter().collect();
        for (k, v) in keys_ {
            pairs.push((Box::leak(k.into_boxed_str()), v));
        }
    }
    pairs.extend([
        ("numOfRows", json!(30)),
        ("pageNo", json!(1)),
        ("_type", json!("json")),
    ]);
    let url = format!(
        "https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?{}",
        qs(pairs)
    );
    let j = upstream(
        url,
        Opts {
            bucket: "datago",
            ttl: 86_400_000,
            limit: 9000,
            ..DEFAULT
        },
    )
    .await?;
    let items =
        port::adapt_register(V::Array(data_go_items(&j)?)).map_err(|e| from_port(e, None))?;
    Ok(obj(vec![
        ("pnu", pnu),
        ("address", addr),
        ("items", V::Array(items)),
        ("source", json!("register")),
    ]))
}

fn tour_base() -> Vec<(&'static str, V)> {
    vec![
        ("serviceKey", json!(keys().data_go)),
        ("MobileOS", json!("ETC")),
        ("MobileApp", json!("Map3DStudio")),
        ("_type", json!("json")),
    ]
}

async fn tour(p: V) -> Res<V> {
    need(!keys().data_go.is_empty(), "DATA_GO_KR_KEY 없음")?;
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let radius = num(&p, "radius", 100.0, 20000.0).unwrap_or(1000.0);
    let mut pairs = tour_base();
    pairs.extend([
        ("mapX", num_v(lon)),
        ("mapY", num_v(lat)),
        ("radius", json!(radius)),
        ("arrange", json!("E")),
        ("numOfRows", json!(200)),
    ]);
    pairs.extend([("pageNo", json!(1)), ("contentTypeId", prop(&p, "type"))]);
    let url = format!(
        "https://apis.data.go.kr/B551011/KorService2/locationBasedList2?{}",
        qs(pairs)
    );
    let j = upstream(
        url,
        Opts {
            bucket: "datago",
            limit: 9000,
            ..DEFAULT
        },
    )
    .await?;
    Ok(V::Array(
        port::adapt_tour(V::Array(data_go_items(&j)?)).map_err(|e| from_port(e, None))?,
    ))
}

async fn tourphotos(p: V) -> Res<V> {
    need(!keys().data_go.is_empty(), "DATA_GO_KR_KEY 없음")?;
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let radius = num(&p, "radius", 100.0, 5000.0)
        .unwrap_or(800.0)
        .min(5000.0);
    let opts = || Opts {
        bucket: "datago",
        limit: 9000,
        ttl: 86_400_000,
        ..DEFAULT
    };
    let mut places = Vec::new();
    for kind in [12, 14, 15] {
        let mut pairs = tour_base();
        pairs.extend([
            ("mapX", num_v(lon)),
            ("mapY", num_v(lat)),
            ("radius", json!(radius)),
            ("arrange", json!("E")),
            ("numOfRows", json!(30)),
        ]);
        pairs.extend([("pageNo", json!(1)), ("contentTypeId", json!(kind))]);
        let url = format!(
            "https://apis.data.go.kr/B551011/KorService2/locationBasedList2?{}",
            qs(pairs)
        );
        if let Ok(j) = upstream(url, opts()).await {
            places.extend(data_go_items(&j)?);
        }
    }
    let pick = port::tour_photo_pick(V::Array(places)).map_err(|e| from_port(e, None))?;
    let mut out = Vec::new();
    for batch in pick.chunks(6) {
        let jobs = batch.iter().map(|it| {
            let mut pairs = tour_base();
            pairs.extend([
                ("contentId", prop(it, "contentid")),
                ("imageYN", json!("Y")),
                ("numOfRows", json!(100)),
                ("pageNo", json!(1)),
            ]);
            let url = format!(
                "https://apis.data.go.kr/B551011/KorService2/detailImage2?{}",
                qs(pairs)
            );
            async move {
                let imgs = match upstream(url, opts()).await {
                    Ok(j) => data_go_items(&j)?,
                    Err(_) => Vec::new(),
                };
                port::tour_photo_place(it.clone(), V::Array(imgs)).map_err(|e| from_port(e, None))
            }
        });
        for place in join_all(jobs).await {
            let place = place?;
            if !place.is_null() {
                out.push(place);
            }
        }
    }
    Ok(V::Array(
        port::tour_photo_sort(V::Array(out)).map_err(|e| from_port(e, None))?,
    ))
}

async fn store(p: V) -> Res<V> {
    need(!keys().data_go.is_empty(), "DATA_GO_KR_KEY 없음")?;
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let radius = num(&p, "radius", 50.0, 2000.0).unwrap_or(500.0).min(2000.0);
    let mut all = Vec::new();
    for page in 1..=5 {
        let pairs = vec![
            ("serviceKey", json!(keys().data_go)),
            ("radius", json!(radius)),
            ("cx", num_v(lon)),
            ("cy", num_v(lat)),
            ("type", json!("json")),
        ];
        let pairs = [
            pairs,
            vec![("numOfRows", json!(1000)), ("pageNo", json!(page))],
        ]
        .concat();
        let url = format!(
            "https://apis.data.go.kr/B553077/api/open/sdsc2/storeListInRadius?{}",
            qs(pairs)
        );
        let items = data_go_items(
            &upstream(
                url,
                Opts {
                    bucket: "datago",
                    limit: 9000,
                    ..DEFAULT
                },
            )
            .await?,
        )?;
        let full = items.len() >= 1000;
        all.extend(items);
        if !full {
            break;
        }
    }
    Ok(V::Array(
        port::adapt_store(V::Array(all)).map_err(|e| from_port(e, None))?,
    ))
}

async fn medical(p: V) -> Res<V> {
    need(!keys().data_go.is_empty(), "DATA_GO_KR_KEY 없음")?;
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let radius = num(&p, "radius", 50.0, 5000.0).unwrap_or(700.0).min(5000.0);
    let base = || {
        let pairs = vec![
            ("serviceKey", json!(keys().data_go)),
            ("xPos", num_v(lon)),
            ("yPos", num_v(lat)),
            ("radius", json!(radius)),
        ];
        qs([
            pairs,
            vec![
                ("numOfRows", json!(500)),
                ("pageNo", json!(1)),
                ("_type", json!("json")),
            ],
        ]
        .concat())
    };
    let opts = || Opts {
        bucket: "datago",
        limit: 9000,
        timeout: 45_000,
        ttl: 3_600_000,
        ..DEFAULT
    };
    let hosp_url = format!(
        "https://apis.data.go.kr/B551182/hospInfoServicev2/getHospBasisList?{}",
        base()
    );
    let once = || async {
        let j = upstream(hosp_url.clone(), opts()).await?;
        data_go_items(&j)?;
        Res::Ok(j)
    };
    // 심평원 서버가 자주 혼잡(resultCode 99)하므로 한 번 더 시도
    let h = match once().await {
        Err(e) if e.message.contains("혼잡") => {
            tokio::time::sleep(Duration::from_secs(2)).await;
            once().await?
        }
        other => other?,
    };
    let ph_url = format!(
        "https://apis.data.go.kr/B551182/pharmacyInfoService/getParmacyBasisList?{}",
        base()
    );
    let ph = match upstream(ph_url, opts())
        .await
        .and_then(|j| data_go_items(&j).map(|_| j))
    {
        Ok(j) => Some(j),
        Err(e) => {
            eprintln!("pharmacy {}", e.message);
            None
        }
    };
    let pharm = match &ph {
        Some(j) => V::Array(data_go_items(j)?),
        None => V::Null,
    };
    Ok(V::Array(
        port::adapt_medical(V::Array(data_go_items(&h)?), pharm).map_err(|e| from_port(e, None))?,
    ))
}

/// `encodeURIComponent`, which throws on a lone surrogate.
fn encode_component(v: &V) -> Res<String> {
    let units = js::string_units(v).unwrap_or_default();
    let t = String::from_utf16(&units).map_err(|_| ApiError {
        status: None,
        message: "URI malformed".into(),
    })?;
    let keep = |b: u8| b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b);
    Ok(t.bytes()
        .map(|b| {
            if keep(b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect())
}

async fn subway(p: V) -> Res<V> {
    let name = port::station_name(param(&p, "name")).map_err(|e| from_port(e, None))?;
    if !truthy(&name) {
        return Ok(json!([]));
    }
    need(!keys().subway.is_empty(), "SEOUL_SUBWAY_KEY 없음")?;
    let key = encode_component(&json!(keys().subway))?;
    let url = format!(
        "http://swopenapi.seoul.go.kr/api/subway/{key}/json/realtimeStationArrival/0/30/{}",
        encode_component(&name)?
    );
    let j = upstream(
        url,
        Opts {
            bucket: "subway",
            ttl: 20_000,
            timeout: 8000,
            ..DEFAULT
        },
    )
    .await?;
    Ok(V::Array(
        port::adapt_subway(j).map_err(|e| from_port(e, None))?,
    ))
}

fn bus_opts(ttl: u64) -> Opts<'static> {
    Opts {
        bucket: "bus",
        ttl,
        ..DEFAULT
    }
}

/// `String(p[k] || '').replace(/\D/g, '').slice(0, n)`
fn digits(p: &V, k: &str, n: usize) -> String {
    param(p, k)
        .chars()
        .filter(char::is_ascii_digit)
        .take(n)
        .collect()
}

async fn bus(p: V) -> Res<V> {
    need(!keys().bus.is_empty(), "SEOUL_BUS_KEY 없음")?;
    let (lat, lon) = (num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0));
    let radius = num(&p, "radius", 50.0, 1500.0).unwrap_or(700.0).min(1500.0);
    let pairs = vec![
        ("serviceKey", json!(keys().bus)),
        ("tmX", num_v(lon)),
        ("tmY", num_v(lat)),
        ("radius", json!(radius)),
        ("resultType", json!("json")),
    ];
    let j = upstream(
        format!(
            "http://ws.bus.go.kr/api/rest/stationinfo/getStationByPos?{}",
            qs(pairs)
        ),
        bus_opts(3_600_000),
    )
    .await?;
    Ok(V::Array(
        port::adapt_bus(j).map_err(|e| from_port(e, None))?,
    ))
}

async fn arrivals(p: V) -> Res<V> {
    need(!keys().bus.is_empty(), "SEOUL_BUS_KEY 없음")?;
    let pairs = vec![
        ("serviceKey", json!(keys().bus)),
        ("arsId", json!(digits(&p, "ars", 5))),
        ("resultType", json!("json")),
    ];
    let j = upstream(
        format!(
            "http://ws.bus.go.kr/api/rest/stationinfo/getStationByUid?{}",
            qs(pairs)
        ),
        bus_opts(20_000),
    )
    .await?;
    Ok(V::Array(
        port::adapt_arrivals(j).map_err(|e| from_port(e, None))?,
    ))
}

async fn busroute(p: V) -> Res<V> {
    need(!keys().bus.is_empty(), "SEOUL_BUS_KEY 없음")?;
    let id = digits(&p, "id", 12);
    let url = |what: &str| {
        format!(
            "http://ws.bus.go.kr/api/rest/busRouteInfo/{what}?{}",
            qs(vec![
                ("serviceKey", json!(keys().bus)),
                ("busRouteId", json!(id)),
                ("resultType", json!("json"))
            ])
        )
    };
    let (info, path) = futures::join!(
        upstream(url("getRouteInfo"), bus_opts(86_400_000)),
        upstream(url("getRoutePath"), bus_opts(86_400_000))
    );
    let r = port::adapt_busroute(id.clone(), info?, path?).map_err(|e| from_port(e, None))?;
    if r.is_null() {
        Err(fail(404, "노선 정보 없음"))
    } else {
        Ok(r)
    }
}

async fn buspos(p: V) -> Res<V> {
    need(!keys().bus.is_empty(), "SEOUL_BUS_KEY 없음")?;
    let pairs = vec![
        ("serviceKey", json!(keys().bus)),
        ("busRouteId", json!(digits(&p, "id", 12))),
        ("resultType", json!("json")),
    ];
    let j = upstream(
        format!(
            "http://ws.bus.go.kr/api/rest/buspos/getBusPosByRtid?{}",
            qs(pairs)
        ),
        bus_opts(10_000),
    )
    .await?;
    Ok(V::Array(
        port::adapt_buspos(j).map_err(|e| from_port(e, None))?,
    ))
}

/// `/^-?[\d.]+,-?[\d.]+$/`
fn is_coord(t: &str) -> bool {
    let part = |x: &str| {
        let x = x.strip_prefix('-').unwrap_or(x);
        !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit() || b == b'.')
    };
    t.split_once(',').is_some_and(|(a, b)| part(a) && part(b))
}

async fn overpass(p: V) -> Res<V> {
    let q = param(&p, "q");
    if !q.starts_with("[out:json]") || q.encode_utf16().count() > 4000 {
        return Err(fail(400, "잘못된 질의"));
    }
    if let Some((body, until)) = state().overpass.get(&q)
        && *until > Instant::now()
    {
        return Ok(body.clone());
    }
    let mirrors = [
        "https://overpass-api.de/api/interpreter",
        "https://overpass.private.coffee/api/interpreter",
    ];
    let mirrors = [
        &mirrors[..],
        &[
            "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
            "https://overpass.kumi.systems/api/interpreter",
        ],
    ]
    .concat();
    let form: String = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("data", &q)
        .finish();
    let mut last = String::from("undefined");
    for ep in mirrors {
        let host = url::Url::parse(ep)
            .ok()
            .and_then(|u| u.host_str().map(str::to_string))
            .unwrap_or_default();
        let headers = [("user-agent", UA), ("accept", "application/json")];
        let got = fetch(ep, &headers, 40_000, Some(form.clone()), true)
            .await
            .and_then(|r| {
                port::overpass_body(host.clone(), f64::from(r.status), body_text(&r.body))
                    .map_err(|e| from_port(e, None))
            });
        match got {
            Ok(body) => {
                let mut st = state();
                if st.overpass.len() > 200 {
                    st.overpass.shift_remove_index(0);
                }
                st.overpass.insert(
                    q,
                    (body.clone(), Instant::now() + Duration::from_secs(6 * 3600)),
                );
                return Ok(body);
            }
            Err(e) => {
                eprintln!("[overpass] {}", e.message);
                last = e.message;
            }
        }
    }
    Err(fail(502, format!("Overpass 서버 모두 실패 ({last})")))
}

async fn route(p: V) -> Res<V> {
    let k = keys();
    need(
        !k.naver_id.is_empty() && !k.naver_secret.is_empty(),
        "NAVER_CLIENT_ID/SECRET 없음",
    )?;
    let (s, g) = (param(&p, "start"), param(&p, "goal"));
    if !is_coord(&s) || !is_coord(&g) {
        return Err(fail(400, "좌표 형식"));
    }
    let url = format!(
        "https://maps.apigw.ntruss.com/map-direction/v1/driving?{}",
        qs(vec![
            ("start", json!(s)),
            ("goal", json!(g)),
            ("option", json!("trafast"))
        ])
    );
    let headers = [
        ("X-NCP-APIGW-API-KEY-ID", k.naver_id.as_str()),
        ("X-NCP-APIGW-API-KEY", k.naver_secret.as_str()),
    ];
    let j = upstream(
        url,
        Opts {
            headers: &headers,
            bucket: "naver",
            ttl: 300_000,
            ..DEFAULT
        },
    )
    .await?;
    port::adapt_route(j).map_err(|e| from_port(e, Some(404)))
}

/// What `api[name]` finds on a plain object for names that are not routes.
fn inherited(name: &str, p: &V) -> Option<Res<V>> {
    let cannot = || {
        Err(ApiError {
            status: None,
            message: "Cannot convert undefined or null to object".into(),
        })
    };
    Some(match name {
        "constructor" => Ok(p.clone()),
        "toString" => Ok(json!("[object Undefined]")),
        "toLocaleString" => Err(ApiError {
            status: None,
            message: "Object.prototype.toLocaleString called on null or undefined".into(),
        }),
        "__proto__" => Err(ApiError {
            status: None,
            message: "fn is not a function".into(),
        }),
        "valueOf" | "hasOwnProperty" | "isPrototypeOf" | "propertyIsEnumerable" => cannot(),
        "__defineGetter__" | "__defineSetter__" | "__lookupGetter__" | "__lookupSetter__" => {
            cannot()
        }
        _ => return None,
    })
}

async fn call(name: &str, p: V) -> Option<Res<V>> {
    Some(match name {
        "status" => Ok(status()),
        "search" => search(p).await.map(V::Array),
        "geocode" => geocode(p).await,
        "reverse" => reverse(p).await,
        "address" => address(num(&p, "lat", -90.0, 90.0), num(&p, "lon", -180.0, 180.0)).await,
        "register" => register(p).await,
        "tour" => tour(p).await,
        "tourphotos" => tourphotos(p).await,
        "store" => store(p).await,
        "medical" => medical(p).await,
        "subway" => subway(p).await,
        "bus" => bus(p).await,
        "arrivals" => arrivals(p).await,
        "busroute" => busroute(p).await,
        "buspos" => buspos(p).await,
        "overpass" => overpass(p).await,
        "route" => route(p).await,
        other => return inherited(other, &p),
    })
}

// ── 의견·방문자 ──

async fn feedback(req: Request) -> Res<Response> {
    let bytes = to_bytes(req.into_body(), 1 << 20).await.unwrap_or_default();
    let Ok(j) = js_parse(&String::from_utf8_lossy(&bytes)) else {
        return Ok(send(400, &json!({ "error": "bad json" })));
    };
    if nullish(&j) {
        let what = if j.is_null() { "null" } else { "undefined" };
        return Err(ApiError {
            status: None,
            message: format!("Cannot read properties of {what} (reading 'website')"),
        });
    }
    if truthy(&prop(&j, "website")) {
        return Ok(send(200, &json!({ "ok": true })));
    }
    let raw = prop(&j, "text");
    let t = js_trim(&if truthy(&raw) {
        text(&raw)
    } else {
        String::new()
    })
    .to_string();
    let t = slice16(&t, 500);
    if text(&t).is_empty() {
        return Ok(send(400, &json!({ "error": "empty" })));
    }
    let lang = prop(&j, "lang");
    let lang = if truthy(&lang) { lang } else { json!("") };
    let at = chrono::Utc::now()
        .format("%Y-%m-%dT%H:%M:%S%.3fZ")
        .to_string();
    let line = stringify(&obj(vec![("at", json!(at)), ("text", t), ("lang", lang)])) + "\n";
    let dir = CONFIG.data_dir.clone();
    let io = |e: std::io::Error| ApiError {
        status: None,
        message: e.to_string(),
    };
    tokio::fs::create_dir_all(&dir).await.map_err(io)?;
    use tokio::io::AsyncWriteExt;
    let mut f = tokio::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("feedback.jsonl"))
        .await
        .map_err(io)?;
    f.write_all(line.as_bytes()).await.map_err(io)?;
    Ok(send(200, &json!({ "ok": true })))
}

async fn visit(count: bool) -> Res<Response> {
    let io = |e: std::io::Error| ApiError {
        status: None,
        message: e.to_string(),
    };
    let dir = CONFIG.data_dir.clone();
    tokio::fs::create_dir_all(&dir).await.map_err(io)?;
    let file = dir.join("visitors.json");
    let loaded = state().visitors.clone();
    let mut v = match loaded {
        Some(v) => v,
        None => match tokio::fs::read_to_string(&file).await {
            Ok(t) => js_parse(&t).map_err(|e| ApiError {
                status: None,
                message: e,
            })?,
            Err(_) => json!({ "total": 0 }),
        },
    };
    if count {
        let total = js::as_number(&prop(&v, "total")).or_else(|| {
            prop(&v, "total")
                .as_str()
                .map(|t| t.trim().parse().unwrap_or(f64::NAN))
        });
        if let V::Object(o) = &mut v {
            o.insert("total".into(), js::number(total.unwrap_or(f64::NAN) + 1.0));
        }
        tokio::fs::write(&file, stringify(&v)).await.map_err(io)?;
    }
    state().visitors = Some(v.clone());
    Ok(send(200, &obj(vec![("total", prop(&v, "total"))])))
}

// ── 이미지 프록시 ──

fn image_or_error(r: Reply, label: &str, peek: usize) -> Response {
    let ct = r
        .headers
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    if !(200..300).contains(&r.status) || !ct.starts_with("image/") {
        let head = String::from_utf8_lossy(&r.body[..peek.min(r.body.len())]).into_owned();
        return send(502, &error_body(&format!("{label} {} {head}", r.status)));
    }
    bytes_response(200, Some(&ct), Some("public, max-age=86400"), r.body)
}

async fn nvstatic(url: &url::Url) -> Response {
    let k = keys();
    if k.naver_id.is_empty() || k.naver_secret.is_empty() {
        return send(503, &error_body("NAVER_CLIENT_ID/SECRET 없음"));
    }
    let q: Vec<(String, String)> = url
        .query_pairs()
        .map(|(a, b)| (a.into_owned(), b.into_owned()))
        .collect();
    let get = |k: &str| q.iter().find(|(a, _)| a == k).map(|(_, b)| b.clone());
    let number = |k: &str| {
        get(k).map_or(0.0, |t| {
            port::num(json!(t), f64::NEG_INFINITY, f64::INFINITY)
                .ok()
                .flatten()
                .unwrap_or(f64::NAN)
        })
    };
    let (maptype, level, w, h) = (
        get("maptype").unwrap_or_default(),
        number("level"),
        number("w"),
        number("h"),
    );
    let center = get("center").unwrap_or_default();
    let types = ["basic", "satellite", "satellite_base", "terrain"];
    if !types.contains(&maptype.as_str())
        || !(1.0..=20.0).contains(&level)
        || !(16.0..=1024.0).contains(&w)
        || !(16.0..=1024.0).contains(&h)
        || !is_coord(&center)
    {
        return send(400, &error_body("잘못된 요청"));
    }
    let lang = get("lang")
        .filter(|l| ["ko", "en", "ja", "zh"].contains(&l.as_str()))
        .unwrap_or_else(|| "ko".into());
    let format = if maptype.starts_with("satellite") {
        "jpg"
    } else {
        "png"
    };
    let pairs = vec![
        ("maptype", json!(maptype)),
        ("level", js::number(level)),
        ("w", js::number(w)),
        ("h", js::number(h)),
        ("center", json!(center)),
    ];
    let pairs = [
        pairs,
        vec![
            ("scale", json!(2)),
            ("format", json!(format)),
            ("lang", json!(lang)),
        ],
    ]
    .concat();
    let target = format!(
        "https://maps.apigw.ntruss.com/map-static/v2/raster?{}",
        qs(pairs)
    );
    let headers = [
        ("X-NCP-APIGW-API-KEY-ID", k.naver_id.as_str()),
        ("X-NCP-APIGW-API-KEY", k.naver_secret.as_str()),
    ];
    match fetch(&target, &headers, 15_000, None, true).await {
        Ok(r) => image_or_error(r, "naver static", 160),
        Err(e) => send(502, &error_body(&e.message)),
    }
}

async fn vwtile(layer: &str, z: &str, y: &str, x: &str) -> Response {
    let k = keys();
    if k.vworld.is_empty() {
        return send(503, &error_body("VWORLD_KEY 없음"));
    }
    if paused(state().vworld_down) {
        return send(503, &error_body("브이월드 서비스 점검 중"));
    }
    let ext = if layer == "Satellite" { "jpeg" } else { "png" };
    let target = format!(
        "https://api.vworld.kr/req/wmts/1.0.0/{}/{layer}/{z}/{y}/{x}.{ext}",
        k.vworld
    );
    match fetch(
        &target,
        &[("referer", k.referer.as_str())],
        15_000,
        None,
        false,
    )
    .await
    {
        Ok(r) if (300..400).contains(&r.status) => {
            let location = r
                .headers
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if location.to_ascii_lowercase().contains("notice") {
                state().vworld_down = Some(Instant::now() + Duration::from_secs(300));
                eprintln!("브이월드 점검 중(서비스 중단 안내로 이동) — 5분 동안 공개 지도로 대신");
            }
            send(503, &error_body("브이월드 서비스 점검 중"))
        }
        Ok(r) => image_or_error(r, "vworld tile", 120),
        Err(e) => send(502, &error_body(&e.message)),
    }
}

/// `/api/vwtile/{Base|Satellite|midnight|white|Hybrid}/{z}/{y}/{x}`
fn tile_parts(path: &str) -> Option<(&str, &str, &str, &str)> {
    let rest = path.strip_prefix("/api/vwtile/")?;
    let parts: Vec<&str> = rest.split('/').collect();
    let all_digits = |t: &str| !t.is_empty() && t.bytes().all(|b| b.is_ascii_digit());
    match parts[..] {
        [layer, z, y, x]
            if ["Base", "Satellite", "midnight", "white", "Hybrid"].contains(&layer)
                && all_digits(z)
                && z.len() <= 2
                && all_digits(y)
                && all_digits(x) =>
        {
            Some((layer, z, y, x))
        }
        _ => None,
    }
}

// ── 정적 파일 ──

async fn static_file(path: &str) -> Response {
    let Some(file) = port::static_target(CONFIG.root.clone(), path.to_string())
        .ok()
        .flatten()
    else {
        return bytes_response(403, None, None, Vec::new());
    };
    match tokio::fs::read(&file).await {
        Ok(body) => {
            let ext = file
                .rsplit('/')
                .next()
                .and_then(|b| b.rfind('.').filter(|i| *i > 0).map(|i| &b[i..]))
                .unwrap_or("");
            let types = [
                (".html", "text/html; charset=utf-8"),
                (".js", "text/javascript; charset=utf-8"),
                (".mjs", "text/javascript; charset=utf-8"),
            ];
            let more = [
                (".css", "text/css; charset=utf-8"),
                (".json", "application/json"),
                (".webmanifest", "application/manifest+json"),
            ];
            let images = [
                (".png", "image/png"),
                (".svg", "image/svg+xml"),
                (".ico", "image/x-icon"),
            ];
            let ct = types
                .iter()
                .chain(&more)
                .chain(&images)
                .find(|(e, _)| *e == ext)
                .map_or("application/octet-stream", |t| t.1);
            bytes_response(200, Some(ct), Some("no-cache"), body)
        }
        Err(_) => bytes_response(
            404,
            Some("text/plain; charset=utf-8"),
            None,
            b"Not found".to_vec(),
        ),
    }
}

/// `decodeURIComponent`: None where JS throws (a bad escape or bytes that are not UTF-8).
fn decode_component(t: &str) -> Option<String> {
    let b = t.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = b
                .get(i + 1..i + 3)
                .and_then(|h| std::str::from_utf8(h).ok())
                .and_then(|h| u8::from_str_radix(h, 16).ok())?;
            out.push(hex);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

// ── 입구 ──

/// `route` is the route as wired; every request is dispatched the way server.mjs does it.
pub async fn handle(_route: &str, _params: HashMap<String, String>, req: Request) -> Response {
    let raw = req
        .uri()
        .path_and_query()
        .map_or("/", |p| p.as_str())
        .to_string();
    let Some(url) = url::Url::parse("http://x")
        .ok()
        .and_then(|b| b.join(&raw).ok())
    else {
        return send(400, &error_body("URI malformed"));
    };
    // server.mjs stops on a path decodeURIComponent cannot read; the port answers 400 instead.
    let Some(path) = decode_component(url.path()) else {
        return send(400, &error_body("URI malformed"));
    };
    if path == "/api/nvstatic" {
        return nvstatic(&url).await;
    }
    if let Some((layer, z, y, x)) = tile_parts(&path) {
        return vwtile(layer, z, y, x).await;
    }
    if let Some(name) = path.strip_prefix("/api/") {
        let post = req.method() == Method::POST;
        let answer = match name {
            "feedback" if post => feedback(req).await,
            "visitors" => visit(post).await,
            _ => {
                let mut params = Map::new();
                for (k, v) in url.query_pairs() {
                    params.insert(k.into_owned(), json!(v.into_owned()));
                }
                let p = js_parse(&V::Object(params).to_string()).unwrap_or_default();
                match call(name, p).await {
                    None => return send(404, &error_body("unknown api")),
                    Some(r) => r.map(|v| send(200, &v)),
                }
            }
        };
        return answer.unwrap_or_else(|e| {
            eprintln!("[api/{name}] {}", e.message);
            send(e.status.unwrap_or(500), &error_body(&e.message))
        });
    }
    static_file(&path).await
}
