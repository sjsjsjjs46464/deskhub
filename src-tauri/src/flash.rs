//! 任务栏闪橘光的软件 → 通知卡片
//!
//! 做法：建一个隐藏窗口，用 RegisterShellHookWindow 登记，被动接收 Windows 发给任务栏的
//! "某个窗口在闪 / 某个窗口被激活 / 某个窗口关了" 广播。不往任何软件里注入，也不挂钩任何软件。
use std::collections::HashMap;
use std::time::Instant;
use std::sync::{mpsc::Sender, Mutex, OnceLock};
use windows::core::{w, PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::*;

const HSHELL_WINDOWDESTROYED_: usize = 2;
const HSHELL_WINDOWACTIVATED_: usize = 4;
const HSHELL_RUDEAPPACTIVATED_: usize = 0x8004;
const HSHELL_FLASH_: usize = 0x8006;

pub enum Event {
    /// 窗口开始闪：(窗口句柄, exe 文件名小写, 软件名, 窗口标题)
    Flash { hwnd: isize, exe: String, name: String, title: String },
    /// 窗口被切到前面或关掉了：对应卡片收起
    Gone { hwnd: isize },
    /// 按了全局快捷键 Ctrl + Alt + Space（开合日程面板）
    Hotkey,
    /// 按住右键 + 滚轮往下 / 往上（见 gesture.rs）
    GestureOpen,
    GestureClose,
}

static TX: OnceLock<Mutex<Sender<Event>>> = OnceLock::new();
static SHELL_MSG: OnceLock<u32> = OnceLock::new();
static FLASHING: Mutex<Option<HashMap<isize, (u32, Instant)>>> = Mutex::new(None); // 正在闪的窗口 → (进程号, 最近一次闪)
const NEW_FLASH_GAP: f32 = 3.0; // 停了 3 秒以上又闪，算又来了一条

fn pid_of(h: isize) -> u32 {
    let mut p = 0u32;
    unsafe { GetWindowThreadProcessId(HWND(h as _), Some(&mut p)) };
    p
}

pub(crate) fn send(e: Event) {
    if let Some(tx) = TX.get() {
        let _ = tx.lock().unwrap().send(e);
    }
}

/// 在独立线程里跑隐藏窗口和消息循环
pub fn start(tx: Sender<Event>) {
    let _ = TX.set(Mutex::new(tx));
    std::thread::spawn(|| unsafe {
        let Ok(inst) = GetModuleHandleW(None) else { return };
        let class = w!("DeskHubShellHook");
        let wc = WNDCLASSW { lpfnWndProc: Some(wnd_proc), hInstance: inst.into(), lpszClassName: class, ..Default::default() };
        RegisterClassW(&wc);
        let Ok(hwnd) = CreateWindowExW(WS_EX_TOOLWINDOW, class, w!("DeskHub"), WS_POPUP, 0, 0, 0, 0, None, None, Some(inst.into()), None) else { return };
        let _ = SHELL_MSG.set(RegisterWindowMessageW(w!("SHELLHOOK")));
        let _ = RegisterShellHookWindow(hwnd);
        // 全局快捷键也挂在这个隐藏窗口上（被别的软件占用时注册会失败，托盘里还能打开）
        {
            use windows::Win32::UI::Input::KeyboardAndMouse::{RegisterHotKey, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT, VK_SPACE};
            let _ = RegisterHotKey(Some(hwnd), 1, MOD_CONTROL | MOD_ALT | MOD_NOREPEAT, VK_SPACE.0 as u32);
        }
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

unsafe extern "system" fn wnd_proc(hwnd: HWND, msg: u32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if msg == WM_HOTKEY {
        send(Event::Hotkey);
        return LRESULT(0);
    }
    if Some(&msg) == SHELL_MSG.get() {
        let target = lp.0 as isize;
        let mut set = FLASHING.lock().unwrap();
        let set = set.get_or_insert_with(HashMap::new);
        match wp.0 {
            HSHELL_FLASH_ => {
                // 同一个窗口闪的过程中会反复收到，只在第一次时提醒
                let fg = GetForegroundWindow().0 as isize;
                let now = Instant::now();
                let fresh = match set.get_mut(&target) {
                    Some(v) => {
                        let gap = now.duration_since(v.1).as_secs_f32();
                        v.1 = now;
                        gap > NEW_FLASH_GAP
                    }
                    None => true,
                };
                if fg != target && fresh {
                    if let Some((exe, name)) = window_app(HWND(target as _)) {
                        set.insert(target, (pid_of(target), now));
                        send(Event::Flash { hwnd: target, exe, name, title: window_title(HWND(target as _)) });
                    }
                }
            }
            HSHELL_WINDOWACTIVATED_ | HSHELL_RUDEAPPACTIVATED_ => {
                // 同一个软件的任何窗口被切到前面都算看过了：闪的那个窗口和你点开的未必是同一个（比如微信）
                let pid = pid_of(target);
                let gone: Vec<isize> = set.iter().filter(|(h, (p, _))| **h == target || (pid != 0 && *p == pid)).map(|(h, _)| *h).collect();
                for h in gone {
                    set.remove(&h);
                    send(Event::Gone { hwnd: h });
                }
            }
            HSHELL_WINDOWDESTROYED_ => {
                if set.remove(&target).is_some() {
                    send(Event::Gone { hwnd: target });
                }
            }
            _ => {}
        }
        return LRESULT(0);
    }
    DefWindowProcW(hwnd, msg, wp, lp)
}

fn window_title(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let n = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..n.max(0) as usize])
}

/// 窗口属于哪个程序：(exe 文件名小写, 显示名)
pub(crate) fn window_app(hwnd: HWND) -> Option<(String, String)> {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
        let _ = CloseHandle(h);
        if !ok {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..len as usize]);
        let exe = path.rsplit('\\').next().unwrap_or(&path).to_lowercase();
        let name = known_name(&exe).map(String::from).or_else(|| file_description(&path)).unwrap_or_else(|| exe.trim_end_matches(".exe").to_string());
        Some((exe, name))
    }
}

fn known_name(exe: &str) -> Option<&'static str> {
    Some(match exe {
        "weixin.exe" | "wechat.exe" => crate::sys::tr("微信", "WeChat"),
        "wxwork.exe" => crate::sys::tr("企业微信", "WeCom"),
        "qq.exe" | "qqnt.exe" => "QQ",
        "dingtalk.exe" => crate::sys::tr("钉钉", "DingTalk"),
        "feishu.exe" | "lark.exe" => crate::sys::tr("飞书", "Lark"),
        "msedge.exe" => "Edge",
        "chrome.exe" => "Chrome",
        "outlook.exe" | "olk.exe" => "Outlook",
        "ms-teams.exe" | "teams.exe" => "Teams",
        _ => return None,
    })
}

/// 读 exe 自带的「文件说明」，比如 "Telegram Desktop"
fn file_description(path: &str) -> Option<String> {
    unsafe {
        let wide: Vec<u16> = path.encode_utf16().chain(Some(0)).collect();
        let p = PCWSTR(wide.as_ptr());
        let size = GetFileVersionInfoSizeW(p, None);
        if size == 0 {
            return None;
        }
        let mut data = vec![0u8; size as usize];
        GetFileVersionInfoW(p, None, size, data.as_mut_ptr() as _).ok()?;
        let mut ptr = std::ptr::null_mut();
        let mut len = 0u32;
        if !VerQueryValueW(data.as_ptr() as _, w!("\\VarFileInfo\\Translation"), &mut ptr, &mut len).as_bool() || len < 4 {
            return None;
        }
        let lang = *(ptr as *const u16);
        let cp = *(ptr as *const u16).add(1);
        let key: Vec<u16> = format!("\\StringFileInfo\\{lang:04x}{cp:04x}\\FileDescription").encode_utf16().chain(Some(0)).collect();
        if !VerQueryValueW(data.as_ptr() as _, PCWSTR(key.as_ptr()), &mut ptr, &mut len).as_bool() || len == 0 {
            return None;
        }
        let s = std::slice::from_raw_parts(ptr as *const u16, len as usize);
        let s = String::from_utf16_lossy(s).trim_end_matches('\0').trim().to_string();
        (!s.is_empty()).then_some(s)
    }
}

/// 你现在正盯着的窗口标题（T3 的标题是「Claude / 对话名」）
pub fn foreground_title() -> String {
    window_title(unsafe { GetForegroundWindow() })
}

/// 你现在正在用的软件：(exe 文件名小写, 显示名)
pub fn foreground_app() -> Option<(String, String)> {
    window_app(unsafe { GetForegroundWindow() })
}

/// 按软件名找它开着的主窗口，拉到前面；找不到返回 false
pub fn activate_app(name: &str) -> bool {
    let key = name.to_lowercase();
    if key.is_empty() {
        return false;
    }
    let mut found: Vec<isize> = vec![];
    unsafe extern "system" fn each(h: HWND, lp: LPARAM) -> windows::core::BOOL {
        let v = &mut *(lp.0 as *mut Vec<isize>);
        if IsWindowVisible(h).as_bool() && GetWindow(h, GW_OWNER).map(|o| o.0.is_null()).unwrap_or(true) && GetWindowTextLengthW(h) > 0 {
            v.push(h.0 as isize);
        }
        true.into()
    }
    unsafe {
        let _ = EnumWindows(Some(each), LPARAM(&mut found as *mut _ as isize));
    }
    for h in found {
        if let Some((exe, n)) = window_app(HWND(h as _)) {
            let stem = exe.trim_end_matches(".exe");
            if n.to_lowercase() == key || stem == key || n.to_lowercase().contains(&key) || (stem.len() > 2 && key.contains(stem)) {
                activate(h);
                return true;
            }
        }
    }
    false
}

/// 点卡片：把那个窗口拉到前面（和点任务栏按钮一样）
pub fn activate(hwnd: isize) {
    unsafe {
        let h = HWND(hwnd as _);
        if !IsWindow(Some(h)).as_bool() {
            return;
        }
        if IsIconic(h).as_bool() {
            let _ = ShowWindow(h, SW_RESTORE);
        }
        SwitchToThisWindow(h, true);
    }
}
