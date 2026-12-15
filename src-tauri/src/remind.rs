//! 日程提醒：只读 data\schedule.json，按本机时间判断该不该提醒
//! - 时刻（只有一个时间点的事）：提前 5 分钟一次，到点一次
//! - 截止：开机（或过了零点的第一次检查）把今天的截止弹出来，橘色外框、常驻到你点掉或勾完成；截止前 1 小时再弹一次
use serde_json::Value;
use std::collections::HashSet;
use std::path::PathBuf;
use windows::Win32::System::SystemInformation::GetLocalTime;

pub struct Remind {
    pub id: String,
    pub title: String,
    pub text: String,
    pub due: bool,
}

pub enum Ev {
    Show(Remind),
    Clear(String), // 截止勾掉 / 删掉 / 改到别的日子：卡片收起
}

pub struct Watcher {
    path: PathBuf,
    day: String,
    last_h: f64,
    fired: HashSet<String>,
    live_due: HashSet<String>,
    seen: HashSet<String>, // 见过的「时刻」（id@时间）：刚加进来时已经过点一点点的也补弹
}

fn local_now() -> (String, f64) {
    let t = unsafe { GetLocalTime() };
    (
        format!("{:04}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay),
        t.wHour as f64 + t.wMinute as f64 / 60.0 + t.wSecond as f64 / 3600.0,
    )
}

fn t(zh: String, en: String) -> String {
    if crate::sys::is_zh() { zh } else { en }
}

fn hm(h: f64) -> String {
    let m = (h * 60.0).round() as i64;
    if m >= 24 * 60 - 1 {
        return "23:59".into();
    }
    format!("{:02}:{:02}", m / 60, m % 60)
}

fn left(h: f64) -> String {
    let m = (h * 60.0).round() as i64;
    if m < 60 {
        t(format!("{m} 分钟"), format!("{m} min")).to_string()
    } else if m % 60 == 0 {
        t(format!("{} 小时", m / 60), format!("{} h", m / 60)).to_string()
    } else {
        t(format!("{} 小时 {} 分", m / 60, m % 60), format!("{} h {} min", m / 60, m % 60)).to_string()
    }
}

impl Watcher {
    pub fn new(path: PathBuf) -> Self {
        Watcher { path, day: String::new(), last_h: -1.0, fired: HashSet::new(), live_due: HashSet::new(), seen: HashSet::new() }
    }

    pub fn poll(&mut self) -> Vec<Ev> {
        let (day, h) = local_now();
        self.poll_at(day, h)
    }

    fn poll_at(&mut self, day: String, h: f64) -> Vec<Ev> {
        // 刚启动，或者过了零点：算「开机」，把今天的截止拿出来
        let fresh = day != self.day || self.last_h < 0.0 || self.last_h > h;
        if day != self.day {
            self.day = day.clone();
            self.fired.clear();
        }
        let prev = self.last_h;
        self.last_h = h;
        // 只在刚跨过那个时间点时提醒；睡眠醒来已经过了 10 分钟以上的就不补了
        let crossed = |t: f64| !fresh && prev < t && t <= h && h - t < 10.0 / 60.0;

        let mut out = Vec::new();
        let Ok(txt) = std::fs::read_to_string(&self.path) else { return out };
        let Ok(v) = serde_json::from_str::<Value>(&txt) else { return out };
        let Some(items) = v.get("items").and_then(|x| x.as_array()) else { return out };
        let mut still = HashSet::new();
        for it in items {
            if it.get("date").and_then(|x| x.as_str()) != Some(day.as_str()) || it.get("done").and_then(|x| x.as_bool()) == Some(true) {
                continue;
            }
            let Some(id) = it.get("id").and_then(|x| x.as_i64()).map(|x| x.to_string()) else { continue };
            let title = it.get("title").and_then(|x| x.as_str()).unwrap_or("").to_string();
            let place = it.get("place").and_then(|x| x.as_str()).unwrap_or("");
            let (s, e, due) = (it.get("s").and_then(|x| x.as_f64()), it.get("e").and_then(|x| x.as_f64()), it.get("dueH").and_then(|x| x.as_f64()));
            let at = |x: &str| if place.is_empty() { x.to_string() } else { format!("{x} · {place}") };
            // —— 时刻 ——
            if let (Some(s), Some(e)) = (s, e) {
                if (e - s).abs() < 1e-6 {
                    // 刚加进来（或刚改了时间）就已经过点 3 分钟以内：比如「1 分钟后提醒我」打字慢了点 → 也要提醒
                    let new_here = self.seen.insert(format!("{id}@{s}")) && !fresh;
                    let late_new = new_here && s <= h && h - s < 3.0 / 60.0;
                    if crossed(s - 5.0 / 60.0) && self.fired.insert(format!("{id}:pre")) {
                        let text = at(&t(format!("{} · 还有 5 分钟", hm(s)), format!("{} · in 5 min", hm(s))));
                        out.push(Ev::Show(Remind { id: id.clone(), title: title.clone(), text, due: false }));
                    }
                    if (crossed(s) || late_new) && self.fired.insert(format!("{id}:at")) {
                        let text = at(&t(format!("{} · 到点了", hm(s)), format!("{} · now", hm(s))));
                        out.push(Ev::Show(Remind { id: id.clone(), title: title.clone(), text, due: false }));
                    }
                }
            }
            // —— 截止 ——
            if s.is_none() {
                if let Some(d) = due {
                    let k_day = format!("{id}:day");
                    if fresh && self.fired.insert(k_day.clone()) {
                        let text = if d > h {
                            t(format!("今天 {} 截止 · 还剩 {}", hm(d), left(d - h)), format!("Due today {} · {} left", hm(d), left(d - h))).to_string()
                        } else {
                            t(format!("今天 {} 截止 · 已经过了", hm(d)), format!("Was due today {}", hm(d))).to_string()
                        };
                        out.push(Ev::Show(Remind { id: id.clone(), title: title.clone(), text, due: true }));
                        self.live_due.insert(id.clone());
                    } else if !fresh && !self.fired.contains(&k_day) {
                        self.fired.insert(k_day); // 白天才加进来的截止：不马上弹，到截止前 1 小时再说
                    }
                    if crossed(d - 1.0) && self.fired.insert(format!("{id}:1h")) {
                        let text = t(format!("还有 1 小时截止 · {}", hm(d)), format!("Due in 1 hour · {}", hm(d))).to_string();
                        out.push(Ev::Show(Remind { id: id.clone(), title: title.clone(), text, due: true }));
                        self.live_due.insert(id.clone());
                    }
                    still.insert(id);
                }
            }
        }
        let gone: Vec<String> = self.live_due.difference(&still).cloned().collect();
        for id in gone {
            self.live_due.remove(&id);
            out.push(Ev::Clear(id));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn shown(v: &[Ev]) -> Vec<String> {
        v.iter().map(|e| match e { Ev::Show(r) => format!("{}|{}|{}", r.title, r.text, r.due), Ev::Clear(id) => format!("clear {id}") }).collect()
    }
    #[test]
    fn flow() {
        let dir = std::env::temp_dir().join("deskhub-remind-test");
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("schedule.json");
        let w = |done: bool| std::fs::write(&p, format!(r#"{{"v":1,"items":[
            {{"date":"2026-12-15","id":1,"type":"todo","title":"拿外卖","s":12.0,"e":12.0}},
            {{"date":"2026-12-15","id":2,"type":"todo","title":"交报告","dueH":18.0,"done":{done}}},
            {{"date":"2026-12-16","id":3,"type":"todo","title":"明天的","dueH":18.0}},
            {{"date":"2026-12-15","id":4,"type":"event","title":"组会","s":12.0,"e":13.0}}]}}"#)).unwrap();
        w(false);
        let mut r = Watcher::new(p.clone());
        let d = || "2026-12-15".to_string();
        println!("开机 11:50 {:?}", shown(&r.poll_at(d(), 11.83)));
        println!("11:54 {:?}", shown(&r.poll_at(d(), 11.90)));
        println!("11:56 {:?}", shown(&r.poll_at(d(), 11.94)));
        println!("11:56 again {:?}", shown(&r.poll_at(d(), 11.945)));
        println!("12:00 {:?}", shown(&r.poll_at(d(), 12.001)));
        println!("16:59 {:?}", shown(&r.poll_at(d(), 16.99)));
        println!("17:00 {:?}", shown(&r.poll_at(d(), 17.001)));
        w(true);
        println!("勾完成 {:?}", shown(&r.poll_at(d(), 17.01)));
        println!("第二天 {:?}", shown(&r.poll_at("2026-12-16".into(), 8.0)));
    }
}
