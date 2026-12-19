//! Map3D Studio 데스크톱 앱(Tauri): 앱 안에서 Rust 서버(map3d_server)를 켜고, 그 주소를 창으로 연다.
//! desktop/main.cjs(Electron)가 하던 일을 그대로 한다.
//! - API 키는 설치 파일에 넣지 않는다. 사용자 설정 폴더의 .env를 읽는다(메뉴 → "API 키 설정(.env) 열기").
//!   설정 폴더는 Electron 앱과 같은 곳(<데이터 폴더>/Map3D Studio)이라 쓰던 키와 기록을 그대로 쓴다.
//! - 포트는 5173을 먼저 쓴다(네이버·구글 키에 등록한 http://localhost:5173 그대로 쓰도록). 쓰는 중이면 빈 포트.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::menu::{Menu, MenuBuilder, MenuItemBuilder, PredefinedMenuItem, SubmenuBuilder};
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

const PREFERRED_PORT: u16 = 5173;

/// 점검용(MAP3D_DIAG=1): 화면의 오류·거부된 약속·console.error와 화면 그리기 횟수를 의견 파일(data/feedback.jsonl, lang "diag")로 보낸다.
const DIAG_SCRIPT: &str = r#"(() => {
  if (window.__map3dDiag) return; window.__map3dDiag = true;
  const send = (t) => { try { fetch('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: ('[diag] ' + t).slice(0, 490), lang: 'diag' }) }); } catch (e) {} };
  addEventListener('error', (e) => send('error ' + e.message + ' @' + (e.filename || '') + ':' + e.lineno + ':' + e.colno + ' ' + ((e.error && e.error.stack) || '')), true);
  addEventListener('unhandledrejection', (e) => send('rejection ' + ((e.reason && (e.reason.stack || e.reason.message)) || e.reason)));
  const ce = console.error.bind(console); console.error = (...a) => { send('console.error ' + a.map((x) => (x && x.stack) || String(x)).join(' ')); ce(...a); };
  const cw = console.warn.bind(console); console.warn = (...a) => { send('console.warn ' + a.map((x) => (x && x.stack) || String(x)).join(' ')); cw(...a); };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.tagName === 'SCRIPT' && /naver/.test(n.src || '')) { const u = String(n.src).replace(/(ncpKeyId|clientId)=[^&]+/g, '$1=_').slice(0, 160); n.addEventListener('load', () => send('script ok ' + u)); n.addEventListener('error', () => send('script FAIL ' + u)); } }).observe(document, { childList: true, subtree: true });
  setTimeout(() => send('naver state maps=' + !!(window.naver && window.naver.maps) + ' ua=' + navigator.userAgent + ' href=' + location.href), 9000);
  const raf = window.requestAnimationFrame.bind(window); let frames = 0; window.requestAnimationFrame = (f) => raf((t) => { frames++; f(t); });
  let beats = 0; const beat = setInterval(() => { send('alive t=' + Math.round(performance.now()) + ' frames=' + frames + ' visible=' + document.visibilityState + ' focus=' + document.hasFocus()); if (++beats >= 8) clearInterval(beat); }, 4000);
})();"#;

/// 켜진 서버와 창의 상태.
struct Studio {
    port: u16,
    settings_dir: PathBuf,
    env_example: PathBuf,
    zoom: Mutex<i32>,
    port_notice_shown: Mutex<bool>,
}

/// 사용자 설정 폴더: Electron의 userData와 같은 곳.
fn settings_dir(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().data_dir()?.join("Map3D Studio"))
}

/// 처음 켤 때 사용자 설정 폴더에 .env 틀(.env.example)을 만들어 둔다.
fn ensure_env_file(dir: &std::path::Path, example: &std::path::Path) -> std::io::Result<PathBuf> {
    let f = dir.join(".env");
    if !f.exists() {
        std::fs::create_dir_all(dir)?;
        std::fs::write(&f, std::fs::read(example).unwrap_or_default())?;
    }
    Ok(f)
}

/// 웹 화면 파일 폴더: 설치본은 앱 리소스의 web/, 개발 중에는 MAP3D_ROOT 또는 저장소.
fn web_root(app: &AppHandle) -> PathBuf {
    if let Ok(dir) = std::env::var("MAP3D_ROOT") {
        return PathBuf::from(dir);
    }
    let bundled = app.path().resource_dir().map(|d| d.join("web"));
    match bundled {
        Ok(d) if d.join("index.html").exists() => d,
        _ => PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/..")),
    }
}

/// 서버를 켠다: 5173이 모든 주소(IPv4·IPv6)에서 비어 있으면 5173, 아니면 빈 포트. 이 컴퓨터(127.0.0.1)에서만 받는다.
fn start_server(app: &AppHandle) -> Result<Studio, String> {
    let dir = settings_dir(app).map_err(|e| e.to_string())?;
    let root = web_root(app);
    let env_example = root.join(".env.example");
    let env_file = ensure_env_file(&dir, &env_example).map_err(|e| e.to_string())?;
    let settings = HashMap::from([
        (
            "MAP3D_ROOT".to_string(),
            root.to_string_lossy().into_owned(),
        ),
        (
            "MAP3D_ENV_FILE".to_string(),
            env_file.to_string_lossy().into_owned(),
        ),
        (
            "MAP3D_DATA_DIR".to_string(),
            dir.join("data").to_string_lossy().into_owned(),
        ),
    ]);
    map3d_server::set_settings(settings).map_err(|_| "서버 설정을 두 번 넣었습니다".to_string())?;
    let listener = tauri::async_runtime::block_on(async {
        let free = map3d_server::bind(None, PREFERRED_PORT).await.is_ok(); // 확인만 하고 닫는다
        map3d_server::bind(Some("127.0.0.1"), if free { PREFERRED_PORT } else { 0 }).await
    })
    .map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    tauri::async_runtime::spawn(async move {
        if let Err(e) = map3d_server::serve(listener, std::future::pending()).await {
            eprintln!("서버가 멈췄습니다: {e}");
        }
    });
    Ok(Studio {
        port,
        settings_dir: dir,
        env_example,
        zoom: Mutex::new(0),
        port_notice_shown: Mutex::new(false),
    })
}

fn is_local(url: &tauri::Url, port: u16) -> bool {
    url.scheme() == "http"
        && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
        && url.port() == Some(port)
}

fn create_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let port = app.state::<Studio>().port;
    let url: tauri::Url = format!("http://localhost:{port}/")
        .parse()
        .map_err(url_error)?;
    let opener = app.clone();
    let new_window_opener = app.clone();
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url))
        .title("Map3D Studio")
        .inner_size(1440.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .background_color(tauri::window::Color(0x1c, 0x27, 0x26, 0xff))
        // 앱 밖 주소(외부 지도 링크 등)는 기본 브라우저로
        .on_navigation(move |url| {
            if is_local(url, port)
                || url.scheme() == "about"
                || url.scheme() == "blob"
                || url.scheme() == "data"
            {
                return true;
            }
            let _ = opener.opener().open_url(url.as_str(), None::<&str>);
            false
        })
        .on_new_window(move |url, _features| {
            if !is_local(&url, port) {
                let _ = new_window_opener
                    .opener()
                    .open_url(url.as_str(), None::<&str>);
            }
            tauri::webview::NewWindowResponse::Deny
        })
        .initialization_script(if std::env::var_os("MAP3D_DIAG").is_some() {
            DIAG_SCRIPT
        } else {
            ""
        })
        .on_page_load(|webview, payload| {
            if payload.event() == PageLoadEvent::Finished {
                page_loaded(webview.app_handle());
            }
        })
        .build()?;
    Ok(window)
}

fn url_error(e: impl std::fmt::Display) -> tauri::Error {
    tauri::Error::AssetNotFound(e.to_string())
}

/// 화면을 다 읽은 뒤: 5173을 못 썼으면 한 번 알리고, 점검용 화면 저장(MAP3D_SNAPSHOT)을 한다.
fn page_loaded(app: &AppHandle) {
    let studio = app.state::<Studio>();
    let mut shown = studio
        .port_notice_shown
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if studio.port != PREFERRED_PORT && !*shown {
        *shown = true;
        app.dialog()
            .message(format!(
                "{PREFERRED_PORT} 포트를 다른 프로그램이 쓰고 있어 {} 포트로 열었습니다.\n\n네이버·구글 지도 키에 http://localhost:{PREFERRED_PORT} 만 등록돼 있으면 지도가 열리지 않을 수 있습니다. 다른 프로그램을 끄고 다시 실행해 주세요.",
                studio.port
            ))
            .title("Map3D Studio")
            .kind(MessageDialogKind::Info)
            .show(|_| {});
    }
    if let Ok(file) = std::env::var("MAP3D_SNAPSHOT") {
        let wait = std::env::var("MAP3D_SNAPSHOT_WAIT")
            .ok()
            .and_then(|w| w.trim().parse::<u64>().ok())
            .unwrap_or(9000);
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(wait));
            if let Err(e) = snapshot(&app, &file) {
                eprintln!("화면 저장 실패: {e}");
            }
            app.exit(0);
        });
    }
}

/// 점검용: 앱 창 화면만 PNG로 저장한다(macOS는 screencapture, 다른 OS는 지원하지 않음).
fn snapshot(app: &AppHandle, file: &str) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("창이 없습니다")?;
    let scale = window.scale_factor().map_err(|e| e.to_string())?;
    let pos = window
        .inner_position()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    let size = window
        .inner_size()
        .map_err(|e| e.to_string())?
        .to_logical::<f64>(scale);
    if !cfg!(target_os = "macos") {
        return Err("이 OS에서는 MAP3D_SNAPSHOT을 지원하지 않습니다".into());
    }
    let region = format!("{},{},{},{}", pos.x, pos.y, size.width, size.height);
    let status = std::process::Command::new("/usr/sbin/screencapture")
        .args(["-x", "-R", &region, file])
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("screencapture {status}"))
    }
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let mac = cfg!(target_os = "macos");
    let mut file = SubmenuBuilder::new(app, "파일")
        .item(&MenuItemBuilder::with_id("open_env", "API 키 설정(.env) 열기…").build(app)?)
        .item(&MenuItemBuilder::with_id("open_dir", "설정 폴더 열기").build(app)?)
        .separator()
        .item(&MenuItemBuilder::with_id("relaunch", "다시 실행(키 적용)").build(app)?);
    if !mac {
        file = file
            .separator()
            .item(&PredefinedMenuItem::quit(app, Some("끝내기"))?);
    }
    let edit = SubmenuBuilder::new(app, "편집")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let view = SubmenuBuilder::new(app, "보기")
        .item(
            &MenuItemBuilder::with_id("reload", "새로고침")
                .accelerator("CmdOrCtrl+R")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("fullscreen", "전체화면")
                .accelerator(if mac { "Ctrl+Cmd+F" } else { "F11" })
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("zoom_reset", "실제 크기")
                .accelerator("CmdOrCtrl+0")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("zoom_in", "확대")
                .accelerator("CmdOrCtrl+=")
                .build(app)?,
        )
        .item(
            &MenuItemBuilder::with_id("zoom_out", "축소")
                .accelerator("CmdOrCtrl+-")
                .build(app)?,
        )
        .separator()
        .item(
            &MenuItemBuilder::with_id("devtools", "개발자 도구")
                .accelerator(if mac { "Alt+Cmd+I" } else { "Ctrl+Shift+I" })
                .build(app)?,
        )
        .build()?;
    let window = SubmenuBuilder::new(app, "창")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;
    let mut menu = MenuBuilder::new(app);
    if mac {
        let app_menu = SubmenuBuilder::new(app, "Map3D Studio")
            .about(None)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?;
        menu = menu.item(&app_menu);
    }
    menu.item(&file.build()?)
        .item(&edit)
        .item(&view)
        .item(&window)
        .build()
}

fn on_menu(app: &AppHandle, id: &str) {
    let studio = app.state::<Studio>();
    let window = app.get_webview_window("main");
    match id {
        "open_env" => {
            let f = match ensure_env_file(&studio.settings_dir, &studio.env_example) {
                Ok(f) => f,
                Err(e) => return eprintln!(".env를 만들지 못했습니다: {e}"),
            };
            if app
                .opener()
                .open_path(f.to_string_lossy(), None::<&str>)
                .is_err()
            {
                let _ = app.opener().reveal_item_in_dir(&f);
            }
            app.dialog()
                .message(format!("API 키 파일(.env)을 열었습니다.\n\n키를 넣고 저장한 뒤 앱을 다시 실행하면 적용됩니다.\n\n{}", f.display()))
                .title("API 키 설정")
                .kind(MessageDialogKind::Info)
                .show(|_| {});
        }
        "open_dir" => {
            let _ = std::fs::create_dir_all(&studio.settings_dir);
            let _ = app
                .opener()
                .open_path(studio.settings_dir.to_string_lossy(), None::<&str>);
        }
        "relaunch" => {
            // 한 번만 실행 잠금을 먼저 푼다: 그대로 두면 새로 뜬 앱이 꺼지는 중인 이 앱을 보고 스스로 끝나 아무 창도 남지 않는다
            tauri_plugin_single_instance::destroy(app);
            app.restart()
        }
        "reload" => {
            if let Some(w) = window {
                let _ = w.eval("location.reload()");
            }
        }
        "fullscreen" => {
            if let Some(w) = window {
                let _ = w.set_fullscreen(!w.is_fullscreen().unwrap_or(false));
            }
        }
        "zoom_reset" | "zoom_in" | "zoom_out" => {
            let mut level = studio
                .zoom
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            *level = match id {
                "zoom_in" => (*level + 1).min(9),
                "zoom_out" => (*level - 1).max(-8),
                _ => 0,
            };
            if let Some(w) = window {
                let _ = w.set_zoom(1.2_f64.powi(*level)); // Electron과 같은 단계(1.2배)
            }
        }
        "devtools" => {
            if let Some(w) = window {
                if w.is_devtools_open() {
                    w.close_devtools()
                } else {
                    w.open_devtools()
                }
            }
        }
        _ => {}
    }
}

fn main() {
    let app = tauri::Builder::default()
        // 한 번만 실행(두 번째 실행은 이미 열린 창을 앞으로)
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .menu(build_menu)
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .setup(|app| {
            let handle = app.handle().clone();
            match start_server(&handle) {
                Ok(studio) => {
                    app.manage(studio);
                    create_window(&handle)?;
                }
                Err(e) => {
                    handle
                        .dialog()
                        .message(format!("서버를 켜지 못했습니다: {e}"))
                        .title("Map3D Studio")
                        .kind(MessageDialogKind::Error)
                        .blocking_show();
                    handle.exit(1);
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    let app = match app {
        Ok(app) => app,
        Err(e) => {
            eprintln!("Map3D Studio를 켜지 못했습니다: {e}");
            std::process::exit(1);
        }
    };
    app.run(|app, event| match event {
        // macOS: 창을 다 닫아도 앱은 남고, Dock 아이콘을 누르면 창을 다시 연다
        RunEvent::ExitRequested {
            code: None, api, ..
        } if cfg!(target_os = "macos") => api.prevent_exit(),
        #[cfg(target_os = "macos")]
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } if app.get_webview_window("main").is_none() && app.try_state::<Studio>().is_some() => {
            let _ = create_window(app);
        }
        _ => {}
    });
}
