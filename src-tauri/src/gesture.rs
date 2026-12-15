//! 全局鼠标手势：按住右键 + 滚轮往下 → 拉出日程面板；按住右键 + 滚轮往上 → 收起
//!
//! 用 Windows 的低级鼠标钩子 WH_MOUSE_LL：只是看你自己的鼠标输入，不往任何软件里注入、不挂钩别的进程。
//! - 右键的按下 / 松开从不扣留、也不补发，软件照常收到，没有任何延迟。
//! - 只有「右键按着时的滚轮」被吃掉，变成手势。
//! - 手势后松开右键不弹菜单：拉出时面板把鼠标接过来（松开落在面板上，面板不弹菜单）；收起时等右键松开再藏窗口。
//! - 全屏 / 游戏 / 演示 / 勿扰时、前台是管理员权限的窗口时：完全不管。
use std::cell::Cell;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use windows::Win32::Foundation::{CloseHandle, HANDLE, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::*;

/// 托盘里可以关掉
pub static ENABLED: AtomicBool = AtomicBool::new(true);
/// 全屏 / 勿扰 / 前台是管理员窗口：后台线程每 0.4 秒查一次，钩子里只读这个值（钩子里不能做慢事，不然整个鼠标都会卡）
static SKIP: AtomicBool = AtomicBool::new(false);

thread_local! {
    static RDOWN: Cell<bool> = const { Cell::new(false) };
    static DID: Cell<bool> = const { Cell::new(false) };   // 这次按住右键时做过手势
}
/// 手势后松开右键：这个时间点（毫秒）之前弹出的右键菜单直接关掉
static KILL_UNTIL: AtomicU64 = AtomicU64::new(0);
pub fn dbg(msg: &str) {
    use std::io::Write;
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.join("data"))) {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("gesture.log")) {
            let _ = writeln!(f, "{} {}", now_ms(), msg);
        }
    }
}
fn now_ms() -> u64 { unsafe { windows::Win32::System::SystemInformation::GetTickCount64() } }

/// 手势松手后，桌面 / 资源管理器这类软件照样会弹右键菜单（它们按下时就抓住了鼠标，我们接不走）。
/// 菜单一弹出就藏起来并按 Esc 关掉。只管标准菜单（#32768），微信的窗口一律不碰。
unsafe extern "system" fn on_menu(_h: windows::Win32::UI::Accessibility::HWINEVENTHOOK, _ev: u32, hwnd: windows::Win32::Foundation::HWND, _o: i32, _c: i32, _t: u32, _ms: u32) {
    unsafe {
        let mut cls = [0u16; 64];
        let n = GetClassNameW(hwnd, &mut cls).max(0) as usize;
        if now_ms() > KILL_UNTIL.load(Ordering::Relaxed) || hwnd.0.is_null() {
            return;
        }
        if String::from_utf16_lossy(&cls[..n]) != "#32768" {
            return;
        }
        if let Some((exe, _)) = crate::flash::window_app(hwnd) {
            if exe.contains("weixin") || exe.contains("wechat") || exe == "wxwork.exe" {
                return;
            }
        }
        KILL_UNTIL.store(0, Ordering::Relaxed);
        let _ = ShowWindowAsync(hwnd, SW_HIDE);
        let _ = PostMessageW(Some(hwnd), WM_KEYDOWN, WPARAM(0x1B), LPARAM(0x0001_0001));
        let _ = PostMessageW(Some(hwnd), WM_KEYUP, WPARAM(0x1B), LPARAM(0xC001_0001u32 as isize));
        // 保险：万一菜单没关掉，别让一个看不见的菜单吃掉下一次点击 → 0.3 秒后还在就重新显示出来
        let raw = hwnd.0 as isize;
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let h = windows::Win32::Foundation::HWND(raw as _);
            unsafe {
                if IsWindow(Some(h)).as_bool() && !IsWindowVisible(h).as_bool() {
                    let mut info = GUITHREADINFO { cbSize: std::mem::size_of::<GUITHREADINFO>() as u32, ..Default::default() };
                    let tid = GetWindowThreadProcessId(h, None);
                    if GetGUIThreadInfo(tid, &mut info).is_ok() && (info.flags.0 & GUI_INMENUMODE.0) != 0 {
                        let _ = ShowWindowAsync(h, SW_SHOWNOACTIVATE);
                    }
                }
            }
        });
    }
}

/// 鼠标下面的窗口是不是管理员权限的（我们没管理员权限时，往里补发点击会被系统挡掉）
fn elevated_under(pt: POINT) -> bool {
    unsafe {
        let h = WindowFromPoint(pt);
        if h.0.is_null() {
            return false;
        }
        let root = GetAncestor(h, GA_ROOT);
        let mut pid = 0u32;
        GetWindowThreadProcessId(if root.0.is_null() { h } else { root }, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return false;
        }
        let Ok(p) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return true };
        let mut tok = HANDLE::default();
        let ok = OpenProcessToken(p, TOKEN_QUERY, &mut tok).is_ok();
        let _ = CloseHandle(p);
        if !ok {
            return true;
        }
        let mut e = TOKEN_ELEVATION::default();
        let mut len = 0u32;
        let r = GetTokenInformation(tok, TokenElevation, Some(&mut e as *mut _ as _), std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut len);
        let _ = CloseHandle(tok);
        r.is_err() || e.TokenIsElevated != 0
    }
}


unsafe extern "system" fn hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    let pass = || unsafe { CallNextHookEx(None, code, wp, lp) };
    if code < 0 {
        return pass();
    }
    let m = unsafe { &*(lp.0 as *const MSLLHOOKSTRUCT) };
    let msg = wp.0 as u32;
    // 右键按下、松开一律原样放过（不扣、不补发 → 没有延迟，各软件的右键照常）
    match msg {
        WM_RBUTTONDOWN => {
            let on = ENABLED.load(Ordering::Relaxed) && !SKIP.load(Ordering::Relaxed);
            RDOWN.with(|r| r.set(on));
            DID.with(|d| d.set(false));
            pass()
        }
        WM_RBUTTONUP => {
            RDOWN.with(|r| r.set(false));
            if DID.with(|d| d.replace(false)) {
                KILL_UNTIL.store(now_ms() + 1200, Ordering::Relaxed);
            }
            pass()
        }
        // 只有按住右键时的滚轮才吃掉，当作手势
        WM_MOUSEWHEEL if RDOWN.with(|r| r.get()) => {
            let delta = (m.mouseData >> 16) as u16 as i16;
            DID.with(|d| d.set(true));
            // 桌面在面板弹出、失去鼠标的那一刻就会弹菜单（不等松手）→ 从做手势起就开始拦
            KILL_UNTIL.store(now_ms() + 1500, Ordering::Relaxed);
            crate::flash::send(if delta < 0 { crate::flash::Event::GestureOpen } else { crate::flash::Event::GestureClose });
            LRESULT(1)
        }
        _ => pass(),
    }
}

/// 右键现在是不是按着（物理状态）
pub fn right_down() -> bool {
    unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(0x02) < 0 }
}

/// 在独立线程里装钩子、跑消息循环（低级钩子要求装它的线程一直在收消息）
pub fn start() {
    std::thread::spawn(|| unsafe {
        std::thread::spawn(|| loop {
            let fg = GetForegroundWindow();
            let mut r = windows::Win32::Foundation::RECT::default();
            let _ = GetWindowRect(fg, &mut r);
            let pt = POINT { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
            SKIP.store(crate::sys::do_not_disturb() || (!fg.0.is_null() && elevated_under(pt)), Ordering::Relaxed);
            std::thread::sleep(std::time::Duration::from_millis(400));
        });
        let inst = GetModuleHandleW(None).ok();
        let Ok(_h) = SetWindowsHookExW(WH_MOUSE_LL, Some(hook), inst.map(|i| i.into()), 0) else { return };
        // 只「听」菜单弹出的系统事件（WINEVENT_OUTOFCONTEXT：不往别的进程里注入任何东西）
        let _wh = windows::Win32::UI::Accessibility::SetWinEventHook(EVENT_SYSTEM_MENUPOPUPSTART, EVENT_SYSTEM_MENUPOPUPSTART, None, Some(on_menu), 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}
