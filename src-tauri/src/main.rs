// DeskHub —— 桌面统一通知（第一个来源：T3 Code）
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod flash;
mod gesture;
mod notif;
mod remind;
mod sys;
mod t3;

use serde::{Deserialize, Serialize};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    tray::TrayIconBuilder,
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

// 窗口要放得下：特大字号（15px）时 3 叠 + 一叠展开 + 底部胶囊
const TOAST_W: f64 = 400.0;
const TOAST_H: f64 = 700.0;
const FONTS: [(&str, &str, &str); 4] = [("11", "小", "Small"), ("12", "标准", "Default"), ("13.5", "大", "Large"), ("15", "特大", "Extra large")];

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Toast {
    source: String,
    source_name: String,
    badge: String,
    target: Option<String>,
    title: String,
    project: String,
    text: String,
    failed: bool,
    sticky: bool, // 不自动收起（闪光提醒：等你切过去才消失）
    due: bool,    // 截止提醒：橘色外框
    at: u64,
}

#[derive(Serialize, Deserialize, Clone)]
struct Config {
    theme: String, // system | light | dark
    #[serde(default = "default_font")]
    font: String, // 通知卡片字号（px），卡片尺寸按它等比缩放
    #[serde(default)]
    muted: Vec<String>, // 不提醒的软件（显示名）
    #[serde(default = "yes")]
    gesture: bool, // 左右键一起按下往下拉 → 日程面板
}

fn yes() -> bool {
    true
}

fn default_font() -> String {
    "12".into()
}

#[derive(Serialize)]
struct Prefs {
    theme: String,
    font: String,
    lang: String,
}

#[derive(Default)]
struct Shared {
    rects: Vec<[f64; 4]>,
    pass_through: bool,
    pending: Vec<Toast>,
    theme_sent: String,
}

struct AppState {
    shared: Arc<Mutex<Shared>>,
    config: Mutex<Config>,
    data_dir: PathBuf,
    // 托盘「提醒哪些软件」子菜单，和已经列进去的软件名
    apps_menu: Mutex<Option<(Submenu<tauri::Wry>, Vec<String>)>>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// 数据放在程序旁边的 data 目录（便携）；不可写时退回系统应用数据目录
fn data_dir(app: &AppHandle) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let d = dir.join("data");
            if std::fs::create_dir_all(&d).is_ok() && std::fs::write(d.join(".probe"), b"").is_ok() {
                return d;
            }
        }
    }
    app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("data"))
}

fn effective_theme(cfg: &Config) -> String {
    match cfg.theme.as_str() {
        "light" | "dark" => cfg.theme.clone(),
        _ => if sys::system_is_dark() { "dark".into() } else { "light".into() },
    }
}

fn toast_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("toast")
}

fn place_toast(win: &WebviewWindow) {
    if let Ok(Some(m)) = win.primary_monitor() {
        let wa = m.work_area();
        let scale = m.scale_factor();
        let w = (TOAST_W * scale) as u32;
        let h = (TOAST_H * scale) as u32;
        let _ = win.set_size(PhysicalSize::new(w, h));
        let _ = win.set_position(PhysicalPosition::new(wa.position.x + wa.size.width as i32 - w as i32, wa.position.y));
    }
}

fn show_toast(app: &AppHandle, t: Toast) {
    let state = app.state::<AppState>();
    if sys::do_not_disturb() {
        // 全屏 / 游戏 / 演示：先攒着，结束后再弹
        state.shared.lock().unwrap().pending.push(t);
        return;
    }
    let Some(win) = toast_window(app) else { return };
    if !win.is_visible().unwrap_or(false) {
        place_toast(&win);
        let _ = win.set_ignore_cursor_events(true);
        state.shared.lock().unwrap().pass_through = true;
        let _ = win.show();
    }
    let _ = win.emit("toast", t);
}

fn t3_toast(th: &t3::Thread, failed: bool) -> Toast {
    Toast {
        source: "t3".into(),
        source_name: "T3 Code".into(),
        badge: "T3".into(),
        target: Some(th.id.clone()),
        title: th.title.clone(),
        project: th.project.clone(),
        text: if failed { sys::tr("这一轮中断了，点开看看原因", "This turn was interrupted. Click to see why.").into() } else { th.native_id.as_deref().map(t3::last_reply).unwrap_or_default() },
        failed,
        sticky: false,
        due: false,
        at: now_ms(),
    }
}

fn info_toast(title: &str, text: &str) -> Toast {
    Toast {
        source: "app".into(),
        source_name: "DeskHub".into(),
        badge: "DH".into(),
        target: None,
        title: title.into(),
        project: String::new(),
        text: text.into(),
        failed: false,
        sticky: false,
        due: false,
        at: now_ms(),
    }
}

// ---------- 前端调用的命令 ----------
#[tauri::command]
fn toast_rects(state: tauri::State<AppState>, rects: Vec<[f64; 4]>) {
    state.shared.lock().unwrap().rects = rects;
}

#[tauri::command]
fn toast_empty(app: AppHandle, state: tauri::State<AppState>) {
    state.shared.lock().unwrap().rects.clear();
    if let Some(w) = toast_window(&app) {
        let _ = w.hide();
    }
}

#[tauri::command]
fn toast_open(app: AppHandle, source: String, target: String) {
    // 每个来源怎么跳转；以后加微信等来源在这里扩展
    match source.as_str() {
        // 日程提醒：打开面板，跳到那件事上
        "sched" => {
            if let Some(w) = panel_window(&app) {
                if !w.is_visible().unwrap_or(false) {
                    toggle_panel(&app);
                }
                let _ = w.emit("sched-focus", target.trim_start_matches("sched:").to_string());
            }
        }
        "t3" => sys::open_url(&t3::thread_link(&target)),
        // 命令行 AI：把终端拉到前面
        "cli:claude" => {
            for n in ["windowsterminal", "pwsh", "powershell", "cmd", "code", "mintty"] {
                if flash::activate_app(n) {
                    break;
                }
            }
        }
        // 通知中心来的：先找它已经开着的窗口拉到前面；没开着就按应用 ID 打开它（和从开始菜单点开一样）
        s if s.starts_with("nc:") => {
            if !flash::activate_app(&s[3..]) && !target.is_empty() && !target.contains('\\') {
                sys::open_url(&format!("shell:AppsFolder\\{target}"));
            }
        }
        s if s.starts_with("win:") => {
            if let Ok(h) = target.parse::<isize>() {
                flash::activate(h);
            }
        }
        _ => {}
    }
}

#[tauri::command]
fn copy_text(text: String) -> bool {
    sys::copy_text(&text)
}

#[tauri::command]
fn current_prefs(state: tauri::State<AppState>) -> Prefs {
    let cfg = state.config.lock().unwrap();
    Prefs { theme: effective_theme(&cfg), font: cfg.font.clone(), lang: if sys::is_zh() { "zh".into() } else { "en".into() } }
}

// ---------- 其他软件的提醒（任务栏闪光、通知中心） ----------
/// 卡片左上角的小字：中文取第一个字，英文取一两个大写字母
fn badge_of(name: &str) -> String {
    let caps: String = name.chars().filter(|c| c.is_ascii_uppercase()).take(2).collect();
    match name.chars().next() {
        Some(c) if c.is_ascii() => if caps.len() == 2 { caps } else { c.to_ascii_uppercase().to_string() },
        Some(c) => c.to_string(),
        None => "?".into(),
    }
}

/// 来自其他软件的卡片：先把软件登记进托盘菜单；被静音的不弹
fn offer_app_toast(app: &AppHandle, t: Toast) {
    let state = app.state::<AppState>();
    let name = t.source_name.clone();
    let muted = state.config.lock().unwrap().muted.contains(&name);
    if let Some((menu, listed)) = state.apps_menu.lock().unwrap().as_mut() {
        if !listed.contains(&name) {
            if let Ok(item) = CheckMenuItem::with_id(app, format!("app:{name}"), &name, true, !muted, None::<&str>) {
                let _ = menu.append(&item);
                listed.push(name.clone());
            }
        }
    }
    if muted || from_focused_app(&t) {
        return;
    }
    show_toast(app, t);
}

/// AI 工具：同时跑好几个任务，正在看它时别的任务完成了也要提醒
const AI_APPS: [&str; 14] = [
    "claude", "antigravity", "codex", "cursor", "chatgpt", "openai", "gemini", "copilot", "windsurf", "trae", "kimi", "deepseek", "豆包", "t3 code",
];
/// 托盘「提醒哪些软件」里预先列出的 AI 桌面端（名字要和 notif::app_name 认出来的一致）
const PRESET_APPS: [&str; 4] = ["Claude", "ChatGPT", "Codex", "Gemini"];
/// 浏览器：发通知的往往是后台标签页，你正在看的是别的网页
const BROWSERS: [&str; 6] = ["edge", "chrome", "firefox", "msedge", "brave", "opera"];

/// 消息来自你正在用的软件（AI 工具和浏览器除外）→ 你已经看得到，不弹
fn from_focused_app(t: &Toast) -> bool {
    let Some((exe, name)) = flash::foreground_app() else { return false };
    let stem = exe.trim_end_matches(".exe").to_string();
    let key = t.source_name.to_lowercase();
    let fg = [stem, name.to_lowercase()];
    if [&key, &fg[0], &fg[1]].iter().any(|s| AI_APPS.iter().chain(BROWSERS.iter()).any(|a| s.contains(a))) {
        return false;
    }
    t.source == format!("win:{exe}") || fg.iter().any(|f| !f.is_empty() && (*f == key || f.contains(&key) || key.contains(f.as_str())))
}

fn flash_loop(app: AppHandle) {
    let (tx, rx) = std::sync::mpsc::channel();
    flash::start(tx);
    gesture::ENABLED.store(app.state::<AppState>().config.lock().unwrap().gesture, std::sync::atomic::Ordering::Relaxed);
    gesture::start();
    thread::spawn(move || {
        for e in rx {
            match e {
                flash::Event::Flash { hwnd, exe, name, title } => {
                    // DeskHub 自己、T3（已有更详细的完成提醒）不重复提醒
                    if exe == "deskhub.exe" || exe.starts_with("t3 code") {
                        continue;
                    }
                    let open_txt = if sys::is_zh() { format!("点击打开{name}") } else { format!("Click to open {name}") };
                    let t = Toast {
                        source: format!("win:{exe}"),
                        badge: badge_of(&name),
                        title: if title.is_empty() || title == name { sys::tr("有新消息", "New messages").into() } else { title },
                        source_name: name,
                        target: Some(hwnd.to_string()),
                        project: String::new(),
                        text: open_txt,
                        failed: false,
                        sticky: false, // 跟其他卡一样 10 秒倒计时收起；切到那个窗口也会马上收
                        due: false,
                        at: now_ms(),
                    };
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || offer_app_toast(&a, t));
                }
                flash::Event::GestureOpen | flash::Event::GestureClose => {
                    let open = matches!(e, flash::Event::GestureOpen);
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || {
                        let vis = panel_window(&a).and_then(|w| w.is_visible().ok()).unwrap_or(false);
                        if vis != open {
                            toggle_panel(&a);
                            if open {
                                grab_right_release(&a);
                            }
                        }
                    });
                }
                flash::Event::Hotkey => {
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || toggle_panel(&a));
                }
                flash::Event::Gone { hwnd } => {
                    if let Some(w) = toast_window(&app) {
                        let _ = w.emit("toast-clear", hwnd.to_string());
                    }
                }
            }
        }
    });
}

// ---------- 日程面板 ----------
fn panel_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("panel")
}

/// 开合日程面板：开着就收起；没开就铺满鼠标所在的那块屏幕，再让网页弹出面板
fn toggle_panel(app: &AppHandle) {
    let Some(win) = panel_window(app) else { return };
    if win.is_visible().unwrap_or(false) {
        let _ = win.emit("panel-close", ());
        return;
    }
    let cur = app.cursor_position().ok();
    let mons = win.available_monitors().unwrap_or_default();
    let mon = cur
        .and_then(|c| {
            mons.iter().find(|m| {
                let (p, s) = (m.position(), m.size());
                c.x >= p.x as f64 && c.x < (p.x + s.width as i32) as f64 && c.y >= p.y as f64 && c.y < (p.y + s.height as i32) as f64
            })
        })
        .cloned()
        .or_else(|| win.primary_monitor().ok().flatten());
    if let Some(m) = mon {
        let _ = win.set_position(*m.position());
        let _ = win.set_size(*m.size());
    }
    let _ = win.set_ignore_cursor_events(false);
    let _ = win.show();
    let _ = win.set_focus();
    let _ = win.emit("panel-open", ());
}

/// 预热：不抢焦点、鼠标穿透地显示一下（网页里整体只有 1% 不透明，看不见），让网页把第一帧画掉
fn warm_panel(app: &AppHandle) {
    let Some(win) = panel_window(app) else { return };
    if win.is_visible().unwrap_or(false) {
        return;
    }
    if let Ok(Some(m)) = win.primary_monitor() {
        let _ = win.set_position(*m.position());
        let _ = win.set_size(*m.size());
    }
    let _ = win.set_ignore_cursor_events(true);
    if let Ok(h) = win.hwnd() {
        unsafe {
            let _ = windows::Win32::UI::WindowsAndMessaging::ShowWindow(
                windows::Win32::Foundation::HWND(h.0 as _),
                windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE,
            );
        }
    }
    let _ = win.emit("panel-warm", ());
}

/// 面板后面那块屏幕的截图（网页坐标 → 屏幕物理像素）。
/// 走专用图片地址 http://deskhub.localhost/backdrop?x=&y=&w=&h=，网页像加载普通图片一样取，不经过消息通道（快得多）
fn backdrop_response(app: &AppHandle, query: &str) -> tauri::http::Response<Vec<u8>> {
    let q = |k: &str| query.split('&').find_map(|kv| kv.strip_prefix(&format!("{k}="))).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
    let bmp = panel_window(app).and_then(|win| {
        let pos = win.outer_position().ok()?;
        let k = win.scale_factor().ok()?;
        sys::capture_bmp(pos.x + (q("x") * k).round() as i32, pos.y + (q("y") * k).round() as i32, (q("w") * k).round() as i32, (q("h") * k).round() as i32)
    });
    match bmp {
        Some(b) => tauri::http::Response::builder().header("Content-Type", "image/bmp").header("Cache-Control", "no-store").body(b).unwrap(),
        None => tauri::http::Response::builder().status(404).body(Vec::new()).unwrap(),
    }
}

/// 面板网页里的报错记到 data\panel.log，方便排查（只记报错，不记内容）
#[tauri::command]
fn panel_log(state: tauri::State<AppState>, msg: String) {
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(state.data_dir.join("panel.log")) {
        let _ = writeln!(f, "{} {}", now_ms(), msg.chars().take(500).collect::<String>());
    }
}

#[tauri::command]
fn panel_hide(app: AppHandle) {
    // 用「右键 + 滚轮往上」收起时右键还按着：等松开再藏，免得这次松开落到下面的软件上弹出右键菜单
    if gesture::right_down() {
        thread::spawn(move || {
            for _ in 0..100 {
                if !gesture::right_down() {
                    break;
                }
                thread::sleep(Duration::from_millis(30));
            }
            thread::sleep(Duration::from_millis(60));
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(w) = panel_window(&a) {
                    let _ = w.hide();
                }
            });
        });
        return;
    }
    if let Some(w) = panel_window(&app) {
        let _ = w.hide();
    }
}

/// 「右键 + 滚轮往下」拉出面板时右键还按着：面板把鼠标接过来，这次松开落在面板上（面板不弹菜单），
/// 下面的软件就不会弹右键菜单；松开后马上把鼠标还回去
fn grab_right_release(app: &AppHandle) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetCapture, ReleaseCapture, SetCapture};
    let Some(w) = panel_window(app) else { return };
    let Ok(h) = w.hwnd() else { return };
    let hwnd = windows::Win32::Foundation::HWND(h.0 as _);
    unsafe {
        SetCapture(hwnd);
    }
    let a = app.clone();
    let raw = h.0 as isize;
    thread::spawn(move || {
        for _ in 0..200 {
            if !gesture::right_down() {
                break;
            }
            thread::sleep(Duration::from_millis(20));
        }
        thread::sleep(Duration::from_millis(40));
        let _ = a.run_on_main_thread(move || unsafe {
            if GetCapture().0 as isize == raw {
                let _ = ReleaseCapture();
            }
        });
    });
}

#[tauri::command]
fn date_pattern() -> String {
    sys::short_date_pattern()
}

fn sched_path(state: &AppState) -> PathBuf {
    state.data_dir.join("schedule.json")
}

#[tauri::command]
fn sched_load(state: tauri::State<AppState>) -> String {
    std::fs::read_to_string(sched_path(&state)).unwrap_or_default()
}

/// 先写临时文件再替换，写到一半断电也不会把原来的数据弄坏
#[tauri::command]
fn sched_save(state: tauri::State<AppState>, json: String) -> Result<(), String> {
    let p = sched_path(&state);
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, json.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

// ---------- 后台循环 ----------
/// 鼠标在卡片上时接收点击，否则穿透到下面的窗口
fn hover_loop(app: AppHandle, shared: Arc<Mutex<Shared>>) {
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(30));
        let Some(win) = toast_window(&app) else { continue };
        if !win.is_visible().unwrap_or(false) {
            continue;
        }
        let (Ok(cur), Ok(pos), Ok(scale)) = (app.cursor_position(), win.outer_position(), win.scale_factor()) else { continue };
        let x = (cur.x - pos.x as f64) / scale;
        let y = (cur.y - pos.y as f64) / scale;
        let mut s = shared.lock().unwrap();
        let over = s.rects.iter().any(|r| x >= r[0] && x <= r[0] + r[2] && y >= r[1] && y <= r[1] + r[3]);
        if over == s.pass_through {
            s.pass_through = !over;
            let _ = win.set_ignore_cursor_events(!over);
        }
    });
}

// ---------- 命令行 AI（Claude Code）：它的 Stop / Notification 钩子用 curl 把事件发到本机 127.0.0.1:47615 ----------
// 只在本机回环地址上听；没有事件时线程一直阻塞在 accept 上，不占 CPU。
const CLI_PORT: u16 = 47615;
fn cli_loop(app: AppHandle) {
    thread::spawn(move || {
        let Ok(l) = std::net::TcpListener::bind(("127.0.0.1", CLI_PORT)) else { return };
        for s in l.incoming().flatten() {
            let a = app.clone();
            thread::spawn(move || cli_conn(a, s));
        }
    });
}
fn cli_conn(app: AppHandle, mut s: std::net::TcpStream) {
    use std::io::{Read, Write};
    let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    let mut need: Option<usize> = None;
    loop {
        let Ok(n) = s.read(&mut chunk) else { break };
        if n == 0 { break; }
        buf.extend_from_slice(&chunk[..n]);
        if buf.len() > 512 * 1024 { return; }
        if need.is_none() {
            if let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                let head = String::from_utf8_lossy(&buf[..p]).to_lowercase();
                let len = head.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
                need = Some(p + 4 + len);
            }
        }
        if let Some(t) = need { if buf.len() >= t { break; } }
    }
    let _ = s.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
    let Some(p) = buf.windows(4).position(|w| w == b"\r\n\r\n") else { return };
    let head = String::from_utf8_lossy(&buf[..p]).to_string();
    if !head.starts_with("POST /claude") { return; }
    let Ok(v) = serde_json::from_slice::<serde_json::Value>(&buf[p + 4..]) else { return };
    let sid = v["session_id"].as_str().unwrap_or_default().to_string();
    // T3 里的对话 T3 自己会提醒，这里不重复
    if !sid.is_empty() && t3::is_t3_session(&sid) { return; }
    let ev = v["hook_event_name"].as_str().unwrap_or_default();
    let cwd = v["cwd"].as_str().unwrap_or_default();
    let project = cwd.trim_end_matches(['\\', '/']).rsplit(['\\', '/']).next().unwrap_or_default().to_string();
    let (title, text) = match ev {
        "Stop" => {
            let last = v["last_assistant_message"].as_str().map(|s| s.chars().take(400).collect::<String>()).filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| t3::last_reply(&sid));
            (sys::tr("这一轮完成了", "Turn finished").to_string(), last)
        }
        "Notification" => (sys::tr("在等你确认", "Waiting for you").to_string(), v["message"].as_str().unwrap_or_default().to_string()),
        _ => return,
    };
    let t = Toast {
        source: "cli:claude".into(),
        source_name: "Claude Code".into(),
        badge: "CC".into(),
        target: Some(sid),
        title,
        project,
        text,
        failed: false,
        sticky: false,
        due: false,
        at: now_ms(),
    };
    let a = app.clone();
    let _ = app.run_on_main_thread(move || offer_app_toast(&a, t));
}

fn poll_loop(app: AppHandle, shared: Arc<Mutex<Shared>>) {
    thread::spawn(move || {
        let mut watcher = t3::Watcher::new();
        let mut nc = notif::Watcher::new();
        let mut rm = remind::Watcher::new(app.state::<AppState>().data_dir.join("schedule.json"));
        let mut fg_prev = String::new();
        loop {
            // 你自己切到 T3（或跑 Claude Code 的终端）了：那边跑完的卡悄悄收起
            let fg = flash::foreground_app().map(|(e, _)| e).unwrap_or_default();
            if fg != fg_prev {
                let src = if fg.starts_with("t3 code") { "t3" } else if ["windowsterminal.exe", "pwsh.exe", "powershell.exe", "cmd.exe", "code.exe", "mintty.exe"].contains(&fg.as_str()) { "cli:claude" } else { "" };
                if !src.is_empty() {
                    if let Some(w) = toast_window(&app) {
                        let _ = w.emit("toast-clear-src", src.to_string());
                    }
                }
                fg_prev = fg;
            }
            for e in watcher.poll() {
                // 你正开着 T3、看的就是这条对话：它跑完你自己就看得到，不弹（中断了照样弹）
                if !e.failed
                    && flash::foreground_app().is_some_and(|(exe, _)| exe.starts_with("t3 code"))
                    && !e.thread.title.is_empty()
                    && flash::foreground_title().trim_end().ends_with(&format!("/ {}", e.thread.title.trim()))
                {
                    continue;
                }
                let t = t3_toast(&e.thread, e.failed);
                let a = app.clone();
                let _ = app.run_on_main_thread(move || show_toast(&a, t));
            }
            // 勿扰结束：把攒着的弹出来
            let flush = {
                let mut s = shared.lock().unwrap();
                if !s.pending.is_empty() && !sys::do_not_disturb() { std::mem::take(&mut s.pending) } else { vec![] }
            };
            // Windows 通知中心里的新通知
            for it in nc.poll() {
                let t = Toast {
                    source: format!("nc:{}", it.name),
                    badge: badge_of(&it.name),
                    source_name: it.name,
                    target: Some(it.app_id),
                    title: it.title,
                    project: String::new(),
                    text: it.text,
                    failed: false,
                    sticky: false,
                    due: false,
                    at: now_ms(),
                };
                let a = app.clone();
                let _ = app.run_on_main_thread(move || offer_app_toast(&a, t));
            }
            // 日程提醒：时刻、截止
            for e in rm.poll() {
                match e {
                    remind::Ev::Show(r) => {
                        let t = Toast {
                            source: "sched".into(),
                            source_name: sys::tr("日程提醒", "Schedule").into(),
                            badge: sys::tr("日程", "Cal").into(),
                            target: Some(format!("sched:{}", r.id)),
                            title: r.title,
                            project: String::new(),
                            text: r.text,
                            failed: false,
                            sticky: r.due,
                            due: r.due,
                            at: now_ms(),
                        };
                        let a = app.clone();
                        let _ = app.run_on_main_thread(move || show_toast(&a, t));
                    }
                    remind::Ev::Clear(id) => {
                        if let Some(w) = toast_window(&app) {
                            let _ = w.emit("toast-clear", format!("sched:{id}"));
                        }
                    }
                }
            }
            for t in flush {
                let a = app.clone();
                let _ = app.run_on_main_thread(move || show_toast(&a, t));
            }
            // 跟随系统深浅色
            let theme = effective_theme(&app.state::<AppState>().config.lock().unwrap());
            let changed = {
                let mut s = shared.lock().unwrap();
                if s.theme_sent != theme { s.theme_sent = theme.clone(); true } else { false }
            };
            if changed {
                let _ = app.emit("theme", theme);
            }
            thread::sleep(Duration::from_millis(1200));
        }
    });
}

// ---------- 托盘 ----------
fn save_config(state: &AppState) {
    let cfg = state.config.lock().unwrap().clone();
    let _ = std::fs::write(state.data_dir.join("config.json"), serde_json::to_string_pretty(&cfg).unwrap_or_default());
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let (theme, font) = {
        let st = app.state::<AppState>();
        let c = st.config.lock().unwrap();
        (c.theme.clone(), c.font.clone())
    };
    let title = MenuItem::with_id(app, "title", sys::tr("DeskHub 通知", "DeskHub Notifications"), false, None::<&str>)?;
    let sched = MenuItem::with_id(app, "panel", sys::tr("打开日程（Ctrl + Alt + Space）", "Open schedule (Ctrl + Alt + Space)"), true, None::<&str>)?;
    let demo = MenuItem::with_id(app, "demo", sys::tr("试一下弹窗", "Show a test notification"), true, None::<&str>)?;
    let demo_stack = MenuItem::with_id(app, "demo-stack", sys::tr("试一下叠放（连来 5 条）", "Show a stack (5 in a row)"), true, None::<&str>)?;
    let test = MenuItem::with_id(app, "test", sys::tr("测试跳转（5 秒后弹出最近的 T3 对话）", "Test jump (latest T3 thread in 5 s)"), true, None::<&str>)?;
    let t_sys = CheckMenuItem::with_id(app, "theme:system", sys::tr("跟随系统", "Follow system"), true, theme == "system", None::<&str>)?;
    let t_light = CheckMenuItem::with_id(app, "theme:light", sys::tr("纯白", "Light"), true, theme == "light", None::<&str>)?;
    let t_dark = CheckMenuItem::with_id(app, "theme:dark", sys::tr("纯黑", "Dark"), true, theme == "dark", None::<&str>)?;
    let themes = Submenu::with_items(app, sys::tr("弹窗颜色", "Color"), true, &[&t_sys, &t_light, &t_dark])?;
    let font_items: Vec<CheckMenuItem<tauri::Wry>> = FONTS
        .iter()
        .map(|(v, zh, en)| CheckMenuItem::with_id(app, format!("font:{v}"), sys::tr(zh, en), true, font == *v, None::<&str>))
        .collect::<Result<_, _>>()?;
    let font_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = font_items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>).collect();
    let fonts = Submenu::with_items(app, sys::tr("字号", "Text size"), true, &font_refs)?;
    // 常用 AI 桌面端先列出来（不用等它先发过一次通知），再加上之前关掉的
    let muted = app.state::<AppState>().config.lock().unwrap().muted.clone();
    let mut listed: Vec<String> = PRESET_APPS.iter().map(|s| s.to_string()).collect();
    for n in &muted {
        if !listed.contains(n) {
            listed.push(n.clone());
        }
    }
    let mute_items: Vec<CheckMenuItem<tauri::Wry>> = listed
        .iter()
        .map(|n| CheckMenuItem::with_id(app, format!("app:{n}"), n, true, !muted.contains(n), None::<&str>))
        .collect::<Result<_, _>>()?;
    let mute_refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = mute_items.iter().map(|i| i as &dyn tauri::menu::IsMenuItem<tauri::Wry>).collect();
    let apps = Submenu::with_items(app, sys::tr("提醒哪些软件", "Notify me about"), true, &mute_refs)?;
    *app.state::<AppState>().apps_menu.lock().unwrap() = Some((apps.clone(), listed));
    let gest_on = app.state::<AppState>().config.lock().unwrap().gesture;
    let gest = CheckMenuItem::with_id(app, "gesture", sys::tr("鼠标手势：按住右键 + 滚轮往下", "Mouse gesture: hold right button + scroll down"), true, gest_on, None::<&str>)?;
    let auto = CheckMenuItem::with_id(app, "autostart", sys::tr("开机自动启动", "Start with Windows"), true, sys::autostart_enabled(), None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", sys::tr("退出", "Quit"), true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&title, &sep, &sched, &demo, &demo_stack, &test, &themes, &fonts, &apps, &gest, &auto, &sep2, &quit])?;

    let theme_items = [t_sys.clone(), t_light.clone(), t_dark.clone()];
    let font_items_c = font_items.clone();
    TrayIconBuilder::with_id("main")
        .icon(app.default_window_icon().cloned().expect("icon"))
        .tooltip(sys::tr("DeskHub 通知", "DeskHub Notifications"))
        .menu(&menu)
        .on_menu_event(move |app, ev| {
            let id = ev.id().as_ref();
            match id {
                "quit" => app.exit(0),
                "panel" => toggle_panel(app),
                "demo" => show_toast(app, info_toast(sys::tr("这是一条测试提醒", "This is a test notification"), sys::tr("T3 对话完成时会这样提醒，点一下就回到那个对话", "You'll see this when a T3 thread finishes. Click to jump back to it."))),
                "autostart" => sys::set_autostart(!sys::autostart_enabled()),
                "gesture" => {
                    let state = app.state::<AppState>();
                    let on = {
                        let mut c = state.config.lock().unwrap();
                        c.gesture = !c.gesture;
                        c.gesture
                    };
                    gesture::ENABLED.store(on, std::sync::atomic::Ordering::Relaxed);
                    save_config(&state);
                }
                "demo-stack" => {
                    let a = app.clone();
                    thread::spawn(move || {
                        let msgs = if sys::is_zh() {
                            [
                                ("周报整理", "这一轮已完成，点击回到对话"),
                                ("叠放动效", "第二条：最前面的卡片不动，后面长出一条边"),
                                ("日程面板", "第三条：最多叠 3 张"),
                                ("微信来源", "第四条：之后只累加右下角的数字"),
                                ("字号调节", "托盘菜单 → 字号，卡片会等比缩放"),
                            ]
                        } else {
                            [
                                ("Weekly report", "This turn is done. Click to go back."),
                                ("Stack motion", "Second: the front card stays, an edge grows behind it"),
                                ("Schedule panel", "Third: up to 3 cards in a stack"),
                                ("WeChat source", "Fourth: after that only the counter goes up"),
                                ("Text size", "Tray menu → Text size scales the cards"),
                            ]
                        };
                        for (title, text) in msgs {
                            let b = a.clone();
                            let t = info_toast(title, text);
                            let _ = a.run_on_main_thread(move || show_toast(&b, t));
                            thread::sleep(Duration::from_millis(450));
                        }
                    });
                }
                _ if id.starts_with("font:") => {
                    let v = id.trim_start_matches("font:").to_string();
                    for it in &font_items_c {
                        let _ = it.set_checked(it.id().as_ref() == id);
                    }
                    let state = app.state::<AppState>();
                    state.config.lock().unwrap().font = v.clone();
                    save_config(&state);
                    if let Some(w) = toast_window(app) {
                        let _ = w.emit("font", v);
                    }
                }
                "test" => {
                    let a = app.clone();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_secs(5));
                        if let Some(th) = t3::Watcher::new().latest() {
                            let t = t3_toast(&th, false);
                            let b = a.clone();
                            let _ = a.run_on_main_thread(move || show_toast(&b, t));
                        }
                    });
                }
                _ if id.starts_with("app:") => {
                    let name = id.trim_start_matches("app:").to_string();
                    let state = app.state::<AppState>();
                    let on = {
                        let mut c = state.config.lock().unwrap();
                        if let Some(i) = c.muted.iter().position(|m| *m == name) {
                            c.muted.remove(i);
                            true
                        } else {
                            c.muted.push(name.clone());
                            false
                        }
                    };
                    save_config(&state);
                    let menu = state.apps_menu.lock().unwrap().as_ref().map(|(m, _)| m.clone());
                    if let Some(tauri::menu::MenuItemKind::Check(c)) = menu.and_then(|m| m.get(id)) {
                        let _ = c.set_checked(on);
                    }
                }
                _ if id.starts_with("theme:") => {
                    let v = id.trim_start_matches("theme:").to_string();
                    for it in &theme_items {
                        let _ = it.set_checked(it.id().as_ref() == id);
                    }
                    let state = app.state::<AppState>();
                    state.config.lock().unwrap().theme = v;
                    save_config(&state);
                }
                _ => {}
            }
        })
        .build(app)?;
    Ok(())
}

fn main() {
    // 万一哪个后台线程崩了，把原因记到 data\panic.log（只记报错位置，不记内容）
    std::panic::set_hook(Box::new(|info| {
        use std::io::Write;
        if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("data"))) {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("panic.log")) {
                let _ = writeln!(f, "{} {}", now_ms(), info);
            }
        }
    }));
    if !sys::claim_single_instance() {
        return;
    }
    tauri::Builder::default()
        .register_uri_scheme_protocol("deskhub", |ctx, req| {
            if req.uri().path() == "/backdrop" {
                backdrop_response(ctx.app_handle(), req.uri().query().unwrap_or(""))
            } else {
                tauri::http::Response::builder().status(404).body(Vec::new()).unwrap()
            }
        })
        .invoke_handler(tauri::generate_handler![toast_rects, toast_empty, toast_open, copy_text, current_prefs, panel_hide, panel_log, sched_load, sched_save, date_pattern])
        .setup(|app| {
            let handle = app.handle().clone();
            let dir = data_dir(&handle);
            let config: Config = std::fs::read_to_string(dir.join("config.json"))
                .ok()
                .and_then(|s| serde_json::from_str(&s).ok())
                .unwrap_or(Config { theme: "system".into(), font: default_font(), muted: vec![], gesture: true });
            let shared = Arc::new(Mutex::new(Shared::default()));
            app.manage(AppState { shared: shared.clone(), config: Mutex::new(config), data_dir: dir.clone(), apps_menu: Mutex::new(None) });

            let win = WebviewWindowBuilder::new(app, "toast", WebviewUrl::App("toast.html".into()))
                .title("DeskHub")
                .inner_size(TOAST_W, TOAST_H)
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .focused(false)
                .focusable(false)
                .visible(false)
                .data_directory(dir.join("webview"))
                .build()?;
            place_toast(&win);

            // 日程面板：启动时就建好藏着，拉出来不用等
            let lang = if sys::is_zh() { "zh" } else { "en" };
            WebviewWindowBuilder::new(app, "panel", WebviewUrl::App("panel.html".into()))
                .initialization_script(format!("window.DESKHUB_LANG = '{lang}';"))
                .title("DeskHub")
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .visible(false)
                .data_directory(dir.join("webview"))
                .build()?;

            // 开机 3 秒后把面板在后台看不见地开合一次：网页第一次真正画出来（布局、玻璃、动画）都在这时做掉，你第一次拉出来就不卡
            {
                let a = handle.clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(3));
                    let b = a.clone();
                    let _ = a.run_on_main_thread(move || warm_panel(&b));
                    thread::sleep(Duration::from_millis(2500));
                    if let Some(w) = panel_window(&a) {
                        let _ = w.set_ignore_cursor_events(false);
                    }
                });
            }
            build_tray(&handle)?;
            hover_loop(handle.clone(), shared.clone());
            poll_loop(handle.clone(), shared);
            flash_loop(handle.clone());
            cli_loop(handle.clone());
            // 开发用：--demo 启动后弹一张演示卡片
            if std::env::args().any(|a| a == "--demo") {
                let a = handle.clone();
                thread::spawn(move || {
                    thread::sleep(Duration::from_millis(1500));
                    let b = a.clone();
                    let _ = a.run_on_main_thread(move || show_toast(&b, info_toast(sys::tr("这是一条测试提醒", "This is a test notification"), sys::tr("T3 对话完成时会这样提醒，点一下就回到那个对话", "You'll see this when a T3 thread finishes. Click to jump back to it."))));
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("启动失败")
        .run(|_app, ev| {
            if let tauri::RunEvent::ExitRequested { api, code, .. } = ev {
                // 没有可见主窗口也继续在托盘运行；只有"退出"菜单才真正退出
                if code.is_none() {
                    api.prevent_exit();
                }
            }
        });
}
