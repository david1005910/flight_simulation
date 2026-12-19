//! The Rust port of `server/core.mjs`.
//!
//! Values arrive as JSON with rust-anything's markers (`$undefined`, `$num`). The helpers give
//! them the JS meaning the original relies on: `a.b` / `a?.b`, truthiness, `+x`, `String(x)`,
//! `filter(Boolean).join`, iteration, `toFixed` and V8's sort. Most adapters are a table of
//! fields (`F`), one entry per property of the object literal they build.

#![forbid(unsafe_code)]

use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Map, Value as V};

use crate::{js, utf16};

type R<T> = Result<T, String>;

// ── JS semantics ──

/// JS `\s`, which is also what `trim` removes.
const WS: &str = r"[\t\n\x0B\x0C\r    -     　﻿]";

fn is_ws(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}'
    ) || matches!(
        c,
        '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

fn trim(s: &str) -> &str {
    s.trim_matches(is_ws)
}

fn re(pattern: &str) -> Regex {
    // INFALLIBLE: every pattern is a constant of this file, built in the tests.
    Regex::new(&pattern.replace("\\s", WS)).expect("constant regex")
}

fn type_err(message: impl std::fmt::Display) -> String {
    format!("TypeError: {message}")
}

fn und() -> V {
    js::undefined()
}

fn nullish(v: &V) -> bool {
    v.is_null() || js::is_undefined(v)
}

fn num_marker(v: &V) -> Option<f64> {
    v.as_object()
        .filter(|o| o.len() == 1 && o.contains_key("$num"))
        .and_then(|_| js::as_number(v))
}

fn index_key(k: &str) -> Option<usize> {
    let i: usize = k.parse().ok()?;
    (i.to_string() == k && i < 4_294_967_295).then_some(i)
}

/// `v[k]` on a value that is not null or undefined.
fn prop(v: &V, k: &str) -> V {
    let found = match v {
        V::Object(o) if num_marker(v).is_none() => o.get(k).cloned(),
        V::Array(a) if k == "length" => Some(jn(a.len() as f64)),
        V::Array(a) => index_key(k).and_then(|i| a.get(i).cloned()),
        V::String(t) => {
            let u = utf16::units(t);
            match index_key(k) {
                _ if k == "length" => Some(jn(u.len() as f64)),
                Some(i) if i < u.len() => Some(js::utf16_string(&u[i..=i])),
                _ => None,
            }
        }
        _ => None,
    };
    found.unwrap_or_else(und)
}

/// `v.k`: TypeError on null and undefined.
fn get(v: &V, k: &str) -> R<V> {
    if nullish(v) {
        let what = if v.is_null() { "null" } else { "undefined" };
        return Err(type_err(format!(
            "Cannot read properties of {what} (reading '{k}')"
        )));
    }
    Ok(prop(v, k))
}

/// `v?.a?.b?...`
fn path(v: &V, keys: &[&str]) -> V {
    keys.iter().fold(
        v.clone(),
        |v, k| if nullish(&v) { und() } else { prop(&v, k) },
    )
}

/// `a ?? b`
fn coalesce(a: V, b: impl FnOnce() -> V) -> V {
    if nullish(&a) { b() } else { a }
}

fn truthy(v: &V) -> bool {
    match v {
        V::Null => false,
        V::Bool(b) => *b,
        V::Number(n) => n.as_f64() != Some(0.0),
        V::String(s) => !s.is_empty(),
        V::Array(_) => true,
        V::Object(_) => {
            !js::is_undefined(v) && num_marker(v).is_none_or(|f| f != 0.0 && !f.is_nan())
        }
    }
}

/// `a || b`
fn or(a: V, b: impl FnOnce() -> V) -> V {
    if truthy(&a) { a } else { b() }
}

fn is(v: &V, text: &str) -> bool {
    v.as_str() == Some(text)
}

fn str_to_number(text: &str) -> f64 {
    static DECIMAL: LazyLock<Regex> =
        LazyLock::new(|| re(r"^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$"));
    let t = trim(text);
    let radix = match t.get(..2).map(str::to_ascii_lowercase).as_deref() {
        Some("0x") => 16,
        Some("0o") => 8,
        Some("0b") => 2,
        _ => 0,
    };
    let digits = &t[if radix == 0 { 0 } else { 2 }..];
    match t {
        "" => 0.0,
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        _ if radix != 0 && !digits.is_empty() && digits.chars().all(|c| c.is_digit(radix)) => {
            digits
                .chars()
                .filter_map(|c| c.to_digit(radix))
                .fold(0.0, |n, d| n * f64::from(radix) + f64::from(d))
        }
        _ if radix == 0 && DECIMAL.is_match(t) => t.parse().unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}

/// `+v` / `Number(v)`
fn to_number(v: &V) -> f64 {
    match v {
        V::Null => 0.0,
        V::Bool(b) => f64::from(u8::from(*b)),
        V::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        V::String(s) => str_to_number(s),
        V::Array(_) => str_to_number(&to_str(v)),
        V::Object(_) => num_marker(v).unwrap_or(f64::NAN),
    }
}

/// A JS number (plain or marked), else None.
fn as_num(v: &V) -> Option<f64> {
    v.as_f64().or_else(|| num_marker(v))
}

/// `String(v)` / `${v}`
fn to_str(v: &V) -> String {
    match v {
        V::Null => "null".into(),
        V::Bool(b) => b.to_string(),
        V::String(s) => s.clone(),
        V::Array(a) => a
            .iter()
            .map(|e| if nullish(e) { String::new() } else { to_str(e) })
            .collect::<Vec<_>>()
            .join(","),
        _ if js::is_undefined(v) => "undefined".into(),
        _ => match (as_num(v), js::string_units(v)) {
            (Some(f), _) => js::number_to_string(f),
            (_, Some(u)) => String::from_utf16_lossy(&u),
            _ => "[object Object]".into(),
        },
    }
}

/// `Number.isFinite(v)`
fn finite(v: &V) -> bool {
    as_num(v).is_some_and(f64::is_finite)
}

/// `[..].filter(Boolean).join(sep)`
fn join_truthy(items: &[V], sep: &str) -> String {
    items
        .iter()
        .filter(|v| truthy(v))
        .map(to_str)
        .collect::<Vec<_>>()
        .join(sep)
}

fn jn(f: f64) -> V {
    js::number(f)
}

fn s(text: impl Into<String>) -> V {
    V::String(text.into())
}

fn obj<const N: usize>(pairs: [(&str, V); N]) -> V {
    V::Object(pairs.into_iter().map(|(k, v)| (k.to_string(), v)).collect())
}

fn empty() -> V {
    V::Array(Vec::new())
}

/// `for (const x of v)` / `[...v]`: arrays and strings.
fn iter(v: &V, name: &str) -> R<Vec<V>> {
    match v {
        V::Array(a) => Ok(a.clone()),
        V::String(t) => Ok(t.chars().map(|c| s(c.to_string())).collect()),
        _ => Err(type_err(format!("{name} is not iterable"))),
    }
}

/// The array that `v.map(...)` / `v.find(...)` runs on.
fn array<'a>(v: &'a V, method: &str) -> R<&'a [V]> {
    match v {
        V::Array(a) => Ok(a),
        _ => get(v, method).and(Err(type_err(format!("{method} is not a function")))),
    }
}

/// A string method's receiver.
fn string<'a>(v: &'a V, method: &str) -> R<&'a str> {
    match v {
        V::String(t) => Ok(t),
        _ => get(v, method).and(Err(type_err(format!("{method} is not a function")))),
    }
}

/// Object keys in JS order: array indexes ascending, then the rest as inserted.
fn js_entries(o: &Map<String, V>) -> Map<String, V> {
    let mut ints: Vec<(usize, &String, &V)> = o
        .iter()
        .filter_map(|(k, v)| index_key(k).map(|i| (i, k, v)))
        .collect();
    ints.sort_by_key(|e| e.0);
    let rest = o.iter().filter(|(k, _)| index_key(k).is_none());
    ints.into_iter()
        .map(|(_, k, v)| (k, v))
        .chain(rest)
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect()
}

/// `{ ...v }` (and `Object.entries` / `Object.values` order).
fn spread(v: &V) -> Map<String, V> {
    match v {
        V::Object(o) if num_marker(v).is_none() && !js::is_undefined(v) => js_entries(o),
        V::Array(a) => a
            .iter()
            .enumerate()
            .map(|(i, e)| (i.to_string(), e.clone()))
            .collect(),
        V::String(t) => utf16::units(t)
            .iter()
            .enumerate()
            .map(|(i, u)| (i.to_string(), js::utf16_string(&[*u])))
            .collect(),
        _ => Map::new(),
    }
}

/// `Array.prototype.sort(compare)` as Node 26's V8 runs it: 7 items or fewer go straight to
/// binary insertion (no run detection), longer arrays through `js::sort` (V8's TimSort).
fn v8_sort<T>(items: &mut [T], mut compare: impl FnMut(&T, &T) -> f64) {
    if items.len() > 7 {
        return js::sort(items, compare);
    }
    for at in 1..items.len() {
        let (mut left, mut right) = (0, at);
        while left < right {
            let mid = (left + right) / 2;
            if compare(&items[at], &items[mid]) < 0.0 {
                right = mid
            } else {
                left = mid + 1
            }
        }
        items[left..=at].rotate_right(1);
    }
}

/// A comparator that reads `keys` of each item: with two or more items every item is compared,
/// so one where the chain hits null or undefined throws as the JS comparator would.
fn check_sortable(items: &[V], keys: &[&str]) -> R<()> {
    for x in items.iter().filter(|_| items.len() >= 2) {
        keys.iter().try_fold(x.clone(), |v, k| get(&v, k))?;
    }
    Ok(())
}

fn split_ws(text: &str) -> Vec<&str> {
    static SPACES: LazyLock<Regex> = LazyLock::new(|| re(r"\s+"));
    SPACES.split(text).collect()
}

fn last_word(text: &str) -> V {
    s(split_ws(text).pop().unwrap_or(""))
}

/// `text.slice(start, end)` counted in UTF-16 units.
fn slice16(text: &str, start: usize, end: usize) -> V {
    let u = utf16::units(text);
    let end = end.min(u.len());
    js::utf16_string(&u[start.min(end)..end])
}

/// `/a|b/i.test(text)` for ASCII words: without `u`, `i` folds only ASCII letters here.
fn has_ascii_ci(text: &str, words: &[&str]) -> bool {
    let lower = text.to_ascii_lowercase();
    words.iter().any(|w| lower.contains(w))
}

/// `Number.prototype.toFixed(digits)`: the exact value, halves away from zero.
fn to_fixed(x: f64, digits: usize) -> String {
    if !x.is_finite() || x.abs() >= 1e21 {
        return js::number_to_string(x);
    }
    let exact = format!("{:.1100}", x.abs());
    let (int, frac) = exact.split_once('.').unwrap_or((&exact, ""));
    let mut all = format!("0{int}{}", &frac[..digits]).into_bytes();
    let mut i = all.len();
    let mut carry = frac.as_bytes()[digits] >= b'5';
    while carry {
        i -= 1;
        carry = all[i] == b'9';
        all[i] = if carry { b'0' } else { all[i] + 1 };
    }
    let text = String::from_utf8_lossy(&all);
    let text = text
        .strip_prefix('0')
        .filter(|t| t.len() > digits)
        .unwrap_or(&text);
    let (head, tail) = text.split_at(text.len() - digits);
    let sign = if x < 0.0 { "-" } else { "" };
    if digits == 0 {
        format!("{sign}{head}")
    } else {
        format!("{sign}{head}.{tail}")
    }
}

// ── Field tables ──

/// One property of an object literal an adapter builds from an item `it`.
#[derive(Clone, Copy)]
enum F<'a> {
    Raw(&'a str),          // it.k
    Num(&'a str),          // +it.k
    NumOr0(&'a str),       // +it.k || 0
    NumOrNull(&'a str),    // Number(it.k) || null
    Or(&'a [&'a str]),     // it.a || it.b || ''
    One(&'a str),          // it.k === '1'
    Lit(&'a str),          // 'text'
    Join(&'a [&'a str]),   // [it.a, it.b].filter(Boolean).join(' ')
    Pre(&'a str, &'a str), // `${pre}${it.k}`
    Trim(&'a str),         // String(it.k || '').trim()
    Time(&'a str, bool),   // HH:MM from a bus time (with or without the 4-digit form)
}

fn field(it: &V, f: F) -> V {
    let p = |k: &str| prop(it, k);
    let num_or = |k: &str, zero: V| {
        Some(to_number(&p(k)))
            .filter(|n| *n != 0.0 && !n.is_nan())
            .map_or(zero, jn)
    };
    match f {
        F::Raw(k) => p(k),
        F::Num(k) => jn(to_number(&p(k))),
        F::NumOr0(k) => num_or(k, jn(0.0)),
        F::NumOrNull(k) => num_or(k, V::Null),
        F::Or(keys) => keys
            .iter()
            .map(|k| p(k))
            .find(truthy)
            .unwrap_or_else(|| s("")),
        F::One(k) => V::Bool(is(&p(k), "1")),
        F::Lit(text) => s(text),
        F::Join(keys) => s(join_truthy(
            &keys.iter().map(|k| p(k)).collect::<Vec<_>>(),
            " ",
        )),
        F::Pre(pre, k) => s(format!("{pre}{}", to_str(&p(k)))),
        F::Trim(k) => s(trim(&to_str(&or(p(k), || s("")))).to_string()),
        F::Time(k, four) => bus_time(&p(k), four),
    }
}

/// The object an adapter builds from `it`: TypeError where reading its first property would.
fn build(it: &V, spec: &[(&str, F)]) -> R<V> {
    get(it, spec.first().map_or("", |f| f.0))?;
    Ok(V::Object(
        spec.iter()
            .map(|(k, f)| (k.to_string(), field(it, *f)))
            .collect(),
    ))
}

/// `list.map((it) => ({ ... }))`, then `.filter((x) => Number.isFinite(x.lat))` if `keep_finite`.
fn map_list(list: &V, spec: &[(&str, F)], keep_finite: bool) -> R<Vec<V>> {
    let built = array(list, "map")?
        .iter()
        .map(|it| build(it, spec))
        .collect::<R<Vec<V>>>()?;
    Ok(built
        .into_iter()
        .filter(|x| !keep_finite || finite(&prop(x, "lat")))
        .collect())
}

/// `x[k] = v` (an existing key keeps its place).
fn set(mut x: V, k: &str, v: V) -> V {
    if let V::Object(o) = &mut x {
        o.insert(k.into(), v);
    }
    x
}

// ── .env, URLs, query strings, paths ──

/// Port of `parseEnv` (`server/core.mjs:11`).
pub fn parse_env(text: String) -> Result<serde_json::Value, String> {
    static LINE: LazyLock<Regex> =
        LazyLock::new(|| re(r"^\s*([A-Z0-9_]+)\s*=\s*([^\n\r  ]*?)\s*$"));
    static LINES: LazyLock<Regex> = LazyLock::new(|| re(r"\r?\n"));
    let mut out = Map::new();
    for line in LINES.split(&text) {
        let Some(m) = LINE
            .captures(line)
            .filter(|m| !trim(line).starts_with('#') && !out.contains_key(&m[1]))
        else {
            continue;
        };
        let value = m[2].strip_prefix(['"', '\'']).unwrap_or(&m[2]);
        out.insert(
            m[1].to_string(),
            s(value.strip_suffix(['"', '\'']).unwrap_or(value)),
        );
    }
    Ok(V::Object(js_entries(&out)))
}

/// Port of `upstreamUrl` (`server/core.mjs:26`).
pub fn upstream_url(base: String, url: String) -> Result<String, String> {
    if base.is_empty() {
        return Ok(url);
    }
    let x = url::Url::parse(&url).map_err(|_| type_err("Invalid URL"))?;
    let port = x.port().map(|p| format!(":{p}")).unwrap_or_default();
    let search = x
        .query()
        .filter(|q| !q.is_empty())
        .map(|q| format!("/~{q}"))
        .unwrap_or_default();
    let base = base.strip_suffix('/').unwrap_or(&base);
    Ok(format!(
        "{base}/{}{port}{}{search}",
        x.host_str().unwrap_or(""),
        x.path()
    ))
}

/// application/x-www-form-urlencoded, as `URLSearchParams` writes it.
fn form_encode(text: &str) -> String {
    let byte = |b: u8| match b {
        b' ' => "+".to_string(),
        b'*' | b'-' | b'.' | b'_' | b'0'..=b'9' | b'A'..=b'Z' | b'a'..=b'z' => {
            char::from(b).to_string()
        }
        _ => format!("%{b:02X}"),
    };
    text.bytes().map(byte).collect()
}

/// Port of `qs` (`server/core.mjs:37`).
pub fn qs(o: serde_json::Value) -> Result<String, String> {
    if nullish(&o) {
        return Err(type_err("Cannot convert undefined or null to object"));
    }
    let entries = spread(&o);
    let kept = entries.iter().filter(|(_, v)| !nullish(v) && !is(v, ""));
    Ok(kept
        .map(|(k, v)| format!("{}={}", form_encode(k), form_encode(&to_str(v))))
        .collect::<Vec<_>>()
        .join("&"))
}

/// Port of `num` (`server/core.mjs:48`).
pub fn num(v: serde_json::Value, lo: f64, hi: f64) -> Result<Option<f64>, String> {
    let n = to_number(&v);
    Ok((n.is_finite() && n >= lo && n <= hi).then_some(n))
}

/// `/^0+$/.test(String(code))`
fn zeros(code: &V) -> bool {
    let t = to_str(code);
    !t.is_empty() && t.bytes().all(|b| b == b'0')
}

/// Port of `dataGoItems` (`server/core.mjs:58`).
pub fn data_go_items(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    let header = path(&j, &["response", "header"]);
    let code = path(&header, &["resultCode"]);
    if !nullish(&code) && !zeros(&code) {
        let msg = to_str(&or(prop(&header, "resultMsg"), || s("")));
        if has_ascii_ci(&msg, &["resourcelimit", "pool"]) {
            return Err("Error: 공공데이터 서버가 혼잡합니다(잠시 뒤 다시)".into());
        }
        return Err(format!(
            "Error: 공공데이터 오류 {}: {}",
            to_str(&code),
            to_str(&slice16(&msg, 0, 120))
        ));
    }
    let items = coalesce(path(&j, &["response", "body", "items", "item"]), || {
        coalesce(path(&j, &["body", "items"]), || {
            coalesce(path(&j, &["items"]), empty)
        })
    });
    Ok(if let V::Array(a) = items {
        a
    } else {
        vec![items]
    })
}

/// Port of `cacheable` (`server/core.mjs:73`).
pub fn cacheable(body: serde_json::Value) -> Result<bool, String> {
    let rc = path(&body, &["response", "header", "resultCode"]);
    Ok(nullish(&rc) || zeros(&rc))
}

/// Node's `path.posix.join(root, p)`: the non-empty parts joined by `/`, then normalized.
fn posix_join(root: &str, p: &str) -> String {
    let joined = [root, p]
        .into_iter()
        .filter(|x| !x.is_empty())
        .collect::<Vec<_>>()
        .join("/");
    let (abs, trailing) = (joined.starts_with('/'), joined.ends_with('/'));
    let mut parts: Vec<&str> = Vec::new();
    for seg in joined.split('/').filter(|x| !x.is_empty() && *x != ".") {
        match seg {
            ".." if parts.last().is_some_and(|l| *l != "..") => {
                parts.pop();
            }
            ".." if abs => {}
            other => parts.push(other),
        }
    }
    let body = parts.join("/");
    match (body.is_empty(), abs, trailing) {
        (true, true, _) => "/".into(),
        (true, false, true) => "./".into(),
        (true, false, false) => ".".into(),
        (false, _, _) => format!(
            "{}{body}{}",
            if abs { "/" } else { "" },
            if trailing { "/" } else { "" }
        ),
    }
}

/// Port of `staticTarget` (`server/core.mjs:84`).
pub fn static_target(root: String, path: String) -> Result<Option<String>, String> {
    let p = if path.ends_with('/') {
        format!("{path}index.html")
    } else {
        path
    };
    let file = posix_join(&root, &p);
    let base = if root.ends_with('/') {
        root
    } else {
        format!("{root}/")
    };
    let Some(tail) = file
        .starts_with(&base)
        .then(|| &file.as_bytes()[base.len() - 1..])
    else {
        return Ok(None);
    };
    let sep = |b: Option<&u8>| matches!(b, Some(b'/' | b'\\'));
    let blocked = (0..tail.len()).any(|i| {
        sep(tail.get(i))
            && (tail.get(i + 1) == Some(&b'.')
                || tail[i + 1..].starts_with(b"data") && sep(tail.get(i + 5)))
    });
    Ok((!blocked).then_some(file))
}

// ── 검색 ──

/// Port of `adaptSearch` (`server/core.mjs:99`).
pub fn adapt_search(
    place: serde_json::Value,
    district: serde_json::Value,
    road: serde_json::Value,
    parcel: serde_json::Value,
) -> Result<Vec<serde_json::Value>, String> {
    let lat_lon = |it: &V| {
        (
            jn(to_number(&path(it, &["point", "y"]))),
            jn(to_number(&path(it, &["point", "x"]))),
        )
    };
    let mut out = Vec::new();
    for it in iter(&place, "place")? {
        let title = get(&it, "title")?;
        let address = or(path(&it, &["address", "road"]), || {
            or(path(&it, &["address", "parcel"]), || s(""))
        });
        let (lat, lon) = lat_lon(&it);
        let category = or(prop(&it, "category"), || s(""));
        out.push(obj([
            ("name", title),
            ("address", address),
            ("category", category),
            ("kind", s("place")),
            ("lat", lat),
            ("lon", lon),
        ]));
    }
    for it in iter(&district, "district")? {
        let title = get(&it, "title")?;
        let (lat, lon) = lat_lon(&it);
        let category = s("행정구역");
        out.push(obj([
            ("name", title.clone()),
            ("address", title),
            ("category", category),
            ("kind", s("district")),
            ("lat", lat),
            ("lon", lon),
        ]));
    }
    for it in [iter(&road, "road")?, iter(&parcel, "parcel")?].concat() {
        let addr = get(&it, "address")?;
        let a = or(path(&addr, &["road"]), || {
            or(path(&addr, &["parcel"]), || s(""))
        });
        let name = s(join_truthy(&[a.clone(), path(&addr, &["bldnm"])], " "));
        let (lat, lon) = lat_lon(&it);
        out.push(obj([
            ("name", name),
            ("address", a),
            ("category", s("주소")),
            ("kind", s("address")),
            ("lat", lat),
            ("lon", lon),
        ]));
    }
    let out = out.into_iter().map(|x| set(x, "source", s("vworld")));
    Ok(out
        .filter(|x| finite(&prop(x, "lat")) && truthy(&prop(x, "name")))
        .collect())
}

/// Port of `vworldItems` (`server/core.mjs:115`).
pub fn vworld_items(j: serde_json::Value) -> Result<serde_json::Value, String> {
    Ok(coalesce(path(&j, &["response", "result", "items"]), empty))
}

fn kind_of(key: &V, district: [&str; 2]) -> V {
    s(if district.iter().any(|d| is(key, d)) {
        "district"
    } else {
        "place"
    })
}

/// Port of `adaptNominatim` (`server/core.mjs:122`).
pub fn adapt_nominatim(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    let mut out = Vec::new();
    for x in array(&j, "map")? {
        let name = get(x, "name")?;
        let display = prop(x, "display_name");
        let name = if truthy(&name) {
            name
        } else {
            s(string(&display, "split")?.split(',').next().unwrap_or(""))
        };
        let address = s(string(&display, "split")?
            .split(", ")
            .take(5)
            .collect::<Vec<_>>()
            .join(", "));
        let category = prop(x, "category");
        let label = s(format!(
            "{}/{}",
            to_str(&category),
            to_str(&prop(x, "type"))
        ));
        let kind = kind_of(&category, ["boundary", "place"]);
        let head = obj([
            ("name", name),
            ("address", address),
            ("category", label),
            ("kind", kind),
        ]);
        let rest = [
            ("importance", F::NumOr0("importance")),
            ("lat", F::Num("lat")),
            ("lon", F::Num("lon")),
            ("source", F::Lit("osm")),
        ];
        out.push(rest.iter().fold(head, |o, (k, f)| set(o, k, field(x, *f))));
    }
    Ok(out)
}

/// Port of `adaptPhoton` (`server/core.mjs:131`).
pub fn adapt_photon(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    let features = coalesce(get(&j, "features")?, empty);
    let all = array(&features, "map")?;
    let mut out = Vec::new();
    for (i, x) in all.iter().enumerate() {
        let pr = get(x, "properties")?;
        let p = |k: &str| prop(&pr, k);
        let name = or(get(&pr, "name")?, || {
            s(join_truthy(&[p("street"), p("housenumber")], " "))
        });
        let address = s(join_truthy(
            &[
                or(p("city"), || p("state")),
                p("district"),
                p("street"),
                p("housenumber"),
            ],
            " ",
        ));
        let importance = jn(0.5 * (1.0 - i as f64 / all.len().max(1) as f64));
        let coords = get(&get(x, "geometry")?, "coordinates")?;
        let category = s(format!(
            "{}/{}",
            to_str(&p("osm_key")),
            to_str(&p("osm_value"))
        ));
        let kind = kind_of(&p("osm_key"), ["place", "boundary"]);
        let (lat, lon) = (get(&coords, "1")?, prop(&coords, "0"));
        let head = obj([
            ("name", name),
            ("address", address),
            ("category", category),
            ("kind", kind),
            ("importance", importance),
        ]);
        out.push(
            [("lat", lat), ("lon", lon), ("source", s("photon"))]
                .into_iter()
                .fold(head, |o, (k, v)| set(o, k, v)),
        );
    }
    Ok(out)
}

/// Port of `adaptWiki` (`server/core.mjs:141`).
pub fn adapt_wiki(j: serde_json::Value, lang: String) -> Result<Vec<serde_json::Value>, String> {
    let pages = coalesce(path(&j, &["query", "pages"]), || V::Object(Map::new()));
    let mut kept = Vec::new();
    for p in spread(&pages).into_values() {
        if truthy(&path(&get(&p, "coordinates")?, &["0"])) {
            kept.push(p);
        }
    }
    v8_sort(&mut kept, |a, b| {
        to_number(&prop(a, "index")) - to_number(&prop(b, "index"))
    });
    let page = |(i, p): (usize, &V)| {
        let first = path(p, &["coordinates", "0"]);
        let rank = [
            ("wikiRank", jn(i as f64)),
            ("importance", jn(0.15_f64.max(0.75 - i as f64 * 0.2))),
        ];
        let head = obj([
            ("name", prop(p, "title")),
            ("address", s(format!("위키백과({lang})"))),
            ("category", s("wikipedia")),
            ("kind", s("place")),
        ]);
        let tail = [
            ("lat", path(&first, &["lat"])),
            ("lon", path(&first, &["lon"])),
            ("source", s("wiki")),
        ];
        rank.into_iter()
            .chain(tail)
            .fold(head, |o, (k, v)| set(o, k, v))
    };
    Ok(kept.iter().enumerate().map(page).collect())
}

/// Port of `variants` (`server/core.mjs:158`).
pub fn variants(q: String) -> Result<Vec<String>, String> {
    static ALIAS: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
        [
            (r"^서울\s*시청$", "서울특별시청"),
            (r"^(부산|대구|인천|광주|대전|울산)\s*시청$", "${1}광역시청"),
            (
                r"^(남산\s*타워|[nN]\s*서울\s*타워|엔\s*타워|[nN]\s*타워)$",
                "남산서울타워",
            ),
            (r"^롯데\s*타워$", "롯데월드타워"),
            (r"^(63\s*빌딩|육삼\s*빌딩)$", "63빌딩"),
            (
                r"^(동대문\s*[dD][dD][pP]|[dD][dD][pP])$",
                "동대문디자인플라자",
            ),
            (r"^(코엑스몰)$", "코엑스"),
        ]
        .map(|(p, to)| (re(p), to))
        .into()
    });
    let last = to_str(&last_word(&q));
    let mut out = vec![q.clone()];
    for (pattern, to) in ALIAS.iter() {
        let subject = if pattern.is_match(&q) {
            &q
        } else if last != q && pattern.is_match(&last) {
            &last
        } else {
            continue;
        };
        out.push(pattern.replace(subject, *to).into_owned());
    }
    let mut seen = std::collections::HashSet::new();
    out.retain(|x| seen.insert(x.clone()));
    Ok(out)
}

/// Port of `geocodeTries` (`server/core.mjs:169`).
pub fn geocode_tries(q0: String) -> Result<Vec<String>, String> {
    let words = split_ws(&q0);
    Ok(std::iter::once(q0.clone())
        .chain((1..words.len()).rev().map(|n| words[..n].join(" ")))
        .collect())
}

fn norm(t: &V) -> String {
    static DROP: LazyLock<Regex> = LazyLock::new(|| re(r"[\s()·,.\-_]"));
    DROP.replace_all(&if truthy(t) { to_str(t) } else { String::new() }, "")
        .to_lowercase()
}

fn dice(a: &V, b: &V) -> f64 {
    let pairs = |t: &V| {
        utf16::units(&norm(t))
            .windows(2)
            .map(<[u16]>::to_vec)
            .collect::<Vec<_>>()
    };
    let (qa, mut pool) = (pairs(a), pairs(b));
    let total = (qa.len() + pool.len()) as f64;
    if qa.is_empty() || pool.is_empty() {
        return 0.0;
    }
    let hit = qa
        .iter()
        .filter(|x| {
            pool.iter()
                .position(|y| y == *x)
                .map(|k| pool.remove(k))
                .is_some()
        })
        .count();
    (2.0 * hit as f64) / total
}

fn km(a: (f64, f64), b: (f64, f64)) -> f64 {
    let r = std::f64::consts::PI / 180.0;
    let (s1, s2) = (
        libm::sin((b.0 - a.0) * r / 2.0),
        libm::sin((b.1 - a.1) * r / 2.0),
    );
    let h = s1 * s1 + libm::cos(a.0 * r) * libm::cos(b.0 * r) * s2 * s2;
    12742.0 * libm::asin(libm::sqrt(h))
}

fn ll(x: &V) -> (f64, f64) {
    (to_number(&prop(x, "lat")), to_number(&prop(x, "lon")))
}

/// `Math.max` / `Math.min`: NaN wins.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.max(b)
    }
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else {
        a.min(b)
    }
}

static GOOD: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(지하철|철도|역$|관광|명소|문화재|고궁|궁|박물관|미술관|공원|공항|항만|터미널$|대학교|시청|구청|군청|도청|랜드마크|타워|전망|해수욕장|산$|tourism|historic|railway\/station|aeroway|leisure\/park|man_made\/tower|boundary|place\/(city|town|suburb|quarter|neighbourhood|village))",
    )
});
static BAD: LazyLock<Regex> = LazyLock::new(|| {
    re(
        r"(업\s*>|업$|한식|중식|일식|양식|분식|치킨|면형구조시설|선형구조시설|계단|어린이집|정류장|버스|음식|카페|식당|주점|aerialway|information\/|guidepost|bicycle_rental|parking|footway|entrance|진출입시설|소매업|판매업|도매업|서비스업|제조업|임대업|중개업|쇼핑\/편의|편의점|상점|미용|학원|부동산|주차|화장실|ATM|amenity\/(restaurant|cafe|fast_food|bar|atm|parking)|shop\/|highway\/bus_stop)",
    )
});

struct Query<'a> {
    q0: &'a str,
    near: Option<(f64, f64)>,
    qv: Vec<V>,
    is_station: bool,
    is_addr: bool,
}

impl Query<'_> {
    fn score(&self, x: &V) -> f64 {
        static HOME: LazyLock<Regex> = LazyLock::new(|| re("주거용공동주택|아파트|오피스텔"));
        static STATION: LazyLock<Regex> =
            LazyLock::new(|| re(r"railway\/(station|halt)|철도\/지하철|지하철역|철도역"));
        let (name, kind, importance, cluster) = (
            prop(x, "name"),
            prop(x, "kind"),
            prop(x, "importance"),
            prop(x, "cluster"),
        );
        let nn = norm(&name);
        let mut sc = f64::NEG_INFINITY;
        for qv in &self.qv {
            let nq = norm(qv);
            let bonus = if nn == nq {
                0.7
            } else if nn.starts_with(&nq) || nq.ends_with(&nn) {
                0.25
            } else {
                0.0
            };
            sc = js_max(sc, dice(qv, &name) * 1.4 + bonus);
        }
        if as_num(&prop(x, "wikiRank")) == Some(0.0) {
            sc = js_max(sc, 1.2);
        }
        if truthy(&cluster) {
            sc += js_min(to_number(&cluster), 8.0) * 0.07;
        }
        let category = to_str(&prop(x, "category"));
        let bad = BAD.is_match(&category);
        if truthy(&importance) {
            sc += js_min(to_number(&importance), 0.8) * 1.5;
        }
        if GOOD.is_match(&category) || !bad && GOOD.is_match(&to_str(&name)) {
            sc += 0.35;
        }
        if bad {
            sc -= 0.65;
        }
        if HOME.is_match(&category) {
            sc -= 0.35;
        }
        if is(&kind, "district") {
            let (last, dl) = (norm(&last_word(self.q0)), norm(&last_word(&to_str(&name))));
            let longer = utf16::units(&dl).len() as f64 - utf16::units(&last).len() as f64;
            if !last.is_empty() && dl.starts_with(&last) && longer <= 1.0 {
                sc += 0.5;
            }
        }
        if self.is_station && STATION.is_match(&category) {
            sc += 0.5;
        }
        let imp = if truthy(&importance) {
            to_number(&importance)
        } else {
            0.0
        };
        if self
            .near
            .is_some_and(|near| km(near, ll(x)) > 1500.0 && imp < 0.3)
        {
            sc -= 0.6;
        }
        if is(&kind, "district") {
            sc += if split_ws(self.q0).len() >= 2 {
                0.45
            } else {
                0.15
            };
        }
        if is(&kind, "address") {
            sc += if self.is_addr { 0.9 } else { -0.4 };
        }
        if let Some(near) = self.near {
            sc += 0.35 * libm::exp(-km(near, ll(x)) / 60.0);
        }
        sc
    }
}

/// Port of `geocodeRank` (`server/core.mjs:194`).
pub fn geocode_rank(
    q0: String,
    near_lat: Option<f64>,
    near_lon: Option<f64>,
    qv: serde_json::Value,
    all: serde_json::Value,
    debug: bool,
) -> Result<Option<Vec<serde_json::Value>>, String> {
    static ADDR_END: LazyLock<Regex> = LazyLock::new(|| re(r"[0-9]+\s*(-\s*[0-9]+)?\s*$"));
    static ADDR_ROAD: LazyLock<Regex> = LazyLock::new(|| re(r"(로|길|동|리|가)\s*[0-9]"));
    static SPACES: LazyLock<Regex> = LazyLock::new(|| re(r"\s+"));
    let t = trim(&q0);
    let tail = t.char_indices().rev().nth(6).map(|(i, _)| &t[i..]);
    let is_station = t.ends_with('역') || tail.is_some_and(|w| w.eq_ignore_ascii_case("station"));
    let is_addr = ADDR_END.is_match(&q0) && ADDR_ROAD.is_match(&SPACES.replace_all(&q0, ""));
    let near = near_lat
        .filter(|l| l.is_finite())
        .map(|l| (l, near_lon.unwrap_or(0.0)));
    let len = to_number(&get(&qv, "length")?);
    let last = if len >= 1.0 {
        prop(&qv, &js::number_to_string(len - 1.0))
    } else {
        und()
    };
    let core = norm(&last_word(string(&last, "split")?));
    let mut items = iter(&all, "all")?;
    for i in 0..items.len() {
        let x = &items[i];
        if !(is(&get(x, "source")?, "vworld") && is(&prop(x, "kind"), "place")) {
            continue;
        }
        let mut count = 0.0;
        for y in items
            .iter()
            .enumerate()
            .filter(|(k, _)| *k != i)
            .map(|(_, y)| y)
        {
            let named = is(&get(y, "source")?, "vworld") && norm(&prop(y, "name")).contains(&core);
            count += if named && km(ll(x), ll(y)) < 1.0 {
                1.0
            } else {
                0.0
            };
        }
        items[i] = set(V::Object(spread(&items[i])), "cluster", jn(count));
    }
    if items.is_empty() {
        return Ok(None);
    }
    let query = Query {
        q0: &q0,
        near,
        qv: iter(&qv, "QV")?,
        is_station,
        is_addr,
    };
    let mut ranked: Vec<(V, f64)> = items
        .iter()
        .map(|x| (query.score(x), x))
        .map(|(sc, x)| (set(V::Object(spread(x)), "score", jn(sc)), sc))
        .collect();
    v8_sort(&mut ranked, |a, b| b.1 - a.1);
    let wiki = |v: &V| is(&prop(v, "source"), "wiki");
    let mut kept: Vec<V> = Vec::new();
    for (x, _) in ranked {
        if let Some(w) = kept
            .iter_mut()
            .find(|k| (wiki(k) || wiki(&x)) && km(ll(k), ll(&x)) < 0.5)
        {
            let address = prop(&x, "address");
            if wiki(w)
                && !wiki(&x)
                && truthy(&address)
                && to_str(&prop(w, "address")).contains("위키백과")
            {
                *w = set(w.clone(), "address", address);
            }
            continue;
        }
        let same = |k: &V| {
            let named = norm(&prop(k, "name")) == norm(&prop(&x, "name"));
            let addressed = norm(&prop(k, "address")) == norm(&prop(&x, "address"))
                && truthy(&prop(&x, "address"));
            (named || addressed) && km(ll(k), ll(&x)) < 0.3
        };
        if !kept.iter().any(same) {
            kept.push(x);
        }
    }
    if debug {
        let row = |x: &V| {
            let ((lat, lon), score) = (
                ll(x),
                str_to_number(&to_fixed(to_number(&prop(x, "score")), 2)),
            );
            let p = |k: &str| prop(x, k);
            let ll = s(format!("{},{}", to_fixed(lat, 3), to_fixed(lon, 3)));
            obj([
                ("n", p("name")),
                ("c", p("category")),
                ("s", jn(score)),
                ("i", p("importance")),
                ("src", p("source")),
                ("ll", ll),
            ])
        };
        return Ok(Some(kept.iter().take(8).map(row).collect()));
    }
    let strip = |mut x: V| {
        if let V::Object(o) = &mut x {
            for k in ["score", "importance", "kind"] {
                o.shift_remove(k);
            }
        }
        x
    };
    Ok(Some(kept.into_iter().take(10).map(strip).collect()))
}

// ── 주소·건축물대장 ──

/// Port of `adaptReverse` (`server/core.mjs:243`).
pub fn adapt_reverse(j: serde_json::Value) -> Result<serde_json::Value, String> {
    let a = or(get(&j, "address")?, || V::Object(Map::new()));
    let p = |k: &str| prop(&a, k);
    let road = [
        or(p("province"), || p("state")),
        p("city"),
        or(p("borough"), || p("city_district")),
        p("road"),
        p("house_number"),
    ];
    let road = s(if truthy(&p("road")) {
        join_truthy(&road, " ")
    } else {
        String::new()
    });
    let parcel = s(join_truthy(
        &[
            or(p("city"), || p("province")),
            p("borough"),
            or(p("quarter"), || p("suburb")),
            p("neighbourhood"),
        ],
        " ",
    ));
    Ok(obj([
        ("road", road),
        ("parcel", parcel),
        ("name", or(prop(&j, "name"), || s(""))),
        ("source", s("osm")),
    ]))
}

/// `list.find((r) => r.type === kind)?.text || ''`
fn find_text(list: &V, kind: &str) -> R<V> {
    for r in array(list, "find")? {
        if is(&get(r, "type")?, kind) {
            return Ok(or(prop(r, "text"), || s("")));
        }
    }
    Ok(s(""))
}

/// Port of `adaptAddress` (`server/core.mjs:254`).
pub fn adapt_address(j: serde_json::Value) -> Result<serde_json::Value, String> {
    let res = coalesce(path(&j, &["response", "result"]), empty);
    Ok(obj([
        ("road", find_text(&res, "road")?),
        ("parcel", find_text(&res, "parcel")?),
        ("source", s("vworld")),
    ]))
}

/// Port of `parcelInfo` (`server/core.mjs:264`).
pub fn parcel_info(j: serde_json::Value) -> Result<serde_json::Value, String> {
    let props = path(
        &j,
        &[
            "response",
            "result",
            "featureCollection",
            "features",
            "0",
            "properties",
        ],
    );
    Ok(obj([
        ("pnu", or(path(&props, &["pnu"]), || V::Null)),
        ("addr", or(path(&props, &["addr"]), || s(""))),
    ]))
}

/// Port of `pnuQuery` (`server/core.mjs:275`).
pub fn pnu_query(pnu: String) -> Result<serde_json::Value, String> {
    let plat = s(if utf16::units(&pnu).get(10) == Some(&u16::from(b'2')) {
        "1"
    } else {
        "0"
    });
    let cut = |a, b| slice16(&pnu, a, b);
    Ok(obj([
        ("sigunguCd", cut(0, 5)),
        ("bjdongCd", cut(5, 10)),
        ("platGbCd", plat),
        ("bun", cut(11, 15)),
        ("ji", cut(15, 19)),
    ]))
}

/// Port of `adaptRegister` (`server/core.mjs:284`).
pub fn adapt_register(items: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let spec = [
        ("name", Trim("bldNm")),
        ("dong", Trim("dongNm")),
        ("use", Or(&["mainPurpsCdNm"])),
        ("useEtc", Or(&["etcPurps"])),
        ("floors", NumOrNull("grndFlrCnt")),
        ("basement", NumOrNull("ugrndFlrCnt")),
        ("height", NumOrNull("heit")),
        ("area", NumOrNull("totArea")),
        ("approved", Or(&["useAprDay"])),
        ("structure", Or(&["strctCdNm"])),
        ("address", Or(&["newPlatPlc", "platPlc"])),
    ];
    map_list(&items, &spec, false)
}

// ── 관광·상가·의료 ──

/// Port of `adaptTour` (`server/core.mjs:297`).
pub fn adapt_tour(items: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let spec = [
        ("id", Pre("kto:", "contentid")),
        ("name", Raw("title")),
        ("cat", Raw("contenttypeid")),
        ("lat", Num("mapy")),
        ("lon", Num("mapx")),
        ("address", Join(&["addr1", "addr2"])),
        ("tel", Or(&["tel"])),
        ("image", Or(&["firstimage", "firstimage2"])),
        ("source", Lit("kto")),
    ];
    let types = [
        ("12", "attraction"),
        ("14", "culture"),
        ("15", "festival"),
        ("25", "course"),
    ];
    let types = [
        types,
        [
            ("28", "leisure"),
            ("32", "lodging"),
            ("38", "shopping"),
            ("39", "food"),
        ],
    ]
    .concat();
    let cat = |x: V| {
        let code = to_str(&prop(&x, "cat"));
        set(
            x,
            "cat",
            s(types
                .iter()
                .find(|(c, _)| *c == code)
                .map_or("attraction", |t| t.1)),
        )
    };
    Ok(map_list(&items, &spec, true)?
        .into_iter()
        .map(cat)
        .collect())
}

/// Port of `tourPhotoPick` (`server/core.mjs:310`).
pub fn tour_photo_pick(places: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    let mut list = iter(&places, "places")?;
    check_sortable(&list, &["dist"])?;
    v8_sort(&mut list, |x, y| {
        to_number(&prop(x, "dist")) - to_number(&prop(y, "dist"))
    });
    list.truncate(24);
    Ok(list)
}

/// Port of `tourPhotoPlace` (`server/core.mjs:320`).
pub fn tour_photo_place(
    it: serde_json::Value,
    img_items: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let mut imgs = Vec::new();
    for x in array(&img_items, "map")? {
        let url = get(x, "originimgurl")?;
        imgs.push((url.clone(), or(prop(x, "smallimageurl"), || url)));
    }
    let first = get(&it, "firstimage")?;
    let firsts = truthy(&first).then(|| (first.clone(), or(prop(&it, "firstimage2"), || first)));
    let (mut seen, mut photos) = (Vec::new(), Vec::new());
    let https = |v: &V| {
        R::Ok(
            string(v, "replace")?
                .strip_prefix("http:")
                .map_or_else(|| to_str(v), |rest| format!("https:{rest}")),
        )
    };
    for (url, thumb) in firsts.into_iter().chain(imgs) {
        if !truthy(&url) || seen.contains(&url) {
            continue;
        }
        seen.push(url.clone());
        photos.push(obj([
            ("url", s(https(&url)?)),
            ("thumb", s(https(&thumb)?)),
        ]));
    }
    if photos.is_empty() {
        return Ok(V::Null);
    }
    let dist = jn(js::math_round(to_number(&prop(&it, "dist"))));
    let spec = [
        ("id", F::Raw("contentid")),
        ("name", F::Raw("title")),
        ("lat", F::Num("mapy")),
        ("lon", F::Num("mapx")),
    ];
    let place = set(build(&it, &spec)?, "dist", dist);
    Ok(set(
        set(place, "address", field(&it, F::Join(&["addr1", "addr2"]))),
        "photos",
        V::Array(photos),
    ))
}

/// Port of `tourPhotoSort` (`server/core.mjs:333`).
pub fn tour_photo_sort(out: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    let mut list = iter(&out, "out")?;
    check_sortable(&list, &["photos", "length"])?;
    let count = |x: &V| to_number(&path(x, &["photos", "length"]));
    v8_sort(&mut list, |x, y| {
        let by_count = count(y) - count(x);
        if by_count != 0.0 && !by_count.is_nan() {
            by_count
        } else {
            to_number(&prop(x, "dist")) - to_number(&prop(y, "dist"))
        }
    });
    Ok(list)
}

/// Port of `adaptStore` (`server/core.mjs:342`).
pub fn adapt_store(all: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let spec = [
        ("id", Pre("sbiz:", "bizesId")),
        ("name", Join(&["bizesNm", "brchNm"])),
        ("large", Raw("indsLclsNm")),
        ("middle", Raw("indsMclsNm")),
        ("small", Raw("indsSclsNm")),
        ("lat", Num("lat")),
        ("lon", Num("lon")),
        ("address", Or(&["rdnmAdr", "lnoAdr"])),
        ("floor", Or(&["flrNo"])),
        ("source", Lit("sbiz")),
    ];
    map_list(&all, &spec, true)
}

/// Port of `adaptMedical` (`server/core.mjs:355`).
pub fn adapt_medical(
    hosp: serde_json::Value,
    pharm: serde_json::Value,
) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let kind = |x: V| {
        let cl = to_str(&prop(&x, "kindName"));
        let hospital = (cl.contains("병원") || cl.contains("종합") || cl.contains("요양"))
            && !cl.contains("의원");
        let oriental = cl.contains("한방") || cl.contains("한의");
        let k = if cl.contains("치과") {
            "dentist"
        } else if oriental {
            "oriental"
        } else if hospital {
            "hospital"
        } else {
            "clinic"
        };
        set(x, "kind", s(k))
    };
    let head = |k: &'static str| {
        [
            ("id", Pre("hira:", "ykiho")),
            ("name", Raw("yadmNm")),
            ("kind", Lit(k)),
            ("kindName", Or(&["clCdNm"])),
        ]
    };
    let place = [
        ("lat", Num("YPos")),
        ("lon", Num("XPos")),
        ("address", Or(&["addr"])),
        ("tel", Or(&["telno"])),
    ];
    let hosp_tail = [
        ("url", Or(&["hospUrl"])),
        ("doctors", NumOrNull("drTotCnt")),
        ("source", Lit("hira")),
    ];
    let hosp_spec = [&head("")[..], &place, &hosp_tail].concat();
    let mut list: Vec<V> = map_list(&hosp, &hosp_spec, false)?
        .into_iter()
        .map(kind)
        .collect();
    if truthy(&pharm) {
        let pharm_spec = [&head("pharmacy")[..], &place, &[("source", Lit("hira"))]].concat();
        let pharmacies = map_list(&pharm, &pharm_spec, false)?;
        list.extend(
            pharmacies
                .into_iter()
                .map(|x| set(x, "kindName", s("약국"))),
        );
    }
    Ok(list
        .into_iter()
        .filter(|x| finite(&prop(x, "lat")))
        .collect())
}

// ── 지하철·버스·길찾기·Overpass ──

/// Port of `stationName` (`server/core.mjs:370`).
pub fn station_name(name: String) -> Result<serde_json::Value, String> {
    static PAREN: LazyLock<Regex> = LazyLock::new(|| re(r"\([^\n\r  ]*?\)"));
    let t = PAREN.replace_all(&name, "");
    Ok(slice16(trim(t.strip_suffix('역').unwrap_or(&t)), 0, 30))
}

/// Port of `adaptSubway` (`server/core.mjs:379`).
pub fn adapt_subway(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let code = or(path(&j, &["errorMessage", "code"]), || path(&j, &["code"]));
    if truthy(&code) && !is(&code, "INFO-000") {
        if is(&code, "INFO-200") {
            return Ok(Vec::new());
        }
        let message = or(path(&j, &["errorMessage", "message"]), || {
            or(path(&j, &["message"]), || code)
        });
        return Err(format!("Error: {}", to_str(&message)));
    }
    let names = "1001 1호선 1002 2호선 1003 3호선 1004 4호선 1005 5호선 1006 6호선 1007 7호선 1008 8호선 1009 9호선 \
        1061 중앙선 1063 경의중앙선 1065 공항철도 1067 경춘선 1075 수인분당선 1077 신분당선 1081 경강선 1092 우이신설선 \
        1093 서해선 1032 GTX-A";
    let lines: Vec<&str> = names.split_whitespace().collect();
    let spec = [
        ("line", Raw("subwayId")),
        ("dir", Or(&["trainLineNm"])),
        ("updn", Or(&["updnLine"])),
        ("msg", Or(&["arvlMsg2"])),
        ("at", Or(&["arvlMsg3"])),
        ("express", Or(&["btrainSttus"])),
        ("last", One("lstcarAt")),
        ("sec", NumOr0("barvlDt")),
    ];
    let line = |x: V| {
        let id = prop(&x, "line");
        let name = lines
            .chunks(2)
            .find(|c| c[0] == to_str(&id))
            .map_or(id, |c| s(c[1]));
        set(x, "line", name)
    };
    let list = coalesce(path(&j, &["realtimeArrivalList"]), empty);
    Ok(map_list(&list, &spec, false)?
        .into_iter()
        .map(line)
        .collect())
}

fn item_list(j: &V) -> V {
    coalesce(path(j, &["msgBody", "itemList"]), empty)
}

/// `HH:MM` from a bus time: `tm` in `adaptArrivals` (`four`) and in `adaptBusroute`.
fn bus_time(x: &V, four: bool) -> V {
    static FOUR: LazyLock<Regex> = LazyLock::new(|| re(r"^[0-9]{4}"));
    static LONG: LazyLock<Regex> = LazyLock::new(|| re(r"^[0-9]{12,14}$"));
    let raw = to_str(&or(x.clone(), || s("")));
    let v = trim(&raw);
    match () {
        _ if four && FOUR.is_match(v) => s(format!("{}:{}", &v[..2], &v[2..4])),
        _ if LONG.is_match(v) => s(format!("{}:{}", &v[8..10], &v[10..12])),
        _ => s(""),
    }
}

/// Port of `adaptBus` (`server/core.mjs:391`).
pub fn adapt_bus(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let spec = [
        ("id", Pre("ars:", "arsId")),
        ("ars", Raw("arsId")),
        ("name", Raw("stationNm")),
        ("lat", Num("gpsY")),
        ("lon", Num("gpsX")),
        ("source", Lit("seoulbus")),
    ];
    map_list(&item_list(&j), &spec, false)
}

/// Port of `adaptArrivals` (`server/core.mjs:400`).
pub fn adapt_arrivals(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let spec = [
        ("route", Raw("rtNm")),
        ("routeId", Raw("busRouteId")),
        ("type", NumOr0("routeType")),
        ("dir", Or(&["adirection"])),
        ("next", Or(&["nxtStn"])),
        ("msg1", Raw("arrmsg1")),
        ("msg2", Raw("arrmsg2")),
        ("sec1", NumOrNull("arrmsgSec1")),
        ("sec2", NumOrNull("arrmsgSec2")),
        ("low1", One("busType1")),
        ("low2", One("busType2")),
        ("cong1", NumOr0("congestion1")),
        ("cong2", NumOr0("congestion2")),
        ("last1", One("isLast1")),
        ("plate1", Or(&["plainNo1"])),
        ("first", Time("firstTm", true)),
        ("lastTm", Time("lastTm", true)),
        ("term", NumOrNull("term")),
        ("stId", Raw("stId")),
    ];
    map_list(&item_list(&j), &spec, false)
}

/// Port of `adaptBusroute` (`server/core.mjs:417`).
pub fn adapt_busroute(
    id: String,
    info: serde_json::Value,
    path_: serde_json::Value,
) -> Result<serde_json::Value, String> {
    use F::*;
    let it = path(&info, &["msgBody", "itemList", "0"]);
    if !truthy(&it) {
        return Ok(V::Null);
    }
    let mut coords = Vec::new();
    for q in array(&item_list(&path_), "map")? {
        let (x, y) = (to_number(&get(q, "gpsX")?), to_number(&prop(q, "gpsY")));
        if x.is_finite() && y.is_finite() {
            coords.push(V::Array(vec![jn(x), jn(y)]));
        }
    }
    let spec = [
        ("id", Lit("")),
        ("name", Raw("busRouteNm")),
        ("type", NumOr0("routeType")),
        ("from", Raw("stStationNm")),
        ("to", Raw("edStationNm")),
        ("term", NumOrNull("term")),
        ("first", Time("firstBusTm", false)),
        ("last", Time("lastBusTm", false)),
        ("length", NumOrNull("length")),
        ("corp", Or(&["corpNm"])),
    ];
    Ok(set(
        set(build(&it, &spec)?, "id", s(id)),
        "path",
        V::Array(coords),
    ))
}

/// Port of `adaptBuspos` (`server/core.mjs:432`).
pub fn adapt_buspos(j: serde_json::Value) -> Result<Vec<serde_json::Value>, String> {
    use F::*;
    let spec = [
        ("id", Raw("vehId")),
        ("plate", Raw("plainNo")),
        ("lat", Num("gpsY")),
        ("lon", Num("gpsX")),
        ("low", One("busType")),
        ("cong", NumOr0("congetion")),
        ("full", One("isFullFlag")),
        ("last", One("islastyn")),
        ("stopped", One("stopFlag")),
    ];
    map_list(&item_list(&j), &spec, true)
}

/// Port of `adaptRoute` (`server/core.mjs:442`).
pub fn adapt_route(j: serde_json::Value) -> Result<serde_json::Value, String> {
    let r = path(&j, &["route", "trafast", "0"]);
    if !truthy(&r) {
        return Err(format!(
            "Error: {}",
            to_str(&or(path(&j, &["message"]), || s("경로 없음")))
        ));
    }
    let (coords, summary) = (get(&r, "path")?, get(&r, "summary")?);
    let distance = get(&summary, "distance")?;
    let duration = jn(to_number(&prop(&summary, "duration")) / 1000.0);
    let toll = prop(&summary, "tollFare");
    Ok(obj([
        ("coords", coords),
        ("distance", distance),
        ("duration", duration),
        ("toll", toll),
        ("source", s("naver")),
    ]))
}

/// What `JSON.parse` gives JS: numbers as doubles, array-index keys first.
fn js_json(v: V) -> V {
    match v {
        V::Number(n) => jn(n.as_f64().unwrap_or(f64::NAN)),
        V::Array(a) => V::Array(a.into_iter().map(js_json).collect()),
        V::Object(o) => V::Object(
            js_entries(&o)
                .into_iter()
                .map(|(k, v)| (k, js_json(v)))
                .collect(),
        ),
        other => other,
    }
}

/// Port of `overpassBody` (`server/core.mjs:455`).
pub fn overpass_body(host: String, status: f64, text: String) -> Result<serde_json::Value, String> {
    if !(200.0..300.0).contains(&status) || !text.trim_start_matches(is_ws).starts_with('{') {
        return Err(format!("Error: {host} {}", js::number_to_string(status)));
    }
    let body = js_json(serde_json::from_str::<V>(&text).map_err(|e| format!("SyntaxError: {e}"))?);
    let remark = prop(&body, "remark");
    if truthy(&remark)
        && has_ascii_ci(&to_str(&remark), &["error", "timed out"])
        && !truthy(&path(&body, &["elements", "length"]))
    {
        let short = match &remark {
            V::String(t) => slice16(t, 0, 80),
            V::Array(a) => V::Array(a.iter().take(80).cloned().collect()),
            _ => return Err(type_err("body.remark.slice is not a function")),
        };
        return Err(format!("Error: {host} {}", to_str(&short)));
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn js_conversions() {
        for (text, want) in [
            ("", 0.0),
            (" 12 ", 12.0),
            ("0x10", 16.0),
            ("1e3", 1000.0),
            (".5", 0.5),
            ("5.", 5.0),
        ] {
            assert_eq!(str_to_number(text), want, "{text}");
        }
        assert!(
            ["abc", "1,5", "0x", "-0x10", "inf", "1e"]
                .iter()
                .all(|t| str_to_number(t).is_nan())
        );
        let fixed = [
            to_fixed(0.125, 2),
            to_fixed(1.005, 2),
            to_fixed(-0.0004, 3),
            to_fixed(9.999, 2),
        ];
        assert_eq!(fixed, ["0.13", "1.00", "-0.000", "10.00"]);
        assert_eq!(to_str(&serde_json::json!([1, null, [2, 3]])), "1,,2,3");
        assert!(
            GOOD.is_match("railway/station")
                && BAD.is_match("highway/bus_stop")
                && is_ws('\u{feff}')
        );
    }

    #[test]
    fn node_paths_and_env() {
        let t = |r: &str, p: &str| static_target(r.into(), p.into()).unwrap();
        assert_eq!(t("/app/", "/js/").as_deref(), Some("/app/js/index.html"));
        assert_eq!([t("/app/", "/.env"), t("/app/", "/../x")], [None, None]);
        assert_eq!(
            t("/app/", "/a/../../app/index.html").as_deref(),
            Some("/app/index.html")
        );
        let v = parse_env("A=1\n#B=2\nC = \"x\" \nA=3\n12=a".into()).unwrap();
        assert_eq!(v.to_string(), r#"{"12":"a","A":"1","C":"x"}"#);
    }
}
