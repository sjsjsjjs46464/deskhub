//! Windows 通知中心 → 通知卡片
//!
//! 只读打开 Windows 自己的通知记录（%LOCALAPPDATA%\Microsoft\Windows\Notifications\wpndatabase.db），
//! 发现新的一条就转成卡片。不碰发通知的软件本身。
use rusqlite::{Connection, OpenFlags};
use std::path::PathBuf;

pub struct Item {
    pub app_id: String,

    pub name: String,
    pub title: String,
    pub text: String,
}

pub struct Watcher {
    conn: Option<Connection>,
    last: i64,
    opened: std::time::Instant,
}

fn db_path() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(r"Microsoft\Windows\Notifications\wpndatabase.db"))
}

impl Watcher {
    pub fn new() -> Self {
        let mut w = Watcher { conn: None, last: i64::MAX, opened: std::time::Instant::now() };
        w.open();
        w
    }

    fn open(&mut self) {
        let Some(p) = db_path() else { return };
        if let Ok(c) = Connection::open_with_flags(&p, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX) {
            let _ = c.busy_timeout(std::time::Duration::from_millis(200));
            // 启动时只记位置，不把旧通知翻出来
            if self.last == i64::MAX {
                self.last = c.query_row(r#"SELECT IFNULL(MAX("Order"),0) FROM Notification"#, [], |r| r.get(0)).unwrap_or(0);
            }
            self.conn = Some(c);
            self.opened = std::time::Instant::now();
        }
    }

    pub fn poll(&mut self) -> Vec<Item> {
        // Windows 会不定期整理 / 重建这个数据库，老连接可能从此看不到新通知（也不报错）：每 30 秒重连一次，记住的位置不变
        if self.opened.elapsed() > std::time::Duration::from_secs(30) {
            self.conn = None;
        }
        if self.conn.is_none() {
            self.open();
        }
        let Some(c) = &self.conn else { return vec![] };
        let rows: Result<Vec<(i64, String, String, Vec<u8>)>, _> = (|| {
            let mut st = c.prepare_cached(
                r#"SELECT n."Order", h.PrimaryId, IFNULL(h.HandlerType,''), n.Payload FROM Notification n
                   JOIN NotificationHandler h ON h.RecordId = n.HandlerId
                   WHERE n."Order" > ?1 AND n.Type = 'toast' ORDER BY n."Order""#,
            )?;
            let r = st.query_map([self.last], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, Option<Vec<u8>>>(3)?.unwrap_or_default())))?;
            r.collect()
        })();
        let Ok(rows) = rows else {
            self.conn = None; // 下次重开
            return vec![];
        };
        let mut out = vec![];
        for (order, app_id, kind, payload) in rows {
            self.last = self.last.max(order);
            // 系统自己的提示（WiFi、更新、Defender 等）不收
            if kind == "app:system" || app_id.starts_with("Windows.") || app_id.starts_with("NotifyIconGeneratedAumid") {
                continue;
            }
            let xml = String::from_utf8_lossy(&payload);
            let (texts, attribution) = texts(&xml);
            let name = app_name(&app_id);
            let mut it = texts.into_iter().filter(|t| !t.is_empty());
            let mut title = it.next().unwrap_or_default();
            // 很多软件第一行就是自己的名字，这时往后挪一行
            if title.eq_ignore_ascii_case(&name) {
                title = it.next().unwrap_or(title);
            }
            let mut text: Vec<String> = it.collect();
            if let Some(a) = attribution {
                text.push(format!("· {a}")); // Edge 网页通知：来自哪个网站
            }
            if title.is_empty() && text.is_empty() {
                continue;
            }
            out.push(Item { app_id: app_id.clone(), name, title, text: text.join("\n") });
        }
        out
    }
}

/// 取出 <text> 里的文字；placement="attribution" 的单独返回
fn texts(xml: &str) -> (Vec<String>, Option<String>) {
    let mut out = vec![];
    let mut attr = None;
    let mut rest = xml;
    while let Some(i) = rest.find("<text") {
        rest = &rest[i + 5..];
        let Some(gt) = rest.find('>') else { break };
        let head = &rest[..gt];
        if head.ends_with('/') {
            rest = &rest[gt + 1..];
            continue;
        }
        let body = &rest[gt + 1..];
        let Some(end) = body.find("</text>") else { break };
        let t = unescape(body[..end].trim());
        if head.contains("attribution") {
            attr = Some(t);
        } else {
            out.push(t);
        }
        rest = &body[end..];
    }
    (out, attr)
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&#39;", "'").replace("&amp;", "&")
}

/// 通知中心里的应用 ID → 好认的名字
pub fn app_name(id: &str) -> String {
    let lower = id.to_lowercase();
    let known = [
        ("microsoftedge", "Edge"),
        ("chrome", "Chrome"),
        ("outlook", "Outlook"),
        ("teams", "Teams"),
        ("weixin", crate::sys::tr("微信", "WeChat")),
        ("wechat", crate::sys::tr("微信", "WeChat")),
        ("wxwork", crate::sys::tr("企业微信", "WeCom")),
        ("dingtalk", crate::sys::tr("钉钉", "DingTalk")),
        ("feishu", crate::sys::tr("飞书", "Lark")),
        ("lark", crate::sys::tr("飞书", "Lark")),
        ("claude_", "Claude"),
        ("claude", "Claude"),
        ("codex", "Codex"),
        ("chatgpt", "ChatGPT"),
        ("openai", "ChatGPT"),
        ("gemini", "Gemini"),
    ];
    if lower == "qq" || lower.starts_with("qq") {
        return "QQ".into();
    }
    for (k, v) in known {
        if lower.contains(k) {
            return v.into();
        }
    }
    // 用程序路径当 ID 的："{GUID}\WindowsPowerShell\v1.0\powershell.exe" → powershell
    if id.contains('\\') || id.contains('/') {
        let file = id.rsplit(['\\', '/']).next().unwrap_or(id);
        let stem = file.strip_suffix(".exe").or_else(|| file.strip_suffix(".EXE")).unwrap_or(file);
        return if stem.eq_ignore_ascii_case("powershell") { "PowerShell".into() } else { stem.to_string() };
    }
    // 商店应用 "Publisher.AppName_hash!App" → AppName；桌面应用 "electron.app.Antigravity" → Antigravity
    let base = id.split('!').next().unwrap_or(id);
    let base = base.split('_').next().unwrap_or(base);
    base.rsplit('.').next().filter(|s| !s.is_empty()).unwrap_or(base).to_string()
}
