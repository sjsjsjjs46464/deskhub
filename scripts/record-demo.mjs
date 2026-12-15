// 录 README 用的演示动图：无头 Edge 打开 ui/panel.html、ui/toast.html（注入 demo/ 里的模拟 Tauri + 假鼠标字幕），
// 用真实的鼠标、键盘、滚轮事件走一遍流程，同时用 DevTools 录屏接口（Page.startScreencast）抓帧。每段存一个文件夹，再由 make-gif.py 合成 GIF。
// 零依赖（Node 22+）。用法：node scripts/record-demo.mjs [en|zh，默认 en] [只录某几段，如 1,3] [浏览器路径]
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LANG = process.argv[2] === 'zh' ? 'zh' : 'en';
const ONLY = process.argv[3] ? process.argv[3].split(',') : null;
const outDir = join(root, 'dist', 'rec', LANG);
const browser = process.argv[4] || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const W = 1280, H = 720, PORT = 9336;
const profile = mkdtempSync(join(process.env.DH_TMP || tmpdir(), 'dh-rec-'));
const proc = spawn(browser, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--disable-infobars', `--lang=${LANG === 'zh' ? 'zh-CN' : 'en-US'}`,
  '--allow-file-access-from-files', '--disable-features=Translate,TranslateUI,msEdgeTranslate,EdgeTranslate', `--window-size=${W + 30},${H + 95 + 34}`, 'about:blank'], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws, seq = 0, frames = null;
const waiting = new Map();
function cdp(method, params = {}) {
  const id = ++seq;
  ws.send(JSON.stringify({ id, method, params }));
  return new Promise((res, rej) => waiting.set(id, { res, rej, method }));
}
async function evalJS(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('页面异常: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
}

// ---------------------------------------------------------------- 鼠标 / 键盘
let mx = W * 0.82, my = H * 0.93;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
// 按真实时间走：录屏时每次通信会变慢，按步数走的话动作会被拖长
async function moveTo(x, y, ms = 520) {
  const x0 = mx, y0 = my, t0 = Date.now();
  for (;;) {
    const k = ease(Math.min(1, (Date.now() - t0) / ms)); mx = x0 + (x - x0) * k; my = y0 + (y - y0) * k;
    await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my, buttons: 0, button: 'none' });
    if (k >= 1) break;
    await sleep(12);
  }
}
const press = (type) => cdp('Input.dispatchMouseEvent', { type, x: mx, y: my, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
async function click(x, y, ms) { await moveTo(x, y, ms); await sleep(120); await press('mousePressed'); await sleep(70); await press('mouseReleased'); }
async function wheel(dy, n = 1, gap = 380) {
  for (let i = 0; i < n; i++) { await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x: mx, y: my, deltaX: 0, deltaY: dy }); await sleep(gap); }
}
async function type(text, gap = 70, jit = 35) { for (const ch of text) { await cdp('Input.insertText', { text: ch }); await sleep(gap + Math.random() * jit); } }
async function key(k, code = k, keyCode = 0, text) {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: keyCode, text });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: keyCode });
}
const caption = (t) => evalJS(`window.__caption(${JSON.stringify(t)})`);
/** 元素中心点（可以带文字过滤） */
async function pt(sel, textRe) {
  for (let i = 0; i < 30; i++) {
    const p = await evalJS(`(() => { const re = ${textRe ? `new RegExp(${JSON.stringify(textRe)})` : 'null'};
      const el = [...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => (!re || re.test(e.textContent)) && e.getBoundingClientRect().width > 0);
      if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
    if (p) return p;
    await sleep(100);
  }
  throw new Error('没找到 ' + sel + ' ' + (textRe || ''));
}

// ---------------------------------------------------------------- 台词
const S = LANG === 'zh' ? {
  c1: '按 N，用一句话写下要做的事', s1: '明天下午三点和张老师在图书馆三楼讨论论文',
  c1b: '日期、时间、地点、人都认出来了 · 每一项都能点开改', c1c: '在日期上滚滚轮，前后挪一天', c1d: '回车加入，自动带你到那一天',
  c2: '滚轮缩放：日 → 周 → 月 → 年', c2b: '在哪都能一键回到今天',
  c3: '群里的长通知直接粘贴进来', notice: '【通知】各位同学好！\n本周四（12月24日）下午2:30-4:30 在图书馆报告厅举行毕业设计中期答辩\n请提前15分钟到场签到，带好打印的中期报告\n收到请回复，谢谢！',
  c3b: '没用的客套话自动去掉，标题有几个候选可选', c3c: '回车，加进日程',
  c4: '所有软件的消息汇成右上角的一叠卡片', c4b: 'AI 跑完了也会提醒你', c4c: '鼠标放上去展开整叠', c4d: '消息里有时间？点「＋待办」直接进日程',
  chats: [['Alice', '周五下午三点在 A301 过一下方案'], ['Mark', '文件我已经发到群里了'], ['Lena', '明天上午 10 点前给我反馈']],
  c5: '学生：课表截图发给任意 AI，把结果粘贴进来', c5b: '学期和作息只填一次', c5c: '逐周预览，确认后一键导入',
  timetable: '高等数学 | 周一 | 1-2节 | 1-16周 | A301 | 张明\n大学英语 | 周二 | 3-4节 | 1-16周 | B205 | 李华\n数据结构 | 周三 | 1-2节 | 1-16周 | C102 | 王强\n线性代数 | 周四 | 5-6节 | 1-8周 | A301 | 赵敏\n体育 | 周五 | 3-4节 | 1-16周 | 操场 | 刘洋\n物理实验 | 周二 | 7-8节 | 2-16周双周 | 实验楼301 | 陈静',
  term: { start: '', weeks: '17', am: '08:00', amN: '4', pm: '14:00', pmN: '4', ev: '19:00', evN: '3', len: '45', brk: '10', big: '20', bigAt: '2, 6' },
} : {
  c1: 'Press N and type what you need to do', s1: 'Thesis chat with Prof. Lee tomorrow 3pm in Library Room 2',
  c1b: 'Date, time and place are picked out — click any chip to edit', c1c: 'Scroll on the date chip to shift it a day', c1d: 'Enter adds it and takes you to that day',
  c2: 'Scroll to zoom: day → week → month → year', c2b: 'One click brings you back to today',
  c3: 'Paste a long notice straight in', notice: 'Hi all! Reminder: mid-term thesis defense\nThursday Dec 24, 2:30-4:30pm\nPlace: Library Lecture Hall\nPlease arrive 15 minutes early with a printed report. Thanks!',
  c3b: 'Fluff is stripped; pick a title or keep the suggestion', c3c: 'Enter to add it',
  c4: 'Messages from every app stack up in one corner', c4b: 'Get told when your AI agent finishes', c4c: 'Hover to fan out the stack', c4d: 'A time in the message? “＋ To-do” puts it on your calendar',
  chats: [['Alice', 'Review the plan in A301 Fri 3pm'], ['Mark', 'Sent the files to the group'], ['Lena', 'Send me feedback by 10am tomorrow']],
  c5: 'Students: send a timetable photo to any AI, paste its answer', c5b: 'Fill in term dates and periods once', c5c: 'Preview week by week, then import',
  timetable: 'Calculus | Mon | periods 1-2 | weeks 1-16 | A301 | Zhang\nAcademic Writing | Tue | periods 3-4 | weeks 1-16 | B205 | Li\nData Structures | Wed | periods 1-2 | weeks 1-16 | C102 | Wang\nLinear Algebra | Thu | periods 5-6 | weeks 1-8 | A301 | Zhao\nPE | Fri | periods 3-4 | weeks 1-16 | Field | Liu\nPhysics Lab | Tue | periods 7-8 | weeks 2-16 even | Lab 301 | Chen',
  term: { start: '', weeks: '17', am: '08:00', amN: '4', pm: '14:00', pmN: '4', ev: '19:00', evN: '3', len: '45', brk: '10', big: '20', bigAt: '2, 6' },
};
// 学期从这周一往前 3 周开始，演示时正好在第 4 周
{ const d = new Date(); d.setDate(d.getDate() - ((d.getDay() + 6) % 7) - 21); S.term.start = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }

// ---------------------------------------------------------------- 录制
let casting = false;
async function startRec(name) {
  if (!casting) { await cdp('Page.startScreencast', { format: 'jpeg', quality: 92, everyNthFrame: 1, maxWidth: W, maxHeight: H + 200 }); casting = true; await sleep(300); }
  frames = { name, list: [] };
}
async function stopRec() {
  await sleep(200);
  const end = Date.now() / 1000, dir = join(outDir, frames.name);
  rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  const meta = frames.list.map((f, i) => { writeFileSync(join(dir, `${String(i).padStart(4, '0')}.jpg`), Buffer.from(f.data, 'base64')); return { file: `${String(i).padStart(4, '0')}.jpg`, t: f.t }; });
  writeFileSync(join(dir, 'frames.json'), JSON.stringify({ end, frames: meta }));
  console.log(`录好 ${frames.name}：${meta.length} 帧，${(end - meta[0].t).toFixed(1)} 秒`);
  frames = null;
}
const inject = [];
// 无头 Edge 不认 --lang：直接改掉 navigator.language，界面才会跟着变
const LANG_JS = LANG === 'zh' ? `Object.defineProperty(Navigator.prototype, 'language', { get: () => 'zh-CN' }); Object.defineProperty(Navigator.prototype, 'languages', { get: () => ['zh-CN', 'zh'] });`
  : `Object.defineProperty(Navigator.prototype, 'language', { get: () => 'en-US' }); Object.defineProperty(Navigator.prototype, 'languages', { get: () => ['en-US', 'en'] });`;
async function openPage(page, stub, pre = '') {
  for (const id of inject.splice(0)) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: id });
  for (const src of [LANG_JS, pre, readFileSync(join(root, 'demo', stub), 'utf8'), readFileSync(join(root, 'demo', 'overlay.js'), 'utf8')].filter(Boolean))
    inject.push((await cdp('Page.addScriptToEvaluateOnNewDocument', { source: src })).identifier);
  await cdp('Page.navigate', { url: pathToFileURL(join(root, 'ui', page)).href });
  await sleep(1500);
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mx, y: my });
}
const panel = (pre) => openPage('panel.html', 'stub-panel.js', pre);
const CLEAR = 'localStorage.clear();';

async function sceneAdd() {
  await panel(CLEAR);
  await startRec('1-quick-add');
  await sleep(500);
  await caption(S.c1); await sleep(900);
  await key('n', 'KeyN', 78, 'n'); await sleep(500);
  await type(S.s1, 75); await sleep(700);
  await caption(S.c1b); await sleep(1800);
  await caption(S.c1c);
  const d = await pt('#qa [data-ed="date"]');
  await moveTo(d.x, d.y, 600); await sleep(300);
  await wheel(100, 2, 650); await sleep(400); await wheel(-100, 2, 650); await sleep(700);
  await caption(S.c1d); await sleep(700);
  await key('Enter', 'Enter', 13, '\r'); await sleep(3200);
  await caption(''); await sleep(500);
  await stopRec();
}

async function sceneZoom() {
  await panel(CLEAR);
  await startRec('2-zoom');
  await sleep(500);
  await caption(S.c2);
  // 日视图里：左边时间轴、右边待办列表上滚是上下翻；在列表下面的空白处滚才是缩放
  const z = await evalJS(`(() => { const b = stage.getBoundingClientRect(); return { x: b.left + (G.LX0 + G.LX1) / 2, y: b.top + Math.min(b.height - 30, G.LTOP + G.LH + 50) }; })()`);
  await moveTo(z.x, z.y, 700); await sleep(300);
  for (let i = 0; i < 3; i++) { await wheel(100, 1, 0); await sleep(1100); }
  await sleep(500);
  await wheel(100, 1, 0); await sleep(1300);   // 年视图再往下：翻到明年
  await caption(S.c2b);
  const b = await pt('#tdy');
  await click(b.x, b.y, 800); await sleep(3000);
  await caption(''); await sleep(500);
  await stopRec();
}

async function sceneNotice() {
  await panel(CLEAR);
  await startRec('3-notice');
  await sleep(500);
  await caption(S.c3); await sleep(600);
  await key('n', 'KeyN', 78, 'n'); await sleep(600);
  await evalJS(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', ${JSON.stringify(S.notice)}); document.getElementById('qin').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
  await sleep(1300);
  await caption(S.c3b); await sleep(900);
  const tc = await evalJS(`document.querySelectorAll('#qa .row4 .tc').length`);
  if (tc > 1) { const p = await pt('#qa .row4 .tc:nth-of-type(2)'); await click(p.x, p.y, 700); await sleep(900); const p0 = await pt('#qa .row4 .tc:nth-of-type(1)'); await click(p0.x, p0.y, 500); await sleep(900); }
  await caption(S.c3c); await sleep(600);
  await key('Enter', 'Enter', 13, '\r'); await sleep(3400);
  await caption(''); await sleep(500);
  await stopRec();
}

async function sceneToast() {
  await openPage('toast.html', 'stub-toast.js');
  await startRec('4-notify');
  await sleep(400);
  await caption(S.c4); await sleep(500);
  for (const [w, t] of S.chats) { await evalJS(`DEMO.chat(${JSON.stringify(w)}, ${JSON.stringify(t)})`); await sleep(650); }
  await evalJS('DEMO.wechat()'); await sleep(500); await evalJS('DEMO.wechat()'); await sleep(900);
  await caption(S.c4b); await evalJS('DEMO.t3()'); await sleep(2000);
  await caption(S.c4c);
  const c = await pt('.deck, .card');
  await moveTo(c.x, c.y + 120, 700); await sleep(300);
  const tg = await evalJS(`(() => { const d = [...document.querySelectorAll('.card')].find((e) => /${S.chats[2][0]}/.test(e.textContent)); if (!d) return null; const b = d.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; })()`);
  if (tg) await moveTo(tg.x, tg.y, 700);
  await sleep(1600);
  await caption(S.c4d);
  const td = await evalJS(`(() => { const d = [...document.querySelectorAll('.card')].find((e) => /${S.chats[2][0]}/.test(e.textContent)); const b = d && d.querySelector('.todo'); if (!b) return null; const r = b.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
  if (td) { await moveTo(td.x - 30, td.y, 400); await moveTo(td.x, td.y, 300); await sleep(200); await press('mousePressed'); await sleep(70); await press('mouseReleased'); }
  await sleep(2600);
  await moveTo(W * .45, H * .6, 700);
  await caption(''); await sleep(1500);
  await stopRec();
}

async function sceneTimetable() {
  await panel(CLEAR);
  await startRec('5-timetable');
  await sleep(400);
  await caption(S.c5);
  const m = await pt('#clr'); await click(m.x, m.y, 700); await sleep(600);
  const o = await pt('#clrm [data-imp]'); await click(o.x, o.y, 500); await sleep(800);
  const ta = await pt('#impTxt'); await click(ta.x, ta.y, 500); await sleep(200);
  await cdp('Input.insertText', { text: S.timetable }); await sleep(1200);
  let nx = await pt('#imp section.act [data-next]'); await click(nx.x, nx.y, 600); await sleep(900);
  await caption(S.c5b);
  for (const [k, v] of Object.entries(S.term)) {
    const p = await pt(`#imp input[name="${k}"]`); await click(p.x, p.y, 130);
    await evalJS(`(() => { const i = document.querySelector('#imp input[name="${k}"]'); i.select(); })()`);
    await type(v, 14, 8);
  }
  const ex = await pt('#imp input[name="exam"]'); await click(ex.x, ex.y, 300); await sleep(900);
  nx = await pt('#imp section.act [data-next]'); await click(nx.x, nx.y, 600); await sleep(1000);
  await caption(S.c5c);
  const r = await pt('#imp section.act [data-w="1"]'); await click(r.x, r.y, 600); await sleep(700); await click(r.x, r.y, 200); await sleep(700);
  const l = await pt('#imp section.act [data-w="-1"]'); await click(l.x, l.y, 500); await sleep(600); await click(l.x, l.y, 200); await sleep(900);
  const go = await pt('#imp section.act [data-go]'); await click(go.x, go.y, 700); await sleep(500);
  await caption(''); await sleep(2600);
  await stopRec();
}

try {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch (_) { /* 等浏览器启动 */ }
  }
  if (!target) throw new Error('浏览器启动失败');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.method === 'Page.screencastFrame') {
      if (frames) frames.list.push({ data: d.params.data, t: d.params.metadata.timestamp });
      cdp('Page.screencastFrameAck', { sessionId: d.params.sessionId });
      return;
    }
    if (d.method === 'Runtime.exceptionThrown') console.log('页面报错：', d.params.exceptionDetails.exception?.description?.slice(0, 300));
    if (d.id && waiting.has(d.id)) { const w = waiting.get(d.id); waiting.delete(d.id); d.error ? w.rej(new Error(w.method + ': ' + d.error.message)) : w.res(d.result); }
  };
  await cdp('Page.enable'); await cdp('Runtime.enable');
  await cdp('Emulation.setLocaleOverride', { locale: LANG === 'zh' ? 'zh-CN' : 'en-US' }).catch(() => {});
  // 热身：Edge 启动几秒后会弹一条提示栏，网页区域随之变矮。等它出来再开始录，整段画面尺寸才一致
  await panel(CLEAR);
  const h0 = await evalJS('innerHeight'), t0 = Date.now();
  while (Date.now() - t0 < 15000 && (await evalJS('innerHeight')) === h0) await sleep(250);
  console.log('网页区域', await evalJS('[innerWidth, innerHeight].join("×")'));
  if (ONLY && ONLY.includes('p')) { console.log(await evalJS(`JSON.stringify({ G: { DX1: G.DX1, LX0: G.LX0, LX1: G.LX1, LTOP: G.LTOP, LH: G.LH }, st: (() => { const b = stage.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; })() })`)); }
  const scenes = { 1: sceneAdd, 2: sceneZoom, 3: sceneNotice, 4: sceneToast, 5: sceneTimetable };
  for (const [k, f] of Object.entries(scenes)) if (!ONLY || ONLY.includes(k)) await f();
  await cdp('Page.stopScreencast');
} catch (e) {
  console.error('录制出错：', e);
  try { console.error('页面状态：', await evalJS(`JSON.stringify({ url: location.href, tauri: !!window.__TAURI__, op: getComputedStyle(document.documentElement).opacity, bg: document.documentElement.style.background.slice(0, 40), body: document.body && document.body.children.length, panel: !!document.getElementById('panel'), qa: document.getElementById('qa')?.className })`)); } catch (_) { /* */ }
  try { const r = await cdp('Page.captureScreenshot', { format: 'png' }); mkdirSync(join(root, 'dist'), { recursive: true }); writeFileSync(join(root, 'dist', 'rec-error.png'), Buffer.from(r.data, 'base64')); console.error('出错时的画面：dist/rec-error.png'); } catch (_) { /* */ }
  process.exitCode = 1;
} finally {
  try { ws && ws.close(); } catch (_) { /* */ }
  proc.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch (_) { /* */ }
}
