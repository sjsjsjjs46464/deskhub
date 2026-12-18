# DeskHub

[![Release](https://img.shields.io/github/v/release/sjsjsjjs46464/deskhub?label=release)](https://github.com/sjsjsjjs46464/deskhub/releases/latest) [![Downloads](https://img.shields.io/github/downloads/sjsjsjjs46464/deskhub/total)](https://github.com/sjsjsjjs46464/deskhub/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) ![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-lightgrey) [![Stars](https://img.shields.io/github/stars/sjsjsjjs46464/deskhub?style=social)](https://github.com/sjsjsjjs46464/deskhub/stargazers)

**English** · [简体中文](README.zh-CN.md)

**A pull-down calendar and one notification corner for your Windows desktop.** Type a plan in plain words and it lands on your calendar. Messages from every app, plus "your AI agent is done" alerts, stack up in one tidy corner.

**[⬇ Download the installer (Windows)](https://github.com/sjsjsjjs46464/deskhub/releases/latest)** · free, open source, no account

Windows 10/11 only. Everything stays on your computer: no account, no cloud, no telemetry.

## How it works

**① Press N and type what you need to do. Date, time and place are picked out for you, and every chip can be clicked or scrolled to adjust.**

![Quick add](docs/1-quick-add.gif)

**② Scroll to zoom between day, week, month and year. One click brings you back to today.**

![Zoom levels](docs/2-zoom.gif)

**③ Paste a long announcement. Greetings and fluff are stripped, and you can pick a different title if you like.**

![Paste a notice](docs/3-notice.gif)

**④ Messages from every app stack up in one corner. Hover to fan them out, and "＋ To-do" turns a message with a time into a calendar entry.**

![Notification corner](docs/4-notify.gif)

**⑤ Students: send a photo of your timetable to any AI chat, paste its answer, check it week by week and import the whole term.**

![Timetable import](docs/5-timetable.gif)

## Features

**Calendar panel**
- **Open it anywhere**: hold the right mouse button and scroll down on the desktop, or press `Ctrl + Alt + Space`. Scroll up (or press the shortcut again) to put it away.
- **Plain-language input**: "Dinner at Joe's Pizza tomorrow 7pm", "Team sync Mon 10-11am in A301", "Send me feedback by 10am tomorrow" (a deadline). Chinese works too, including people ("和张老师…"), holidays and Chinese-style dates.
- **Repeating events**: "Gym every Mon and Thu 7pm", "每周三下午三点上高数 共 16 周".
- **Day / week / month / year** with smooth zoom. The year view shows how busy each day is.
- **Drag a to-do onto the timeline** to give it a time. Click anything to edit it in place.
- **The day view's right side splits in two**: today's to-dos on top (rate them 1–5 stars; checked ones sink to the bottom), every deadline across all days below. Each half scrolls on its own. Deadlines missed past midnight get struck through and sink; after 15 days they're cleared.
- **Reminders**: a card pops up before an event starts and on the day something is due.

**Notification corner**
- Reads the **Windows notification history** (read-only) and turns new notifications into cards. Each app gets its own stack.
- Apps that only **flash their taskbar button** (such as WeChat) still get a card. DeskHub only listens to the taskbar broadcast. It never injects into, hooks or talks to those apps.
- **AI agent alerts**: a card when a [T3 Code](https://github.com/pingdotgg/t3code) chat or a Claude Code session finishes. No card if you are already looking at that chat.
- Waits while you are in a full-screen game or presentation, then shows what you missed.
- **Never lose a card you didn't see**: cards that time out untouched tuck into a thin edge on the right of the screen (one layer per app) for 30 seconds. Point at it and they all slide back out.

## Install

1. Download from [Releases](../../releases), either:
   - `DeskHub-0.1.0-Setup.exe`: installer. Per-user (no admin), adds a Start menu entry, uninstall from *Settings → Apps*.
   - `DeskHub-Windows.zip`: portable. Unzip it anywhere.
2. Run the installer, or `DeskHub.exe` from the zip. Windows SmartScreen may warn about an unsigned app: click **More info → Run anyway**.
3. DeskHub lives in the system tray. Right-click the tray icon for settings and to quit.

Your data is saved in a `data` folder next to `DeskHub.exe`. For the portable version, deleting the folder uninstalls it. WebView2 is required (already included in Windows 10/11).

### Optional: Claude Code alerts

Add a `Stop` and a `Notification` hook to your Claude Code `settings.json` that posts the hook input to DeskHub:

```json
{ "type": "command", "command": "curl -s -m 2 --data-binary @- http://127.0.0.1:47615/claude >/dev/null 2>&1 || true" }
```

## Build from source

Requires [Rust](https://rustup.rs), Node.js 18+ and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for Windows.

```bash
npm install
npx tauri build --no-bundle      # → src-tauri/target/release/deskhub.exe
```

### Try the UI in a browser

`demo/` contains a small fake of the Tauri bridge, so you can look at the panel and the notification cards without installing anything. The README animations are recorded from it:

```bash
node scripts/record-demo.mjs en   # headless Edge + DevTools screencast → dist/rec/en
python scripts/make-gif.py en     # Pillow → docs/*.gif
```

## Privacy

DeskHub makes no network requests. The only local port it opens is `127.0.0.1:47615`, which receives the optional Claude Code hooks. Notification history and T3 Code's database are opened read-only.

## License

[MIT](LICENSE). Line icons from [Tabler Icons](https://github.com/tabler/tabler-icons) (MIT).

---

⭐ If it saves you time, a star helps other people find it.
