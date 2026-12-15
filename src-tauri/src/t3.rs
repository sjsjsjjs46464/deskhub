//! 来源：T3 Code。只读 T3 本地数据库，判断对话"一轮结束"；摘要取自 Claude 本地记录。
use rusqlite::{Connection, OpenFlags};
use std::{collections::HashMap, fs, path::PathBuf};

pub struct Thread {
    pub id: String,
    pub title: String,
    pub project: String,
    pub native_id: Option<String>,
    pub run_id: Option<String>,
    pub status: String,
}

pub struct Ended {
    pub thread: Thread,
    pub failed: bool,
}

fn home() -> PathBuf {
    std::env::var_os("USERPROFILE").map(PathBuf::from).unwrap_or_default()
}
fn userdata() -> PathBuf {
    home().join(".t3").join("userdata")
}

const SQL: &str = "
select t.thread_id, t.title, p.title,
       json_extract(pt.payload_json, '$.nativeThreadRef.nativeId'),
       r.run_id, r.status
from orchestration_v2_projection_threads t
left join projection_projects p on p.project_id = t.project_id
left join orchestration_v2_projection_provider_threads pt on pt.provider_thread_id = t.active_provider_thread_id
left join orchestration_v2_projection_runs r on r.run_id = (
  select run_id from orchestration_v2_projection_runs x where x.thread_id = t.thread_id order by x.ordinal desc limit 1)
where t.archived_at is null and t.deleted_at is null";

pub struct Watcher {
    conn: Option<Connection>,
    last: HashMap<String, (Option<String>, String)>,
    primed: bool,
    opened: std::time::Instant,
}

impl Watcher {
    pub fn new() -> Self {
        Self { conn: None, last: HashMap::new(), primed: false, opened: std::time::Instant::now() }
    }

    fn open(&mut self) -> Option<&Connection> {
        // 老连接有时会「卡」在旧数据上（看不到新完成的对话）：每 30 秒重开一次，很便宜
        if self.conn.is_some() && self.opened.elapsed() > std::time::Duration::from_secs(30) {
            self.conn = None;
        }
        if self.conn.is_none() {
            self.opened = std::time::Instant::now();
            let db = userdata().join("statev2.sqlite");
            if !db.exists() {
                return None;
            }
            self.conn = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX).ok();
        }
        self.conn.as_ref()
    }

    fn list(&mut self) -> Vec<Thread> {
        let Some(conn) = self.open() else { return vec![] };
        let rows = conn.prepare_cached(SQL).and_then(|mut st| {
            st.query_map([], |r| {
                Ok(Thread {
                    id: r.get(0)?,
                    title: r.get::<_, Option<String>>(1)?.unwrap_or_else(|| crate::sys::tr("未命名对话", "Untitled thread").into()),
                    project: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                    native_id: r.get(3)?,
                    run_id: r.get(4)?,
                    status: r.get::<_, Option<String>>(5)?.unwrap_or_else(|| "idle".into()),
                })
            })?
            .collect::<Result<Vec<_>, _>>()
        });
        match rows {
            Ok(v) => v,
            Err(_) => {
                // T3 升级或数据库被锁：丢掉连接，下次重开
                self.conn = None;
                vec![]
            }
        }
    }

    /// 返回自上次以来"一轮结束"的对话
    pub fn poll(&mut self) -> Vec<Ended> {
        let list = self.list();
        let mut out = vec![];
        for th in list {
            let key = (th.run_id.clone(), th.status.clone());
            let prev = self.last.insert(th.id.clone(), key.clone());
            if !self.primed || prev.as_ref() == Some(&key) {
                continue;
            }
            let (prev_run, prev_status) = prev.unwrap_or((None, String::new()));
            let finished = th.status == "completed" || th.status == "failed";
            if finished && (prev_status == "running" || prev_run != th.run_id) {
                let failed = th.status == "failed";
                out.push(Ended { thread: th, failed });
            }
        }
        if !self.last.is_empty() {
            self.primed = true;
        }
        out
    }

    /// 最近一个对话（托盘"测试跳转"用）
    pub fn latest(&mut self) -> Option<Thread> {
        let Some(conn) = self.open() else { return None };
        let sql = format!("{SQL} order by t.updated_at desc limit 1");
        conn.query_row(&sql, [], |r| {
            Ok(Thread {
                id: r.get(0)?,
                title: r.get::<_, Option<String>>(1)?.unwrap_or_default(),
                project: r.get::<_, Option<String>>(2)?.unwrap_or_default(),
                native_id: r.get(3)?,
                run_id: r.get(4)?,
                status: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
            })
        })
        .ok()
    }
}

/// 这个 Claude 会话是不是 T3 里的对话（只读查一次 T3 数据库）
pub fn is_t3_session(native_id: &str) -> bool {
    let db = userdata().join("statev2.sqlite");
    let Ok(c) = Connection::open_with_flags(&db, OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX) else { return false };
    c.query_row(
        "select count(*) from orchestration_v2_projection_provider_threads where json_extract(payload_json, '$.nativeThreadRef.nativeId') = ?1",
        [native_id],
        |r| r.get::<_, i64>(0),
    )
    .map(|n| n > 0)
    .unwrap_or(false)
}

pub fn thread_link(thread_id: &str) -> String {
    let env = fs::read_to_string(userdata().join("environment-id")).unwrap_or_default();
    let env = env.trim();
    if env.is_empty() {
        return "t3code://app".into();
    }
    format!("t3code://threads/{env}/{thread_id}")
}

/// Claude 记录里最后一段助手文字
pub fn last_reply(native_id: &str) -> String {
    if !native_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return String::new();
    }
    let root = home().join(".claude").join("projects");
    let Ok(dirs) = fs::read_dir(&root) else { return String::new() };
    for d in dirs.flatten() {
        let f = d.path().join(format!("{native_id}.jsonl"));
        let Ok(mut file) = fs::File::open(&f) else { continue };
        let txt = {
            use std::io::{Read, Seek, SeekFrom};
            let len = file.metadata().map(|m| m.len()).unwrap_or(0);
            let _ = file.seek(SeekFrom::Start(len.saturating_sub(2 << 20)));
            let mut buf = Vec::new();
            let _ = file.read_to_end(&mut buf);
            String::from_utf8_lossy(&buf).into_owned()
        };
        for line in txt.lines().rev() {
            let Ok(v) = serde_json::from_str::<serde_json::Value>(line) else { continue };
            if v["type"] != "assistant" || v["isSidechain"] == true {
                continue;
            }
            let text: String = match &v["message"]["content"] {
                serde_json::Value::String(s) => s.clone(),
                serde_json::Value::Array(a) => a
                    .iter()
                    .filter(|b| b["type"] == "text")
                    .filter_map(|b| b["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
                _ => String::new(),
            };
            if !text.trim().is_empty() {
                return text.chars().take(400).collect();
            }
        }
        break;
    }
    String::new()
}
