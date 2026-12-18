# DeskHub

[![Release](https://img.shields.io/github/v/release/sjsjsjjs46464/deskhub?label=release)](https://github.com/sjsjsjjs46464/deskhub/releases/latest) [![Downloads](https://img.shields.io/github/downloads/sjsjsjjs46464/deskhub/total)](https://github.com/sjsjsjjs46464/deskhub/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE) ![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-lightgrey) [![Stars](https://img.shields.io/github/stars/sjsjsjjs46464/deskhub?style=social)](https://github.com/sjsjsjjs46464/deskhub/stargazers)

[English](README.md) · **简体中文**

**Windows 桌面上的下拉日程面板 + 统一通知角。** 用一句话写下安排，它自己认出日子、钟点、地点和人；各个软件的消息、AI 跑完的提醒，都收在右上角整整齐齐的一叠卡片里。

**[⬇ 下载安装包（Windows）](https://github.com/sjsjsjjs46464/deskhub/releases/latest)** · 免费开源，不用注册

只支持 Windows 10/11。所有东西都在你自己电脑上：不用注册、不联网、不收集任何数据。

## 怎么用

**① 按 N，一句话写下要做的事。日期、时间、地点、人都会自动认出来，每一项都能点开改，日期和时间上滚滚轮能前后挪。**

![一句话新建](docs/zh/1-quick-add.gif)

**② 滚轮在 日 / 周 / 月 / 年 之间缩放，在哪都能一键回到今天。**

![缩放](docs/zh/2-zoom.gif)

**③ 群里的长通知直接粘贴进来。客套话自动去掉，标题有几个候选可以选，不选就用它认的那个。**

![粘贴群通知](docs/zh/3-notice.gif)

**④ 所有软件的消息汇成右上角的一叠卡片。鼠标放上去展开；消息里有时间，点「＋待办」直接进日程。**

![通知角](docs/zh/4-notify.gif)

**⑤ 学生：把课表截图连同提示词发给任意 AI，把它回的结果粘贴进来，逐周核对，一键导入整个学期。**

![导入课程表](docs/zh/5-timetable.gif)

## 功能

**日程面板**
- **随手拉出来**：在桌面上按住鼠标右键、滚轮往下；或者按 `Ctrl + Alt + 空格`。滚轮往上（或再按一次快捷键）收起。
- **一句话识别**：「明天下午三点和张老师在图书馆三楼讨论论文」「周五晚上 7 点跟小王吃火锅 海底捞万达店」「下周一 9 点前交实验报告」（截止）。认识节日（元旦、五一、国庆、春节、中秋……）、人名（张老师、王教授、刘总、小王……）、各种地点写法、线上会议号。英文也行。
- **重复日程**：「每周三下午三点上高数 共 16 周」「每周一、四晚上 7 点健身」。
- **日 / 周 / 月 / 年** 平滑缩放；年视图能看出每天有多忙。
- **把待办拖到时间轴上**就排好了时间；点任何一项都能原地修改。
- **日视图右边上下两半**：上面是当天待办（能打 1–5 星，勾掉的自动沉底），下面是所有日子的截止，各滚各的。截止过了当天就划掉沉底，过期 15 天自动清掉。
- **提醒**：快开始时、当天截止时，右上角弹卡片。

**通知角**
- 只读地读取 **Windows 通知记录**，有新通知就转成卡片，每个软件一叠。
- 只会**闪任务栏**的软件（比如微信）也有卡片：DeskHub 只是被动收听 Windows 发给任务栏的广播，**不注入、不挂钩、不调用这些软件的任何接口**。
- **AI 跑完提醒**：[T3 Code](https://github.com/pingdotgg/t3code) 里的对话、Claude Code 跑完一轮时弹卡片；你正开着那条对话就不打扰。
- 全屏游戏、演示时先攒着，结束后再弹。
- **没看见的不会丢**：你没碰过、到时间自己收回去的卡片，会收进屏幕右边的一条小边（几个应用就叠几层），留 30 秒；鼠标划过去全部重新弹出来。

## 安装

1. 在 [Releases](../../releases) 下载其中一个：
   - `DeskHub-0.1.0-Setup.exe`：安装包。只装给当前用户（不用管理员），开始菜单里能找到，在「设置 → 应用」里卸载。
   - `DeskHub-Windows.zip`：免安装版，解压到任意文件夹。
2. 双击安装包装好打开，或者双击压缩包里的 `DeskHub.exe`。Windows 可能提示「已保护你的电脑」（没签名的小工具都会这样）：点 **更多信息 → 仍要运行**。
3. DeskHub 待在右下角托盘里，右键托盘图标可以设置、退出。

数据存在 `DeskHub.exe` 旁边的 `data` 文件夹里，免安装版删掉整个文件夹就是卸载。需要系统自带的 WebView2（Win10/11 一般都有）。

### 可选：Claude Code 跑完提醒

在 Claude Code 的 `settings.json` 里加 `Stop` 和 `Notification` 两个钩子，把钩子输入发给 DeskHub：

```json
{ "type": "command", "command": "curl -s -m 2 --data-binary @- http://127.0.0.1:47615/claude >/dev/null 2>&1 || true" }
```

## 从源码编译

需要 [Rust](https://rustup.rs)、Node.js 18+，以及 Windows 上的 [Tauri 2 环境](https://v2.tauri.app/start/prerequisites/)。

```bash
npm install
npx tauri build --no-bundle      # → src-tauri/target/release/deskhub.exe
```

### 在浏览器里看界面

`demo/` 里有一个模拟的 Tauri 桥，不装程序也能在浏览器里看日程面板和通知卡片。README 里的动图就是从它录的：

```bash
node scripts/record-demo.mjs zh   # 无头 Edge + DevTools 录屏 → dist/rec/zh
python scripts/make-gif.py zh     # Pillow 合成 → docs/zh/*.gif
```

## 隐私

DeskHub 不发任何网络请求。唯一打开的本地端口是 `127.0.0.1:47615`，只用来接收可选的 Claude Code 钩子。Windows 通知记录和 T3 Code 的数据库都是只读打开。

## 协议

[MIT](LICENSE)。线条图标来自 [Tabler Icons](https://github.com/tabler/tabler-icons)（MIT）。

---

⭐ 觉得好用的话点个 Star，能让更多人看到它。
