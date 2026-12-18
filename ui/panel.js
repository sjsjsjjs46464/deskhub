'use strict';
// DeskHub 日程面板
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// 报错记下来（data\panel.log）
addEventListener('error', (e) => invoke('panel_log', { msg: `${e.message} @${e.lineno}:${e.colno}` }));
addEventListener('unhandledrejection', (e) => invoke('panel_log', { msg: 'promise: ' + String(e.reason) }));

// ---------- 语言：跟随系统（Rust 启动窗口时注入 DESKHUB_LANG） ----------
const LANG = window.DESKHUB_LANG || new URLSearchParams(location.search).get('lang') || (navigator.language.startsWith('zh') ? 'zh' : 'en');
const EN = LANG === 'en', L = (zh, en) => (EN ? en : zh);
document.documentElement.lang = EN ? 'en' : 'zh-CN';
document.documentElement.classList.toggle('en', EN);
if (EN) {
  $$('[data-en]').forEach((el) => { el.innerHTML = el.dataset.en; });
  $$('[data-en-title]').forEach((el) => { el.title = el.dataset.enTitle; });
  $$('[data-en-ph]').forEach((el) => { el.placeholder = el.dataset.enPh; });
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let SLOW = 1;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- 物理动画 ----------
class Motion {
  constructor(x, on) { this.x = x; this.v = 0; this.on = on; this.id = 0; this.target = x; }
  stop() { cancelAnimationFrame(this.id); this.id = 0; }
  set(x) { this.stop(); this.x = this.target = x; this.v = 0; this.on(x); }
  spring(target, { k = 260, c = 26, v } = {}, done) {
    this.stop(); this.target = target;
    if (v !== undefined) this.v = v;
    if (reduced) { this.set(target); done && done(); return; }
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(0.064, (now - last) / 1000) / SLOW; last = now;
      const n = Math.ceil(dt / 0.004), h = dt / n;
      for (let i = 0; i < n; i++) { const a = -k * (this.x - target) - c * this.v; this.v += a * h; this.x += this.v * h; }
      if (Math.abs(this.x - target) < 0.0004 && Math.abs(this.v) < 0.004) { this.x = target; this.v = 0; this.on(this.x); this.id = 0; done && done(); return; }
      this.on(this.x); this.id = requestAnimationFrame(step);
    };
    this.id = requestAnimationFrame(step);
  }
  tween(target, ms, ease, done) {
    this.stop(); this.target = target;
    if (reduced) { this.set(target); done && done(); return; }
    const from = this.x, t0 = performance.now(); ms *= SLOW;
    const step = (now) => { const t = Math.min(1, (now - t0) / ms); this.x = from + (target - from) * ease(t); this.v = 0; this.on(this.x);
      if (t < 1) this.id = requestAnimationFrame(step); else { this.id = 0; done && done(); } };
    this.id = requestAnimationFrame(step);
  }
}
// 弹簧曲线采样成 CSS linear()，给一次性小动画用
function springEase(stiffness, damping) {
  const w0 = Math.sqrt(stiffness), z = damping / (2 * Math.sqrt(stiffness)), wd = w0 * Math.sqrt(Math.max(0, 1 - z * z));
  const x = (t) => z < 1 ? 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + (z * w0 / wd) * Math.sin(wd * t)) : 1 - (1 + w0 * t) * Math.exp(-w0 * t);
  let d = .1; while (d < 3 && !(Math.abs(1 - x(d)) < .001 && Math.abs(1 - x(d + .1)) < .001)) d += 1 / 120;
  const p = []; for (let i = 0; i <= 48; i++) p.push(+x(i / 48 * d).toFixed(4)); p[48] = 1;
  return { easing: `linear(${p.join(',')})`, duration: Math.round(d * 1000) };
}
const POP = springEase(320, 18);
const anim = (el, f, o) => (reduced ? null : el.animate(f, { ...o, duration: (o.duration || 300) * SLOW }));

// ---------- 日期 ----------
let NOW = new Date();
let NOWH = NOW.getHours() + NOW.getMinutes() / 60;
const DAY = 864e5;
const d0 = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
let TODAY = d0(NOW);
const addD = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const wdOf = (d) => (d.getDay() + 6) % 7;
const monday = (d) => addD(d0(d), -wdOf(d));
const same = (a, b) => !!a && !!b && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const WD = ['一', '二', '三', '四', '五', '六', '日'];
const WD_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MON_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONF_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const wdn = (i) => (EN ? WD_EN[i] : '周' + WD[i]);                                        // 周五 / Fri
const md = (d) => (EN ? `${MON_EN[d.getMonth()]} ${d.getDate()}` : `${d.getMonth() + 1}月${d.getDate()}日`);   // 12月18日 / Dec 18
const mdw = (d) => (EN ? `${WD_EN[wdOf(d)]}, ${md(d)}` : `${md(d)} 周${WD[wdOf(d)]}`);       // 12月18日 周五 / Fri, Dec 18
const fmt = (h) => { const m = Math.round(h * 60); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
const dur = (h) => { const m = Math.round(h * 60); return m < 60 ? m + L(' 分钟', ' min') : Math.floor(m / 60) + 'h' + (m % 60 ? String(m % 60).padStart(2, '0') : ''); };
const dname = (d) => same(d, TODAY) ? L('今天', 'Today') : same(d, addD(TODAY, 1)) ? L('明天', 'Tomorrow') : !EN && same(d, addD(TODAY, 2)) ? '后天' : mdw(d);
function isoWeek(d) { const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); const n = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - n);
  return Math.ceil(((t - new Date(Date.UTC(t.getUTCFullYear(), 0, 1))) / DAY + 1) / 7); }

// ---------- 数据：只存在本机 data\schedule.json（Rust 负责读写），不联网 ----------
let FOC = TODAY, Y, M, WEEK0, GRID0, ROWS, YEAR = [], YEARY = null, DATAV = 0, YEARV = -1;
let ITEMS = [], uid = 1, loaded = false;
const add = (o) => { const it = { id: uid++, done: false, s: null, e: null, dueH: null, date: null, place: '', who: '', ...o }; ITEMS.push(it); return it; };

// ---------- 周期日程：每天 / 工作日 / 每周几 / 隔周 / 每月几号，可带「共 16 周」「持续 10 天」「共 8 次」「到 1 月 20 日」 ----------
// 一条规则（SERIES）展开成一次次普通日程（带 ser = 规则编号），提醒、勾完成、拖动都照常；
// 没说多久的一直重复：始终往后排够 90 天，过些天自动往后补
let SERIES = [];
const HORIZON = 90;
const addM = (d, n) => { const t = new Date(d.getFullYear(), d.getMonth() + n, 1); return new Date(t.getFullYear(), t.getMonth(), Math.min(d.getDate(), new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); };
function repHit(r, d, start) {
  const iv = r.iv || 1;
  if (r.f === 'd') return Math.round((d - start) / DAY) % iv === 0;
  if (r.f === 'w') return r.wd.includes(wdOf(d)) && Math.round((monday(d) - monday(start)) / DAY / 7) % iv === 0;
  if (r.f === 'm') { const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(), mo = (d.getFullYear() - start.getFullYear()) * 12 + d.getMonth() - start.getMonth();
    return mo % iv === 0 && d.getDate() === Math.min(r.md, last); }
  return false;
}
const seriesEnd = (S) => S.until ? fromYmd(S.until) : S.count ? addD(fromYmd(S.start), 3660) : addD(TODAY, HORIZON);
const seriesFull = (S) => (S.count && S.made >= S.count) || (S.until && S.filled && S.filled >= S.until);
// 从上次排到的地方往后排，跳过删掉的那几次
function fillSeries(S) {
  if (seriesFull(S)) return 0;
  const start = fromYmd(S.start), to = seriesEnd(S);
  let d = S.filled ? addD(fromYmd(S.filled), 1) : start, made = S.made || 0, n = 0;
  for (; d <= to; d = addD(d, 1)) {
    if (S.count && made >= S.count) break;
    if (!repHit(S.rule, d, start)) continue;
    made++;
    if (S.skip.includes(ymd(d))) continue;
    add({ ...S.tpl, date: d, ser: S.id }); if (++n > 1500) break;
  }
  S.made = made; S.filled = ymd(addD(d, -1));
  return n;
}
function extendSeries() { let n = 0; for (const S of SERIES) n += fillSeries(S); return n > 0; }
const serOf = (it) => it && it.ser ? SERIES.find((S) => S.id === it.ser) : null;
function repText(S) {
  const r = S.rule, iv = r.iv || 1;
  let t;
  if (r.f === 'd') t = iv > 1 ? L(`每 ${iv} 天`, `Every ${iv} days`) : L('每天', 'Every day');
  else if (r.f === 'w') {
    const ws = r.wd.join('');
    t = ws === '01234' && iv === 1 ? L('工作日', 'Weekdays') : ws === '56' && iv === 1 ? L('每个周末', 'Weekends') : ws === '0123456' && iv === 1 ? L('每天', 'Every day')
      : (iv === 2 ? L('隔周', 'Every other ') : iv > 2 ? L(`每 ${iv} 周的`, `Every ${iv} weeks on `) : L('每周', 'Every ')) + r.wd.map((k) => (EN ? WD_EN[k] : WD[k])).join(EN ? ', ' : '、');
  } else t = (iv > 1 ? L(`每 ${iv} 个月`, `Every ${iv} months`) : L('每月', 'Monthly')) + (r.md >= 31 ? L('最后一天', ' on the last day') : L(` ${r.md} 号`, ` on day ${r.md}`));
  const u = S.until && fromYmd(S.until);
  return t + (u ? L(` · 到 ${u.getMonth() + 1}月${u.getDate()}日`, ` · until ${mdw(u)}`) : S.count ? L(` · 共 ${S.count} 次`, ` · ${S.count} times`) : L(' · 一直重复', ' · repeats'));
}

// 识别：先把「重复」的说法切出来，剩下的交给原来的识别（日期、时间、地点）
function parseRep(raw) {
  let s = ' ' + raw + ' ', rule = null, span = null, count = null, until = null, hint = '';
  const cut = (re, fn) => { const m = s.match(re); if (!m) return false; s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); fn(m); return true; };
  const N = '(\\d{1,3}|[一二两三四五六七八九十]{1,3})';
  const wdList = (t) => [...new Set([...(t || '').matchAll(/[一二三四五六日天1-7]/g)].map((x) => /\d/.test(x[0]) ? +x[0] - 1 : '一二三四五六日'.indexOf(x[0] === '天' ? '日' : x[0])))].sort((a, b) => a - b);
  const EW = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
  const ewList = (t) => [...new Set([...(t || '').toLowerCase().matchAll(/(mon|tue|wed|thu|fri|sat|sun)/g)].map((x) => EW[x[1]]))].sort((a, b) => a - b);
  const EDAY = '(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)s?\\b';
  // —— 中文 ——
  cut(/(?:每个?|每一个?)?工作日/, () => { rule = { f: 'w', wd: [0, 1, 2, 3, 4] }; })
  || cut(/每个?(?:周|星期|礼拜)末/, () => { rule = { f: 'w', wd: [5, 6] }; })
  || cut(new RegExp('(每隔|每)\\s*' + N + '\\s*天'), (m) => { rule = { f: 'd', iv: cnum(m[2]) + (m[1] === '每隔' ? 1 : 0) }; })
  || cut(/每天|每日|天天|每晚|每早|每天早上|每天晚上/, (m) => { rule = { f: 'd', iv: 1 }; if (/晚/.test(m[0])) hint = ' 晚上'; if (/早/.test(m[0])) hint = ' 早上'; })
  || cut(new RegExp('(每隔|隔|每)\\s*' + N + '?\\s*个?\\s*(?:周|星期|礼拜)((?:\\s*[、,，和与及跟]?\\s*(?:周|星期|礼拜)?\\s*[一二三四五六日天1-7](?![点点:：时]))*)'), (m) => {
      const n = m[2] ? cnum(m[2]) : 1; rule = { f: 'w', iv: m[1] === '每' ? n : m[2] ? n + 1 : 2, wd: wdList(m[3]) }; })
  || cut(/每个?月\s*的?\s*(?:底|末|最后一天)/, () => { rule = { f: 'm', md: 31 }; })
  || cut(new RegExp('(每隔|每)\\s*' + N + '?\\s*个?月\\s*的?\\s*(?:' + N + '\\s*[号日])?'), (m) => {
      const n = m[2] ? cnum(m[2]) : 1; rule = { f: 'm', iv: m[1] === '每隔' ? n + 1 : n, md: m[3] ? cnum(m[3]) : 0 }; });
  // —— English ——
  if (!rule) cut(/\b(?:every\s*day|everyday|daily|each\s+day|every\s+night|every\s+morning|nightly)\b/i, (m) => { rule = { f: 'd', iv: 1 }; if (/night/i.test(m[0])) hint = ' evening'; })
  || cut(/\bevery\s+(\d+|other)\s+days?\b/i, (m) => { rule = { f: 'd', iv: m[1] === 'other' ? 2 : +m[1] }; })
  || cut(/\b(?:every\s+weekday|on\s+weekdays|weekdays)\b/i, () => { rule = { f: 'w', wd: [0, 1, 2, 3, 4] }; })
  || cut(/\b(?:every\s+weekend|on\s+weekends|weekends)\b/i, () => { rule = { f: 'w', wd: [5, 6] }; })
  || cut(new RegExp('\\bevery\\s+(other\\s+|(\\d+)\\s+weeks?\\s+on\\s+)?(' + EDAY + '(?:\\s*(?:,|and|&)\\s*' + EDAY + ')*)', 'i'), (m) => {
      rule = { f: 'w', iv: m[1] ? (/other/i.test(m[1]) ? 2 : +m[2]) : 1, wd: ewList(m[3]) }; })
  || cut(/\bon\s+((?:mon|tues|wednes|thurs|fri|satur|sun)days(?:\s*(?:,|and|&)\s*(?:mon|tues|wednes|thurs|fri|satur|sun)days)*)\b/i, (m) => { rule = { f: 'w', iv: 1, wd: ewList(m[1]) }; })
  || cut(new RegExp('\\b(?:weekly|every\\s+week|biweekly|every\\s+other\\s+week|every\\s+(\\d+)\\s+weeks)(?:\\s+on\\s+(' + EDAY + '(?:\\s*(?:,|and|&)\\s*' + EDAY + ')*))?', 'i'), (m) => {
      rule = { f: 'w', iv: /bi|other/i.test(m[0]) ? 2 : m[1] ? +m[1] : 1, wd: ewList(m[2]) }; })
  || cut(/\b(?:monthly|every\s+month|every\s+(\d+)\s+months)(?:\s+on\s+the\s+(\d{1,2})(?:st|nd|rd|th)?)?/i, (m) => { rule = { f: 'm', iv: m[1] ? +m[1] : 1, md: m[2] ? +m[2] : 0 }; })
  || cut(/\bon\s+the\s+(\d{1,2})(?:st|nd|rd|th)?\s+of\s+every\s+month\b/i, (m) => { rule = { f: 'm', iv: 1, md: +m[1] }; });
  // —— 多久：共 16 周 / 持续 10 天 / 连续 7 天 / 为期两个月 / 接下来 3 周 / for 3 weeks ——
  const unit = (u) => /天|day/i.test(u) ? 'd' : /月|month/i.test(u) ? 'm' : 'w';
  cut(new RegExp('(?:持续|连续|一共|总共|共|为期|坚持|接下来|未来|之后)\\s*的?\\s*' + N + '\\s*个?\\s*(天|周|星期|礼拜|月)'), (m) => { span = { n: cnum(m[1]), u: unit(m[2]), strict: true }; })
  || (rule && cut(new RegExp(N + '\\s*个?\\s*(天|周|星期|礼拜|个月)(?!\\s*(?:以|之)?后)'), (m) => { span = { n: cnum(m[1]), u: unit(m[2]) }; }))
  || cut(/\b(?:for|over)\s+(?:the\s+next\s+)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|sixteen|twenty)\s+(days?|weeks?|months?)\b/i, (m) => { span = { n: wnum(m[1]) || +m[1], u: unit(m[2]), strict: true }; });
  if (rule || span) cut(new RegExp('(?:共|一共|总共)?\\s*' + N + '\\s*次'), (m) => { count = cnum(m[1]); }) || cut(/\b(\d+)\s+times\b/i, (m) => { count = +m[1]; });
  // —— 到哪天为止 ——
  if (rule || span) cut(new RegExp('(?:到|直到|截至|至)\\s*' + N + '\\s*月\\s*' + N + '\\s*[日号]?\\s*(?:为止)?'), (m) => { const mo = cnum(m[1]) - 1, dd = cnum(m[2]); until = new Date(TODAY.getFullYear(), mo, dd); if (until < TODAY) until = new Date(TODAY.getFullYear() + 1, mo, dd); })
    || cut(/(?:到|直到)\s*(下个?月|这个?月|本月)?\s*(?:月底|月末)\s*(?:为止)?/, (m) => { until = new Date(TODAY.getFullYear(), TODAY.getMonth() + (/下/.test(m[1] || '') ? 2 : 1), 0); })
    || cut(/(?:到|直到)\s*(?:今年)?\s*年底\s*(?:为止)?/, () => { until = new Date(TODAY.getFullYear(), 11, 31); });
  // 「连续 7 天跑步」没说每天：就是每天
  if (!rule && span && span.strict) rule = { f: 'd', iv: 1 };
  if (!rule) return null;
  return { rule, span, count, until, rest: (s + hint).replace(/\s+/g, ' ').trim() };
}
// 规则 + 识别出的那一天 → 第一次是哪天、到哪天为止
function placeRep(p, rp) {
  const r = { ...rp.rule }, base = p.dSet && p.date ? p.date : TODAY;
  if (r.f === 'w' && !(r.wd && r.wd.length)) r.wd = [wdOf(base)];
  if (r.f === 'm' && !r.md) r.md = base.getDate();
  const one = { ...r, iv: 1 };
  let first = base;
  for (let i = 0; i < 400 && !repHit(one, first, base); i++) first = addD(first, 1);
  // 没指定哪天、今天这次的时间已经过了：从下一次开始
  const at = p.type === 'due' ? p.dueH : p.s;
  if (!p.dSet && same(first, TODAY) && at !== null && at <= NOWH) { let d = addD(first, 1); for (let i = 0; i < 400 && !repHit(r, d, first); i++) d = addD(d, 1); first = d; }
  let until = rp.until;
  if (!until && rp.span) { const { n, u } = rp.span; until = u === 'd' ? addD(first, n - 1) : u === 'w' ? addD(first, n * 7 - 1) : addD(addM(first, n), -1); }
  return { rule: r, first, until, count: rp.count };
}
function createSeries(p) {
  const tpl = { type: p.type === 'event' ? 'event' : 'todo', title: p.title, place: p.place, who: p.who || '', s: p.type === 'due' ? null : p.s, e: p.type === 'due' ? null : p.e,
    dueH: p.type === 'due' ? p.dueH : null };
  if (p.s === null || p.type === 'due') tpl.est = .5;
  const S = { id: SERIES.reduce((m, x) => Math.max(m, x.id), 0) + 1, rule: p.rep.rule, start: ymd(p.rep.first), until: p.rep.until ? ymd(p.rep.until) : null,
    count: p.rep.count || null, tpl, made: 0, filled: null, skip: [] };
  SERIES.push(S); fillSeries(S);
  return ITEMS.find((x) => x.ser === S.id) || null;
}

// 改了周期日程里的一次：问一下要不要也改其他次（不选 = 只改这一次）
const snapIt = (it) => ({ title: it.title, place: it.place, who: it.who, s: it.s, e: it.e, dueH: it.dueH, date: it.date && +it.date });
let serBar = null, serT = 0;
function askSeries(it, before) {
  const S = serOf(it); if (!S) return;
  const now = snapIt(it), diff = {};
  for (const k of ['title', 'place', 's', 'e', 'dueH']) if (now[k] !== before[k]) diff[k] = now[k];
  const shift = before.date && now.date ? Math.round((now.date - before.date) / DAY) : 0;
  if (!Object.keys(diff).length && !shift) return;
  if (!serBar) { serBar = document.createElement('div'); serBar.id = 'serbar'; document.body.appendChild(serBar); }
  serBar.innerHTML = `<span>${L(`「${esc(it.title)}」是重复日程，这次改动用到：`, `“${esc(it.title)}” repeats. Apply this change to:`)}</span>`
    + `<button data-sc="one" class="on">${L('只这一次', 'This one')}</button><button data-sc="fut">${L('这次及以后', 'This and later')}</button><button data-sc="all">${L('整个系列', 'All')}</button>`;
  serBar.classList.add('on'); clearTimeout(serT); serT = setTimeout(() => serBar.classList.remove('on'), 9000);
  serBar.onclick = (e) => {
    const b = e.target.closest('[data-sc]'); if (!b) return;
    serBar.classList.remove('on'); clearTimeout(serT);
    if (b.dataset.sc === 'one') return;
    const fut = b.dataset.sc === 'fut';
    for (const x of ITEMS) if (x.ser === S.id && x !== it && (!fut || x.date > it.date)) { Object.assign(x, diff); if (shift) x.date = addD(x.date, shift); }
    Object.assign(S.tpl, diff);
    if (shift) {
      if (S.rule.f === 'w') S.rule.wd = [...new Set(S.rule.wd.map((k) => (((k + shift) % 7) + 7) % 7))].sort((a, b) => a - b);
      if (S.rule.f === 'm') S.rule.md = clamp(S.rule.md + shift, 1, 31);
      if (!fut) S.start = ymd(addD(fromYmd(S.start), shift));
    }
    rebuild();
    log(fut ? L(`「${it.title}」这次及以后都改了`, `Changed this and later “${it.title}”`) : L(`「${it.title}」整个系列都改了`, `Changed every “${it.title}”`));
  };
}
// 删除周期日程里的一次：只删这次 / 这次及以后 / 整个系列
function delSeries(it, scope) {
  const S = serOf(it); if (!S) return;
  if (scope === 'one') { ITEMS = ITEMS.filter((x) => x !== it); S.skip.push(ymd(it.date)); }
  if (scope === 'fut') { ITEMS = ITEMS.filter((x) => !(x.ser === S.id && x.date >= it.date)); S.until = ymd(addD(it.date, -1)); S.filled = S.until; }
  if (scope === 'all') { ITEMS = ITEMS.filter((x) => x.ser !== S.id); SERIES = SERIES.filter((x) => x !== S); }
  rebuild();
  log(L({ one: `删了这一次「${it.title}」`, fut: `删了「${it.title}」这次及以后`, all: `删了整个「${it.title}」系列` }[scope], { one: `Deleted this “${it.title}”`, fut: `Deleted this and later “${it.title}”`, all: `Deleted every “${it.title}”` }[scope]));
}
// 年视图的热度：只在年份或数据变了时才重新统计
function computeYear() {
  if (YEARY === Y && YEARV === DATAV) return;
  YEARY = Y; YEARV = DATAV; YEAR = [];
  const by = new Map();
  for (const it of ITEMS) if (it.date && it.date.getFullYear() === Y) { const k = +it.date; let a = by.get(k); if (!a) by.set(k, (a = [])); a.push(it); }
  for (let x = new Date(Y, 0, 1); x.getFullYear() === Y; x = addD(x, 1)) {
    const list = by.get(+x) || [], ev = list.filter((e) => e.s !== null && e.e !== null);
    YEAR.push({ d: x, n: ev.length, h: ev.reduce((a, e) => a + (e.e - e.s), 0), due: list.some((e) => e.s === null && e.dueH !== null && !e.done) });
  }
}
function setFocus(d) {
  FOC = d0(d); Y = FOC.getFullYear(); M = FOC.getMonth(); WEEK0 = monday(FOC);
  GRID0 = monday(new Date(Y, M, 1));
  ROWS = Math.round((addD(monday(new Date(Y, M + 1, 0)), 7) - GRID0) / DAY / 7);
  computeYear();
}
setFocus(TODAY);

// 存盘：只存基本字段；内容没变不写；写盘稍微攒一下
const ymd = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : null);
const fromYmd = (t) => { if (!t) return null; const [y, m, dd] = t.split('-').map(Number); return new Date(y, m - 1, dd); };
const KEYS = ['id', 'type', 'title', 'place', 'who', 'pri', 's', 'e', 'dueH', 'done', 'est', 'src', 'ser'];
function serialize() {
  return JSON.stringify({ v: 1, series: SERIES, items: ITEMS.map((it) => { const o = { date: ymd(it.date) }; for (const k of KEYS) if (it[k] !== undefined && it[k] !== null && it[k] !== '') o[k] = it[k]; return o; }) });
}
let savedSig = null, saveT = 0;
function persist() {
  if (!loaded) return;
  const sig = serialize(); if (sig === savedSig) return;
  savedSig = sig; DATAV++;
  clearTimeout(saveT); saveT = setTimeout(() => invoke('sched_save', { json: sig }), 250);
}
invoke('date_pattern').then((f) => { f = String(f || ''); const d = f.search(/d/i), mo = f.indexOf('M'); DMY = d >= 0 && mo >= 0 && d < mo; }).catch(() => {});
invoke('sched_load').then((txt) => {
  try {
    const d = txt ? JSON.parse(txt) : { items: [] };
    ITEMS = (d.items || []).map((o) => ({ done: false, s: null, e: null, dueH: null, place: '', ...o, date: fromYmd(o.date) }));
    uid = ITEMS.reduce((m, it) => Math.max(m, it.id || 0), 0) + 1;
    SERIES = (d.series || []).map((S) => ({ skip: [], made: 0, ...S }));
  } catch { ITEMS = []; SERIES = []; }
  loaded = true; savedSig = serialize(); DATAV++;
  extendSeries();   // 一直重复的：往后补够 90 天
  computeYear(); rebuild();
});

// 时间轴上显示的东西：日程、排了时间的待办、有截止的待办
const onTL = (it) => it.date && (it.type === 'event' || it.s !== null || it.dueH !== null);
function derive(it) {
  const i = Math.round((it.date - GRID0) / DAY);
  it.inGrid = i >= 0 && i < ROWS * 7; it.row = Math.floor(i / 7); it.col = ((i % 7) + 7) % 7; it.wd = wdOf(it.date);
  it.today = same(it.date, TODAY); it.foc = same(it.date, FOC); it.inWeek = it.date >= WEEK0 && it.date < addD(WEEK0, 7); it.inMonth = it.date.getMonth() === M;
  it.isDue = it.s === null && it.dueH !== null;
  it.past = it.date < TODAY || (it.today && !it.isDue && it.e <= NOWH);
  it.isPt = !it.isDue && it.s !== null && it.e - it.s < 1e-6;   // 时刻：只有一个时间点
}
function laneDay(list) {   // 同一天重叠的块左右分开
  const ends = [];
  for (const it of list.sort((a, b) => a.s - b.s)) { let l = ends.findIndex((x) => x <= it.s + 1e-6); if (l < 0) { l = ends.length; ends.push(0); } ends[l] = it.e; it.lane = l; }
  for (const it of list) it.lanes = ends.length;
}

// ---------- 版式 ----------
const T0 = 0, T1 = 24;   // 全天：有人凌晨也要上班
let TL = [], EL = [], LV = [[], [], [], []], G = {};
const evBox = $('#evs'), layers = $$('.layer'), heads = $$('.hd'), stage = $('#stage');
const CK = '<span class="ck"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7"/><path d="M4.8 8.3l2.2 2.2 4.2-4.6"/></svg></span>';

function makeEl(it) {
  const el = document.createElement('div');
  const todo = it.type === 'todo';
  el.className = 'ev' + (todo ? (it.isDue ? ' due' : ' todo') : '') + (it.isPt ? ' pt' : '') + (it.done ? ' done' : '') + (it.past && !it.isDue ? ' past' : '') + (it.next ? ' next' : '');
  el.dataset.id = it.id;
  const meta = it.isDue ? '' : `${it.e > it.s ? fmt(it.s) + '–' + fmt(it.e) : fmt(it.s)}${it.place ? ' · ' + it.place : ''}${it.who ? ' · ' + it.who : ''}`;
  el.innerHTML = (todo ? CK : '') + `<div class="t">${it.isDue ? `<span class="dn">${esc(it.title)}</span><span class="dh"> · ${L(fmt(it.dueH) + '<i> 截止</i>', '<i>due </i>' + fmt(it.dueH))}</span>` : esc(it.title)}</div><div class="m">${esc(meta)}</div>`;
  el.dataset.tip = `${it.isDue ? L('截止 · ', 'Due · ') : todo ? L('待办 · ', 'To-do · ') : ''}${it.title}\n${dname(it.date)}  ${it.isDue ? L(fmt(it.dueH) + ' 截止', 'due ' + fmt(it.dueH)) : meta}`;
  return el;
}

const POOL = new Map();   // 日程 id → 它的块
function rebuild() {
  // 截止已经过了 15 天的：直接删掉（只管截止，别的不动）
  const cut15 = +NOW - 15 * DAY;
  if (loaded && ITEMS.some((it) => it.type === 'todo' && it.date && it.s === null && it.dueH !== null && +it.date + it.dueH * 36e5 < cut15))
    ITEMS = ITEMS.filter((it) => !(it.type === 'todo' && it.date && it.s === null && it.dueH !== null && +it.date + it.dueH * 36e5 < cut15));
  persist(); computeYear();
  for (const it of ITEMS) { it.next = false; if (it.date) derive(it); }
  TL = ITEMS.filter((it) => onTL(it) && it.inGrid);
  const byDay = new Map();
  for (const it of TL) if (!it.isDue) { const k = +it.date; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(it); }
  for (const l of byDay.values()) laneDay(l);
  const nx = TL.filter((it) => it.today && !it.isDue && !it.done && it.e > NOWH).sort((a, b) => a.s - b.s)[0];
  if (nx && nx.type === 'event') nx.next = true;
  G.next = nx;
  // 复用已经建好的块：内容没变就不重建 DOM（换月份 / 换一天时不再整片重画，切换开头那一下不卡）
  const used = new Set();
  EL = TL.map((it) => {
    const sig = [it.type, it.title, it.s, it.e, it.dueH, it.done, it.past, it.next, it.place, it.who, it.isDue, +it.date].join('|');
    let el = POOL.get(it.id);
    if (!el || el._sig !== sig) { const n = makeEl(it); n._sig = sig; if (el) el.replaceWith(n); else evBox.appendChild(n); el = n; POOL.set(it.id, el); }
    used.add(it.id); return el;
  });
  for (const [id, el] of POOL) if (!used.has(id) && !el._h) { el.style.visibility = 'hidden'; el._h = 1; }
  layout();
}

function layout() {
  const W = stage.clientWidth, H = stage.clientHeight;
  const GX = 44;                                            // 左侧时间刻度
  // 日：今天一列占左半边，一小时固定高度，可以上下滚；周：一屏放下 0–24 点
  const DTOP = 8, PXH = Math.max(34, Math.round((H - DTOP) / 13)), yD = (h) => DTOP + clamp(h, T0, T1) * PXH, DX1 = Math.round(W * .5);
  const WTOP = 34, yW = (h) => WTOP + clamp(h, T0, T1) / 24 * (H - WTOP - 8), cw = (W - GX) / 7;
  const DMAX = Math.max(0, yD(24) + 14 - H);
  const MH = 26, cellW = W / 7, cellH = (H - MH) / ROWS;              // 月：格子
  const bw = W / 6, bh = (H - 6) / 2, step = Math.min((bw - 18) / 7, (bh - 30) / 6), ds = Math.round(step * .6);
  const todayWd = wdOf(TODAY), focWd = wdOf(FOC), isT = same(FOC, TODAY), tInW = TODAY >= WEEK0 && TODAY < addD(WEEK0, 7);
  const NF = isT ? NOWH : FOC < TODAY ? 24 : 0;   // 看的那天里「现在」在哪：过去的日子全算过去，将来的全算将来
  const dotXY = (d) => { const m = d.getMonth(), bx = (m % 6) * bw, by = Math.floor(m / 6) * bh, off = wdOf(new Date(d.getFullYear(), m, 1)), idx = d.getDate() - 1 + off;
    return { x: bx + 4 + (idx % 7) * step + (step - ds) / 2, y: by + 26 + Math.floor(idx / 7) * step + (step - ds) / 2 }; };
  Object.assign(G, { W, H, GX, DX1, DTOP, WTOP, cw, yD, yW, todayWd, PXH, DMAX });

  // 分列：按「画出来有多高」判断重叠——15 分钟的块也至少画 20px，会压到紧挨着的下一件，所以要按画出来的高度算
  // 只把真正挤在一起的那一串分开，同一天其他块保持全宽
  const byDay = new Map();
  for (const it of TL) it._lw = it._ld = null;
  for (const it of TL) if (!it.isDue && !it.isPt) { const k = +it.date; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(it); }   // 时刻画成一条线，不参与分列
  const lanes = (minH, key) => {
    for (const list of byDay.values()) {
      list.sort((a, b) => a.s - b.s || b.e - a.e);
      let group = [], ends = [], gEnd = -1;
      // 开头挨得很近（标题会被盖住）的一串就并排平分；开头错开的就错开叠放
      const flush = () => { const eq = group.some((it, i) => i && it.s - group[i - 1].s < minH * 1.2); for (const it of group) { it[key][1] = ends.length; it[key][2] = eq; } group = []; ends = []; };
      for (const it of list) {
        const end = Math.max(it.e, it.s + minH);
        if (it.s >= gEnd - 1e-6) { flush(); gEnd = -1; }
        let l = ends.findIndex((x) => x <= it.s + 1e-6); if (l < 0) { l = ends.length; ends.push(0); }
        ends[l] = end; it[key] = [l, 0]; group.push(it); gEnd = Math.max(gEnd, end);
      }
      flush();
    }
  };
  lanes(22 / PXH, '_ld');                          // 日视图：最矮 20px + 2px 间隔
  lanes(16 / ((H - WTOP - 8) / 24), '_lw');        // 周视图 / 月视图：最矮 14px + 2px
  // 截止都钉在自己的时间上（高 26px）。上下会碰到的分到不同的「列」，列数 = 同一时刻最多挤了几个，不是这一串一共几个
  // 先并排：一列就是整条；列多了就一起变短（左边至少给日程留 160px）；短到放不下字了才开始叠，越靠右的压在上面
  // 跟截止上下重叠的日程往左让出位置
  const DUEW = 196, dueBox = [];
  { const ds = TL.filter((x) => x.isDue && x.foc).sort((a, b) => a.dueH - b.dueH || a.id - b.id), groups = [];
    for (const it of ds) { const y = yD(it.dueH) - 13, g = groups[groups.length - 1];
      if (g && y < g.bot + 2) { g.list.push(it); g.bot = Math.max(g.bot, y + 26); } else groups.push({ list: [it], bot: y + 26 }); }
    const GAP = 4, MINW = 88, BUD = Math.max(DUEW, DX1 - GX - 160);
    for (const g of groups) {
      const ends = [];
      for (const it of g.list) { const y = yD(it.dueH) - 13; let c = ends.findIndex((e) => e <= y - 2); if (c < 0) { c = ends.length; ends.push(0); } ends[c] = y + 26; it._dc = c; }
      const n = ends.length, tot = Math.min(n * DUEW + (n - 1) * GAP, BUD);
      let w = (tot - (n - 1) * GAP) / n, step = w + GAP;
      if (w < MINW) { w = MINW; step = (tot - w) / (n - 1); }
      for (const it of g.list) { it._dw = w; it._dx = DX1 - tot + it._dc * step; it._dy = yD(it.dueH) - 13; it._dz = it._dc; dueBox.push([it._dx, it._dy, it._dy + 26]); }
    } }
  const dueLeft = (y0, y1) => dueBox.reduce((m, [x, a, b]) => (a < y1 + 4 && b > y0 - 4 ? Math.min(m, x) : m), DX1 + 8);
  LV = [[], [], [], []];
  for (const it of TL) {
    const [l, n, eq] = it._lw || [0, 1, false], [ld, nd, eqd] = it._ld || [0, 1, false];
    let wk, mo, dy, yr;
    const cx = it.col * cellW, cy = MH + it.row * cellH, ih = cellH - 32;
    if (it.isDue) {
      const yy = Math.min(yW(it.dueH) - 3, H - 8);
      wk = { x: GX + it.wd * cw + 4, y: yy, w: cw - 8, h: 4, r: 2 };
      mo = { x: cx + 36, y: cy + 13, w: 6, h: 6, r: 3 };
      dy = it.foc ? { x: it._dx, y: it._dy, w: it._dw, h: 26, r: 13, sc: 1 } : null;
    } else {
      const x0 = GX + it.wd * cw + 3, wcol = cw - 6;
      const ind = n > 1 ? wcol * .5 / (n - 1) : 0;   // 重叠的往右错开叠放，标题都能露出来
      wk = { x: eq ? x0 + l * wcol / n : x0 + l * ind, y: yW(it.s) + 1, w: eq ? wcol / n - (n > 1 ? 2 : 0) : wcol - l * ind, h: Math.max(14, yW(it.e) - yW(it.s) - 2), r: 7 };
      const mx = cx + 10, mw = cellW - 20;
      mo = { x: mx + l * mw / n, y: cy + 26 + (it.s - T0) / (T1 - T0) * ih, w: mw / n - (n > 1 ? 2 : 0), h: Math.max(2.5, (it.e - it.s) / (T1 - T0) * ih - 1), r: 1.5 };
      if (it.foc) { const hD = Math.max(20, yD(it.e) - yD(it.s) - 2), dw = Math.min(DX1, dueLeft(yD(it.s) + 1, yD(it.s) + 1 + hD) - 8) - GX - 4, indD = nd > 1 ? dw * .5 / (nd - 1) : 0; dy = { x: GX + 2 + (eqd ? ld * dw / nd : ld * indD), y: yD(it.s) + 1, w: eqd ? dw / nd - (nd > 1 ? 4 : 0) : dw - ld * indD, h: Math.max(20, yD(it.e) - yD(it.s) - 2), r: 10, sc: 1 }; }
      if (it.isPt) {   // 时刻：一个点 + 一条细线，名字写在线的右头
        wk = { x: x0, y: yW(it.s) - 7, w: wcol, h: 14, r: 0 };
        if (it.foc) dy = { x: GX + 2, y: yD(it.s) - 10, w: Math.min(DX1, dueLeft(yD(it.s) - 10, yD(it.s) + 10) - 8) - GX - 4, h: 20, r: 0, sc: 1 };
      }
    }
    if (!dy) dy = it.inWeek ? { ...wk, x: wk.x + (it.wd - focWd) * cw * .5 } : mo;   // 本周其他天：从看的那天往两边推开
    if (it.date.getFullYear() === Y) { const p = dotXY(it.date); yr = { x: p.x, y: p.y, w: ds, h: ds, r: ds / 2 }; } else yr = { ...mo, w: 0, h: 0 };
    LV[0].push({ ...dy, o: it.foc ? 1 : 0 });
    LV[1].push(it.inWeek ? { ...wk, o: 1 } : { ...mo, o: 0 });
    LV[2].push({ ...mo, o: it.inMonth ? 1 : .3 });
    LV[3].push({ ...yr, o: 0 });
    it._z = it.isDue ? 6 + (it.foc ? it._dz : 0) : it.isPt ? 4 : it.done ? 0 : 1 + Math.max(l, ld);   // 截止永远在最上面（周视图那根细条不会被日程盖住）
    it._ov = !it.isPt && ((l > 0 && !eq) || (ld > 0 && !eqd));
  }
  EL.forEach((el, i) => { const it = TL[i]; if (!it) return; setS(el, 'zIndex', String(it._z ?? 1)); el.classList.toggle('ov', !!it._ov); if (it.isDue) { const w = it.foc ? it._dw : 999; el.classList.toggle('md', w < 180); el.classList.toggle('sm', w < 130); } });

  // —— 日 ——
  let tl = '', h0 = '';
  const PERS = [[8, L('上午', 'AM')], [12, L('下午', 'PM')], [18, L('晚上', 'Eve')]];
  for (const [h, t] of PERS) if (!(isT && Math.abs(yD(h) + 14 - yD(NOWH)) < 16)) tl += `<div class="per" style="left:0;width:${GX - 8}px;top:${yD(h) + 8}px">${t}</div>`;
  for (let h = T0; h <= T1; h++) tl += `<div class="hl${h === 12 ? ' noon' : ''}" style="left:${GX}px;width:${DX1 - GX}px;top:${yD(h)}px"></div>` + (isT && Math.abs(h - NOWH) < .45 ? '' : `<div class="lab r" style="left:0;width:${GX - 8}px;top:${yD(h) - 7}px">${String(h).padStart(2, '0')}:00</div>`);
  const busy = TL.filter((it) => it.foc && !it.isDue).map((it) => [it.s, it.e]).sort((a, b) => a[0] - b[0]);
  // 「空档」只在醒着的时间里算；如果有人早上 6 点或半夜还有安排，范围跟着扩
  const lo = Math.min(8, busy.length ? busy[0][0] : 8), hi = Math.max(23, ...busy.map((b) => b[1]));
  const gaps = []; let cur = lo;
  for (const [s, e] of busy) { if (s - cur >= .5) gaps.push([cur, s]); cur = Math.max(cur, e); }
  if (hi - cur >= .5) gaps.push([cur, hi]);
  let freeLeft = 0, freeN = 0; const future = [];
  for (const [a, b] of gaps) {
    const past = b <= NF, a2 = Math.max(a, NF);
    if (!past && b - a2 >= .5) { freeLeft += b - a2; freeN++; future.push([Math.ceil(a2 * 4) / 4, b]); }
    if (yD(b) - yD(a) >= 18) tl += `<div class="gap${past ? ' past' : ''}" style="left:${GX}px;width:${DX1 - GX}px;top:${yD(a)}px;height:${yD(b) - yD(a)}px"><span>${L('空', 'Free')} ${dur(b - a)}</span></div>`;
    tl += `<div class="brk${past ? ' past' : ''}" style="left:${DX1 + 10}px;top:${yD(a) + 2}px;height:${yD(b) - yD(a) - 4}px;opacity:${past ? .35 : 1}"></div>`;
  }
  if (isT) tl += `<div class="nowh" style="left:${GX - 2}px;width:${DX1 - GX + 2}px;top:${yD(NOWH)}px"></div><div class="nowlab" style="left:0;top:${yD(NOWH) - 8}px">${fmt(NOWH)}</div>`;
  h0 += `<div class="dclip" style="width:${DX1 + 24}px;height:${H}px"><div class="dscr" style="height:${yD(24) + 14}px">${tl}</div></div>`;
  // 右边：待办
  const RAIL = 40, RX = DX1 + 48, RW = W - RX - RAIL - 8;
  const dueOf = (it) => it.type === 'todo' && it.date && it.s === null && it.dueH !== null;
  // 排了时刻的待办：时间一过（左边时间轴上已经过去了），右边就不再列它
  const gone = (it) => it.s !== null && (it.date < TODAY || (same(it.date, TODAY) && Math.max(it.s, it.e ?? it.s) <= NOWH));
  const tds = ITEMS.filter((it) => it.type === 'todo' && !dueOf(it) && (it.date === null || it.foc) && !gone(it));
  // 截止：所有日子的都列出来；已经勾掉的旧截止就不留了
  const dues = ITEMS.filter((it) => dueOf(it) && (!it.done || it.date >= TODAY));
  // 隐藏分：当天（没定时刻）的待办 +0.5，同样星数时排在没日子的前面，但不显示出来、也不会盖过多一颗星的
  const score = (it) => priOf(it) + (it.date && it.s === null ? .5 : 0);
  // 同样分数时：没定时刻的在前，排了时刻的在后（时刻待办默认 0 星，本来就最低）
  const rank = (it) => it.s !== null ? 1 : 0;
  tds.sort((a, b) => !!a.done - !!b.done || (a.done ? 0 : score(b) - score(a)) || rank(a) - rank(b) || (a.s ?? 99) - (b.s ?? 99) || (a.date ?? 0) - (b.date ?? 0));
  // 截止：没过的按时间 → 勾掉的 → 已经过了的（划掉，放最最下面，越近过期的越靠上）
  // 只有过了 24 点（截止那天已经过去）才算「过期」：划掉、沉底。当天时间过了的还在原位
  const lateOf = (t) => !t.done && t.date < TODAY;
  const dgrp = (t) => lateOf(t) ? 2 : t.done ? 1 : 0;
  dues.sort((a, b) => dgrp(a) - dgrp(b) || (dgrp(a) === 2 ? (b.date - a.date || b.dueH - a.dueH) : (a.date - b.date || a.dueH - b.dueH)) || priOf(b) - priOf(a));
  const doneN = tds.filter((t) => t.done).length, lateN = dues.filter(lateOf).length;
  h0 += `<div class="todo-h" style="left:${RX + 10}px;top:4px"><b>${L('待办', 'To-do')}</b><span id="tdcount">${L(`已完成 ${doneN} / ${tds.length}`, `${doneN} / ${tds.length} done`)}</span></div>`;
  // 空档建议：找第一个放得下的待办
  G.sug = null;
  const inbox = tds.filter((t) => !t.done && t.s === null);
  outer: for (const t of inbox) for (const [a, b] of future) if (b - a >= (t.est || .5)) { G.sug = { t, s: a, e: a + (t.est || .5) }; break outer; }
  // 两块各自放不下就在自己框里滚；高度按内容分，内容少的那块让给另一块
  const LTOP = 32, BOT = G.sug ? H - 106 : H - 34, HD2 = 34, AV = BOT - LTOP - HD2;
  const c1 = tds.length * 36 + 8, c2 = dues.length * 36 + 8;
  // 正中间一条分割线：上半当天，下半全局截止
  const LH = Math.round(AV / 2), LH2 = AV - LH;
  const LTOP2 = LTOP + LH + HD2;
  const tdRow = (t, i) => {
    let mt = '', hot = false, lateCls = false;
    if (t.s !== null) mt = fmt(t.s);
    else if (dueOf(t)) {
      const late = !t.done && t.date < TODAY, passed = !t.done && same(t.date, TODAY) && t.dueH < NOWH;
      mt = (late || passed ? L('已过 · ', 'Overdue · ') : '') + `${dname(t.date)} ${fmt(t.dueH)}`;
      hot = !t.done && same(t.date, TODAY); lateCls = late;
    }
    else if (t.est) mt = L('约 ', '~') + dur(t.est);
    return `<div class="td hit${t.done ? ' done' : ''}${lateCls ? ' late' : ''}" data-id="${t.id}" style="left:6px;width:${RW}px;top:${4 + i * 36}px">${CK}<span class="tt">${esc(t.title)}</span>${starsHTML(t, 'tstars')}<span class="mt${hot ? ' hot' : ''}">${mt}</span><button class="tdx" data-tdx title="${L('删除', 'Delete')}"><svg viewBox="0 0 12 12"><path d="M3.5 3.5l5 5M8.5 3.5l-5 5"/></svg></button><span class="grip"></span></div>`;
  };
  h0 += `<div class="tdclip" data-k="0" style="left:${RX - 6}px;width:${RW + 16}px;top:${LTOP}px;height:${LH}px"><div class="tdscr" style="height:${c1}px">${tds.length ? tds.map(tdRow).join('') : `<div class="tdempty">${L('这天没有待办', 'Nothing to do')}</div>`}</div><div class="tdbar"></div></div>`;
  {
    h0 += `<div class="todo-h due-h" style="left:${RX + 10}px;width:${RW - 10}px;top:${LTOP + LH + 8}px"><b>${L('截止', 'Deadlines')}</b><span>${L(`全部 ${dues.length} 项`, `${dues.length} in total`)}${lateN ? `<em>${L(` · 已过 ${lateN}`, ` · ${lateN} overdue`)}</em>` : ''}</span></div>`;
    h0 += `<div class="tdclip" data-k="1" style="left:${RX - 6}px;width:${RW + 16}px;top:${LTOP2}px;height:${LH2}px"><div class="tdscr" style="height:${c2}px">${dues.length ? dues.map(tdRow).join('') : `<div class="tdempty">${L('没有截止的事', 'No deadlines')}</div>`}</div><div class="tdbar"></div></div>`;
  }
  G.LS = [{ x0: RX - 6, x1: W - RAIL, top: LTOP, h: LH, inH: c1, max: Math.max(0, c1 - LH) }];
  G.LS.push({ x0: RX - 6, x1: W - RAIL, top: LTOP2, h: LH2, inH: c2, max: Math.max(0, c2 - LH2) });
  Object.assign(G, { LX0: RX - 6, LX1: W - RAIL, LTOP, LH, LIN: c1, TMAX: G.LS[0].max });
  // 最右边一条：鼠标在这里滚轮 = 切换 日 / 周 / 月 / 年（待办再多也有地方切）
  h0 += `<div class="vrail hit" style="left:${W - RAIL}px;width:${RAIL}px;top:${LTOP}px;height:${H - LTOP - 4}px" title="${L('在这里滚动滚轮：切换 日 / 周 / 月 / 年', 'Scroll here to switch Day / Week / Month / Year')}">`
     + (EN ? ['D', 'W', 'M', 'Y'] : ['日', '周', '月', '年']).map((t, k) => `<button data-go="${k}"${k === 0 ? ' class="on"' : ''}>${t}</button>`).join('')
     + `<svg viewBox="0 0 10 22"><rect x="1" y="1" width="8" height="14" rx="4"/><path d="M5 4.5v3"/><path d="M3 18.5l2 2 2-2"/></svg></div>`;
  if (G.sug) h0 += `<div class="sug hit" style="left:${RX}px;width:${RW}px;top:${H - 98}px"><span>${L(`<b>${fmt(G.sug.s)}</b> 以后空着，放得下「<b>${esc(G.sug.t.title)}</b>」`, `Free from <b>${fmt(G.sug.s)}</b> — room for “<b>${esc(G.sug.t.title)}</b>”`)}</span><button data-sug="1">${L('放进去', 'Fit it in')}</button></div>`;
  h0 += `<div class="stat" style="left:${RX + 10}px;top:${H - 26}px">${L(`还能用的空档 <b>${freeN}</b> 段 · 共 <b>${dur(freeLeft)}</b>`, `<b>${freeN}</b> free slot${freeN === 1 ? '' : 's'} left · <b>${dur(freeLeft)}</b> in total`)}</div>`;
  h0 += `<div class="dropzone" style="left:${RX - 6}px;width:${RW + 6}px;top:30px;height:${H - 40}px">${L('松手 · 放回待办', 'Drop to unschedule')}</div>`;
  layers[0].innerHTML = h0;
  // 第一次打开：滚到「现在」往前 3 小时；之后保持用户滚到的位置
  if (dsGoal === null) dsGoal = clamp(yD(isT ? NOWH - 3 : (busy.length ? busy[0][0] : 9) - 1) - DTOP, 0, DMAX); else dsGoal = clamp(dsGoal, 0, DMAX);
  DSM.set(clamp(DSM.id ? DSM.x : dsGoal, 0, DMAX));
  tsGoal = clamp(tsGoal, 0, G.TMAX); TSM.set(tsGoal);
  tsGoal2 = clamp(tsGoal2, 0, G.LS[1]?.max || 0); TSM2.set(tsGoal2);

  // —— 周 ——
  let h1 = tInW ? `<div class="colbg" style="left:${GX + todayWd * cw}px;width:${cw}px;top:0;bottom:0"></div>` : '';
  for (const [h, t] of PERS) h1 += `<div class="per" style="left:0;width:${GX - 8}px;top:${yW(h) + (h % 3 ? -7 : 8)}px">${t}</div>`;
  for (let h = T0; h <= T1; h += 3) h1 += `<div class="hl${h === 12 ? ' noon' : ''}" style="left:${GX}px;right:0;top:${yW(h)}px"></div><div class="lab r" style="left:0;width:${GX - 8}px;top:${yW(h) - 7}px">${String(h).padStart(2, '0')}:00</div>`;
  for (let i = 0; i < 7; i++) {
    const d = addD(WEEK0, i), t = same(d, TODAY), f = same(d, FOC);
    if (i) h1 += `<div class="vl" style="left:${GX + i * cw}px;top:${WTOP}px;bottom:0"></div>`;
    h1 += `<div class="ch go wk hit${t ? ' today' : ''}${f ? ' foc' : ''}" style="left:${GX + i * cw + 2}px;width:${cw - 4}px;top:1px;height:${WTOP - 3}px" data-day="${+d}" data-tip="${L(`看 ${mdw(d)} 这一天`, `Open ${mdw(d)}`)}"><b>${d.getDate()}</b>${wdn(i)}</div>`;
  }
  if (tInW) h1 += `<div class="nowh" style="left:${GX + todayWd * cw + 2}px;width:${cw - 4}px;top:${yW(NOWH)}px"></div>`;
  layers[1].innerHTML = h1;

  // —— 月 ——
  let h2 = '';
  for (let c = 0; c < 7; c++) h2 += `<div class="lab" style="left:${c * cellW + 10}px;top:4px">${wdn(c)}</div>`;
  for (let i = 0; i < ROWS * 7; i++) {
    const d = addD(GRID0, i), x = (i % 7) * cellW, y = MH + Math.floor(i / 7) * cellH;
    const list = TL.filter((e) => same(e.date, d)).sort((a, b) => (a.s ?? a.dueH) - (b.s ?? b.dueH));
    const cls = ['cell hit go', d.getMonth() !== M && 'out', wdOf(d) > 4 && 'we', same(d, TODAY) && 'today', same(d, FOC) && 'foc'].filter(Boolean).join(' ');
    const tip = `${mdw(d)}\n` + (list.length ? list.map((e) => `${fmt(e.s ?? e.dueH)}  ${e.isDue ? L('截止 · ', 'Due · ') : ''}${e.title}`).join('\n') : L('没有安排', 'Nothing planned'));
    h2 += `<div class="${cls}" style="left:${x}px;top:${y}px;width:${cellW}px;height:${cellH}px" data-tip="${esc(tip)}" data-day="${+d}"><span class="n">${d.getDate()}</span></div>`;
  }
  layers[2].innerHTML = h2;

  // —— 年 ——
  const yKey = [Y, M, W, H, +TODAY, DATAV].join('|');
  let h3 = '';
  const maxH = Math.max(...YEAR.map((x) => x.h)), A = [.05, .13, .24, .4, .62];
  const mon = Array.from({ length: 12 }, (_, m) => `<div class="mblk" style="left:${(m % 6) * bw - 4}px;top:${Math.floor(m / 6) * bh - 4}px;width:${bw - 10}px;height:${bh - 4}px" data-mon="${m}"></div>`
    + `<div class="mlab${m === M ? ' cur' : ''}" style="left:${(m % 6) * bw + 4}px;top:${Math.floor(m / 6) * bh + 2}px" data-mon="${m}">${L(m + 1 + '月', MON_EN[m])}</div>`);
  for (const day of YEAR) {
    const p = dotXY(day.d), lvl = day.h === 0 ? 0 : 1 + Math.min(3, Math.floor(day.h / maxH * 4)), t = same(day.d, TODAY), go = true;
    mon[day.d.getMonth()] += `<div class="dot hit${day.due ? ' due' : ''}${t ? ' today' : ''}${go ? ' go' : ''}" style="left:${p.x}px;top:${p.y}px;width:${ds}px;height:${ds}px;background:rgba(var(--ink-rgb),${A[lvl]})" data-tip="${mdw(day.d)}\n${day.n ? day.n + L(' 件 · ', ' events · ') + dur(day.h) : L('空闲', 'Free')}${day.due ? L(' · 考试 / 重要截止', ' · exam / key deadline') : ''}" data-mon="${day.d.getMonth()}" data-d="${day.d.getDate()}"></div>`;
  }
  // 每个月一块（铺满整层、以这个月的中心为变换原点），换年动画只动这 12 块
  h3 += mon.map((x, m) => `<div class="ym" data-mon="${m}" style="transform-origin:${(m % 6) * bw + bw / 2}px ${Math.floor(m / 6) * bh + bh / 2}px">${x}</div>`).join('');
  h3 += `<div class="legend">${L('少', 'Less')}${A.map((a) => `<i style="background:rgba(var(--ink-rgb),${a})"></i>`).join('')}${L('多', 'More')}<span style="width:10px"></span><i style="box-shadow:0 0 0 1.25px var(--accent);background:none"></i>${L('有截止', 'Deadlines')}</div>`;
  if (layers[3]._k !== yKey) { layers[3]._k = yKey; layers[3].innerHTML = h3; }

  // —— 标题 ——
  const wkEv = TL.filter((e) => e.inWeek), wkDue = wkEv.filter((e) => e.isDue && !e.done).length;
  const perDay = [0, 1, 2, 3, 4, 5, 6].map((i) => wkEv.filter((e) => e.wd === i && !e.isDue).reduce((a, e) => a + e.e - e.s, 0));
  const moDue = TL.filter((e) => e.inMonth && e.isDue && e.date >= TODAY && !e.done).length;
  const doy = Math.round((TODAY - new Date(Y, 0, 1)) / DAY) + 1, ylen = YEAR.length, nx = G.next, S = '<span class="sep"></span>';
  const fItems = TL.filter((e) => e.foc && !e.isDue), fH = fItems.reduce((a, e) => a + e.e - e.s, 0);
  const rd = Math.round((FOC - TODAY) / DAY), rdTxt = rd === 0 ? '' : rd === 1 ? L('明天', 'Tomorrow') : rd === -1 ? L('昨天', 'Yesterday') : rd === 2 ? L('后天', 'In 2 days') : rd > 0 ? L(`${rd} 天后`, `In ${rd} days`) : L(`${-rd} 天前`, `${-rd} days ago`);
  const dayLine = !isT ? (fItems.length ? L(`${FOC < TODAY ? '那天' : '这天'}有 <b>${fItems.length}</b> 件安排${S}共 <b>${dur(fH)}</b>`, `<b>${fItems.length}</b> event${fItems.length > 1 ? 's' : ''}${S}<b>${dur(fH)}</b> in total`) : L('这天没有安排', 'Nothing planned'))
    : nx ? (nx.s <= NOWH ? L(`进行中 <b>${esc(nx.title)}</b>${S}还剩 <em>${dur(nx.e - NOWH)}</em>`, `Now <b>${esc(nx.title)}</b>${S}<em>${dur(nx.e - NOWH)}</em> left`)
                         : L(`下一件 <b>${esc(nx.title)}</b>${S}还有 <em>${dur(nx.s - NOWH)}</em>`, `Next <b>${esc(nx.title)}</b>${S}in <em>${dur(nx.s - NOWH)}</em>`) + (nx.place ? S + esc(nx.place) : ''))
    : L('今天没有安排了', 'Nothing else today');
  heads[0].innerHTML = `<div class="h1">${md(FOC)}<small>${wdn(focWd)}${rdTxt ? ' · ' + rdTxt : ''}</small></div><div class="h2">${dayLine}</div>`;
  const wkN = wkEv.filter((e) => !e.isDue).length, busiest = wdn(perDay.indexOf(Math.max(...perDay)));
  heads[1].innerHTML = `<div class="h1">${L(`第 ${isoWeek(FOC)} 周`, `Week ${isoWeek(FOC)}`)}<small>${md(WEEK0)} – ${md(addD(WEEK0, 6))}</small></div>
    <div class="h2">${L(`本周 <b>${wkN}</b> 件${S}<em>${wkDue}</em> 个截止没交${S}最忙 <b>${busiest}</b>`, `<b>${wkN}</b> events${S}<em>${wkDue}</em> due${S}busiest <b>${busiest}</b>`)}</div>`;
  const moLeft = new Date(Y, M + 1, 0).getDate() - TODAY.getDate(), moN = TL.filter((e) => e.inMonth && !e.isDue).length, moD = TL.filter((e) => e.inMonth && e.isDue).length;
  heads[2].innerHTML = `<div class="h1">${L(M + 1 + '月', MONF_EN[M])}<small>${Y}</small></div><div class="h2">${Y === TODAY.getFullYear() && M === TODAY.getMonth()
    ? L(`本月还剩 <b>${moLeft}</b> 天${S}<em>${moDue}</em> 个截止没到`, `<b>${moLeft}</b> days left${S}<em>${moDue}</em> deadlines ahead`)
    : L(`这个月 <b>${moN}</b> 件安排${S}<em>${moD}</em> 个截止`, `<b>${moN}</b> events${S}<em>${moD}</em> deadlines`)}</div>`;
  const TY = TODAY.getFullYear(), yN = YEAR.reduce((a, x) => a + x.n, 0), yDue = ITEMS.filter((it) => it.date && it.date.getFullYear() === Y && it.s === null && it.dueH !== null).length;
  const ynav = `<span class="ynav"><button data-yr="-1"${Y <= TY ? ' disabled' : ''} title="${L('今年', 'This year')}">‹</button><button data-yr="1"${Y >= TY + 1 ? ' disabled' : ''} title="${L('明年', 'Next year')}">›</button></span>`;
  heads[3].innerHTML = `<div class="h1">${Y}${Y === TY + 1 ? `<small>${L('明年', 'Next year')}</small>` : ''}${ynav}</div><div class="h2">${Y === TY
    ? L(`今年已过 <b>${Math.round(doy / ylen * 100)}%</b>${S}还剩 <em>${ylen - doy}</em> 天`, `<b>${Math.round(doy / ylen * 100)}%</b> of the year gone${S}<em>${ylen - doy}</em> days left`)
    : L(`已排 <b>${yN}</b> 件${S}<em>${yDue}</em> 个截止${S}离开始还有 <b>${Math.round((new Date(Y, 0, 1) - TODAY) / DAY)}</b> 天`, `<b>${yN}</b> planned${S}<em>${yDue}</em> due${S}starts in <b>${Math.round((new Date(Y, 0, 1) - TODAY) / DAY)}</b> days`)}</div>`;
  $('#tdy').classList.toggle('on', !isT || Math.round(Z.x) !== 0);
  for (const el of EL) { el._lv = el._sm = el._bar = el._xs = el._nm = undefined; }
  render(Z.x);
}

// ---------- 渲染：z 连续（0 日 · 1 周 · 2 月 · 3 年） ----------
const segInd = $('#seg .ind'), segBtns = $$('#seg button');
function render(z) {
  z = clamp(z, 0, 3);
  { const on = !same(FOC, TODAY) || Math.round(z) !== 0, b = $('#tdy'); if (b.classList.contains('on') !== on) b.classList.toggle('on', on); }
  const a = Math.min(2, Math.floor(z)), t = z - a, A = LV[a], B = LV[a + 1];
  // 切换途中不换样式（换样式是一下子的，会闪），只让文字按块的大小连续淡出 / 淡入；停稳了再换
  const settled = Math.abs(z - Math.round(z)) < .02, live = Math.abs(z - Math.round(z)) < .05 && z < 1.5;
  for (let i = 0; i < EL.length; i++) {
    const p = A[i], q = B[i], el = EL[i]; if (!p) continue;
    const L = (k) => p[k] + (q[k] - p[k]) * t, o = L('o');
    if (o < 0.01) { if (!el._h) { el.style.visibility = 'hidden'; el._h = 1; } continue; }
    if (el._h) { el.style.visibility = ''; el._h = 0; }
    const w = L('w'), h = L('h'), py = p.y - (a === 0 && p.sc ? DSM.x : 0), y = py + (q.y - py) * t;
    setS(el, 'transform', `translate3d(${L('x').toFixed(1)}px,${y.toFixed(1)}px,0)`);
    setS(el, 'width', w.toFixed(1) + 'px'); setS(el, 'height', h.toFixed(1) + 'px');
    setS(el, 'borderRadius', Math.min(L('r'), h / 2).toFixed(1) + 'px');
    setS(el, 'opacity', o.toFixed(3));
    const tf = settled ? 1 : +(clamp((h - 12) / 14, 0, 1) * clamp((w - 36) / 40, 0, 1)).toFixed(2);
    const tm = settled ? 1 : +(clamp((h - 32) / 12, 0, 1) * clamp((w - 80) / 30, 0, 1)).toFixed(2);
    if (el._tf !== tf) { el._tf = tf; el.style.setProperty('--tf', tf); }
    if (el._tm !== tm) { el._tm = tm; el.style.setProperty('--tm', tm); }
    const bar = h < 12;   // 变成细条时文字早就淡没了，这个可以随时换（底色有过渡）
    if (el._bar !== bar) { el._bar = bar; el.classList.toggle('bar', bar); }
    if (settled || el._lv === undefined) {
      const lv = !settled ? 0 : h >= 40 && w >= 56 ? 2 : h >= 14 && w >= 240 ? 3 : h >= 14 && w >= 40 ? 1 : 0;
      const sm = h < 30, xs = h < 20;
      if (el._lv !== lv) { el._lv = lv; el.classList.remove('l1', 'l2', 'l3'); if (lv) el.classList.add('l' + lv); }
      if (el._sm !== sm) { el._sm = sm; el.classList.toggle('sm', sm); }
      if (el._xs !== xs) { el._xs = xs; el.classList.toggle('xs', xs); }
      const nm = w < 90; if (el._nm !== nm) { el._nm = nm; el.classList.toggle('nm', nm); }   // 太窄：不写时间，留给标题
    }
    setS(el, 'pointerEvents', live ? 'auto' : 'none');
  }
  layers.forEach((Ly, k) => {
    const wgt = clamp(1 - Math.abs(z - k) * 1.6, 0, 1);
    setS(Ly, 'opacity', wgt.toFixed(3));   // 不再切 visibility：各层只在打开时绘制一次，之后切换不用重新绘制
    setS(Ly, 'transform', `scale(${(1 + (k - z) * .03).toFixed(4)})`);
    const act = Math.abs(z - k) < .2; if (Ly._act !== act) { Ly._act = act; Ly.classList.toggle('active', act); }
  });
  heads.forEach((hd, k) => { const wgt = clamp(1 - Math.abs(z - k) * 1.8, 0, 1); setS(hd, 'opacity', wgt.toFixed(3)); setS(hd, 'visibility', wgt < .01 ? 'hidden' : ''); setS(hd, 'transform', `translateY(${((k - z) * 12).toFixed(1)}px)`); });
  segInd.style.transform = `translateX(${z * (EN ? 54 : 42)}px)`;
  const r = Math.round(z); segBtns.forEach((b, k) => b.classList.toggle('on', k === r));
}
// 只在值真的变了的时候写样式，减少浏览器重算
function setS(el, k, v) { const c = el._s || (el._s = {}); if (c[k] !== v) { c[k] = v; el.style[k] = v; } }

// ---------- 日视图上下滚动 ----------
let dsGoal = null;
function applyDS(x) {
  const sc = layers[0].querySelector('.dscr'); if (sc) sc.style.transform = `translate3d(0,${-x.toFixed(1)}px,0)`;
  if (Math.abs(Z.x) < 1e-3) {      // 停在日视图：只挪今天的块，不全量重绘
    for (let i = 0; i < EL.length; i++) { const p = LV[0][i]; if (p && p.sc) setS(EL[i], 'transform', `translate3d(${p.x.toFixed(1)}px,${(p.y - x).toFixed(1)}px,0)`); }
  } else render(Z.x);
}
const DSM = new Motion(0, applyDS);
// 待办列表滚动
// 两块：0 = 当天待办，1 = 全部截止；各滚各的
let tsGoal = 0, tsGoal2 = 0;
function applyTS(k, x) {
  const clip = layers[0].querySelector(`.tdclip[data-k="${k}"]`), g = G.LS?.[k]; if (!clip || !g) return;
  clip.firstChild.style.transform = `translate3d(0,${-x.toFixed(1)}px,0)`;
  const m = g.max;
  clip.style.setProperty('--ft', (m && x > 1 ? Math.min(28, x) : 0) + 'px');
  clip.style.setProperty('--fb', (m && x < m - 1 ? Math.min(28, m - x) : 0) + 'px');
  const bar = clip.lastChild;
  if (m > 0) { const th = Math.max(24, g.h * g.h / g.inH), y = (g.h - th) * (x / m);
    bar.style.cssText = `right:2px;top:${y.toFixed(1)}px;height:${th.toFixed(1)}px`; }
  bar.classList.toggle('on', m > 0);
}
const TSM = new Motion(0, (x) => applyTS(0, x)), TSM2 = new Motion(0, (x) => applyTS(1, x));

// 只有当前层的 .hit 元素能点
const st = document.createElement('style'); st.textContent = '.layer:not(.active) .hit { pointer-events: none !important; }'; document.head.appendChild(st);

var Z = new Motion(0, render);
let zGoal = 0;
const zoomTo = (k) => { zGoal = clamp(Math.round(k), 0, 3); Z.spring(zGoal, { k: 200, c: 27 }); };
segBtns.forEach((b) => b.addEventListener('click', () => zoomTo(+b.dataset.k)));

// 滚轮：不管鼠标还是触控板，都是「改目标值 → 弹簧追过去」，不会闪
let snapT = 0, notchAt = 0, yAcc = 0, yAccT = 0;
stage.addEventListener('wheel', (e) => {
  e.preventDefault();
  if (!open) return;
  const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
  if (zGoal === 0 && Math.abs(Z.x) < .05 && !e.ctrlKey && stageXY(e).x < G.DX1 + 24) {
    hidePop(); tip.classList.remove('on');
    dsGoal = clamp(dsGoal + d * .9, 0, G.DMAX);
    DSM.spring(dsGoal, { k: 320, c: 38 });
    return;
  }
  if (zGoal === 0 && Math.abs(Z.x) < .05 && !e.ctrlKey) {
    const p = stageXY(e), k = (G.LS || []).findIndex((g) => g.max > 0 && p.x >= g.x0 && p.x < g.x1 && p.y >= g.top && p.y <= g.top + g.h);
    if (k >= 0) {
      tip.classList.remove('on');
      if (k) { tsGoal2 = clamp(tsGoal2 + d * .9, 0, G.LS[1].max); TSM2.spring(tsGoal2, { k: 320, c: 38 }); }
      else { tsGoal = clamp(tsGoal + d * .9, 0, G.TMAX); TSM.spring(tsGoal, { k: 320, c: 38 }); }
      return;
    }
  }
  // 年视图里继续往下滚 = 翻到明年；在明年往上滚 = 回到今年（再往上才是缩回月）
  if (zGoal === 3 && Math.abs(Z.x - 3) < .05 && !e.ctrlKey && d) {
    const TY = TODAY.getFullYear(), dir = Math.sign(d);
    if ((dir > 0 && Y < TY + 1) || (dir < 0 && Y > TY)) {
      if (Math.abs(d) >= 45) { yearFlip(dir); return; }
      yAcc += d; clearTimeout(yAccT); yAccT = setTimeout(() => (yAcc = 0), 220);
      if (Math.abs(yAcc) > 150) { yAcc = 0; yearFlip(dir); }
      return;
    }
  }
  if (!e.ctrlKey && Math.abs(d) >= 45) {                    // 鼠标滚轮一格
    const now = performance.now(); if (now - notchAt < 120) return; notchAt = now;
    zoomTo(zGoal + Math.sign(d));
  } else {                                                   // 触控板 / 捏合：跟手
    zGoal = clamp(zGoal + d * (e.ctrlKey ? .012 : .006), 0, 3);
    Z.spring(zGoal, { k: 420, c: 42 });
    clearTimeout(snapT); snapT = setTimeout(() => zoomTo(zGoal), 130);
  }
}, { passive: false });

// ---------- 勾选、跳转、建议 ----------
// 待办列表重新排（勾掉的沉底、改了重要程度的上浮）：每行从原来的位置滑到新位置
function reorderTodos() {
  const old = new Map($$('.tdclip .td').map((el) => [el.dataset.id, parseFloat(el.style.top)]));
  rebuild();
  for (const el of $$('.tdclip .td')) {
    const o = old.get(el.dataset.id), dy = o - parseFloat(el.style.top);
    if (o !== undefined && Math.abs(dy) > .5) anim(el, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.22,1,.36,1)' });
  }
}
function toggleDone(id) {
  const it = ITEMS.find((x) => x.id === id); if (!it) return;
  it.done = !it.done;
  persist();
  for (const el of $$(`[data-id="${id}"]`)) {
    el.classList.toggle('done', it.done);
    const ck = el.querySelector('.ck'); if (ck) anim(ck, [{ transform: 'scale(.7)' }, { transform: 'scale(1)' }], { duration: POP.duration, easing: POP.easing });
  }
  const n = $$('.tdclip[data-k="0"] .td').length, dn = $$('.tdclip[data-k="0"] .td.done').length;
  const c = $('#tdcount'); if (c) c.textContent = L(`已完成 ${dn} / ${n}`, `${dn} / ${n} done`);
  clearTimeout(toggleDone.t); toggleDone.t = setTimeout(reorderTodos, 420);
  log(it.done ? L(`勾掉了「${it.title}」`, `Checked off “${it.title}”`) : L(`取消勾选「${it.title}」`, `Unchecked “${it.title}”`));
}
$('#panel').addEventListener('click', (e) => {
  const ck = e.target.closest('.ck');
  if (ck) { e.stopPropagation(); toggleDone(+ck.closest('[data-id]').dataset.id); return; }
  const sg = e.target.closest('[data-sug]');
  if (sg && G.sug) { const { t, s, e: en } = G.sug; schedule(t, FOC, s, en); return; }
  const yb = e.target.closest('[data-yr]');
  if (yb) { yearFlip(+yb.dataset.yr); return; }
  const g = e.target.closest('[data-go]');
  if (g && stage.contains(g)) { zoomTo(+g.dataset.go); return; }
  const dd = e.target.closest('[data-day]');
  if (dd && stage.contains(dd)) { goDay(new Date(+dd.dataset.day)); return; }
  const mm = e.target.closest('[data-mon]');
  if (mm && stage.contains(mm)) { goMonth(+mm.dataset.mon); return; }
  const st = e.target.closest('.tstars [data-star]');
  if (st) { const it = ITEMS.find((t) => t.id === +st.closest('[data-id]').dataset.id); if (it) setStars(it, +st.dataset.star); return; }
  const x = e.target.closest('[data-tdx]');
  if (x) { delItem(ITEMS.find((t) => t.id === +x.closest('[data-id]').dataset.id)); return; }
  const ev = e.target.closest('.ev, .tdclip .td');
  if (ev && performance.now() - draggedAt > 250) openPop(ev);
});
function delItem(it) {
  if (!it) return;
  if (popId === it.id) hidePop();
  const el = $(`.ev[data-id="${it.id}"], .tdclip .td[data-id="${it.id}"]`);
  const fin = () => { ITEMS = ITEMS.filter((x) => x !== it); reorderTodos(); log(L(`删除了「${it.title}」`, `Deleted “${it.title}”`)); };
  const a = el && anim(el, [{ opacity: 1, scale: 1 }, { opacity: 0, scale: .92 }], { duration: 200, easing: 'ease-in', fill: 'forwards' });
  a ? a.finished.then(fin, fin) : fin();
}

// 换一天看：周 / 月里点某天 → 那天的日视图；年里点某月 → 那个月
function refocus(d) { tip.classList.remove('on'); if (same(d, FOC)) return; hidePop(); hideHov(); setFocus(d); dsGoal = null; tsGoal = 0; rebuild(); }
function goDay(d) { refocus(d); zoomTo(0); log(L(`看 ${dname(d)}`, `Viewing ${dname(d)}`)); }
function goMonth(m) { const t = m === TODAY.getMonth() && Y === TODAY.getFullYear(); refocus(t ? TODAY : new Date(Y, m, 1)); zoomTo(2); log(L(`看 ${m + 1} 月`, `Viewing ${MONF_EN[m]}`)); }
// 换日子时的过渡：旧内容往一边滑走淡出，新内容从另一边滑进来（往后看 → 向左走；往前看 → 向右走）
let sliding = null;
function slideFocus(d, after) {
  if (same(d, FOC)) { after && after(); return; }
  const dir = d0(d) > FOC ? 1 : -1, hd = heads[Math.round(Z.x)], els = [stage, hd];
  if (sliding) sliding.forEach((a) => a.cancel());
  const out = els.map((el) => anim(el, [{ translate: '0 0', opacity: 1 }, { translate: `${-dir * 26}px 0`, opacity: 0 }], { duration: 150, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' }));
  sliding = out.filter(Boolean);
  const swap = () => {
    refocus(d); after && after();
    sliding.forEach((a) => a.cancel());
    sliding = els.map((el) => anim(el, [{ translate: `${dir * 26}px 0`, opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: SLIDE.duration, easing: SLIDE.easing })).filter(Boolean);
    Promise.all(sliding.map((a) => a.finished)).then(() => { sliding = null; }, () => {});
  };
  out[0] ? out[0].finished.then(swap, () => {}) : swap();
}
const SLIDE = springEase(260, 30);

// 换年（今年 ⇄ 明年）：不是整页平移。旧的一年按月份斜着一波一波沉下去、缩小、虚化；
// 新的一年从另一角开始，一个月一个月浮上来，每个月里的日子再按日期先后点亮；年份数字像翻页一样滚过去
const YIN = springEase(230, 24);
let yearBusy = 0;
function yearFlip(dir) {
  const TY = TODAY.getFullYear(), ny = Y + dir;
  if (ny < TY || ny > TY + 1 || performance.now() < yearBusy) return false;
  yearBusy = performance.now() + 380;
  const lay = layers[3], ghost = lay.cloneNode(true);
  ghost.removeAttribute('data-k'); ghost.classList.remove('active'); ghost.style.pointerEvents = 'none';
  lay.after(ghost);
  const ord = (m) => { const c = m % 6, r = Math.floor(m / 6); return dir > 0 ? c + r * 1.5 : (5 - c) + (1 - r) * 1.5; };
  // 旧的一年：每个月整块沉下去、缩小、淡掉
  for (const el of ghost.children) {
    const m = +el.dataset.mon; const o = isFinite(m) ? ord(m) : 3;
    anim(el, [{ opacity: 1, transform: 'translateY(0) scale(1)' }, { opacity: 0, transform: `translateY(${-dir * 12}px) scale(.82)` }],
      { duration: 220, delay: o * 18, easing: 'cubic-bezier(.4,0,.9,.4)', fill: 'forwards' });
  }
  setTimeout(() => ghost.remove(), 520 * SLOW);
  // 年份标题：旧的往上翻走，新的从下面翻上来
  const h = heads[3], hOut = h.cloneNode(true);
  hOut.style.cssText += ';position:absolute;pointer-events:none;inset:auto;left:' + h.offsetLeft + 'px;top:' + h.offsetTop + 'px;width:' + h.offsetWidth + 'px';
  h.after(hOut);
  anim(hOut, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${-dir * 14}px) rotateX(${dir * 50}deg)` }],
    { duration: 220, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' })?.finished.then(() => hOut.remove(), () => hOut.remove()) ?? hOut.remove();
  refocus(ny === TY ? TODAY : new Date(ny, 0, 1));
  log(L(`看 ${ny} 年`, `Viewing ${ny}`));
  anim(h, [{ opacity: 0, transform: `translateY(${dir * 16}px) rotateX(${-dir * 50}deg)` }, { opacity: 1, transform: 'none' }],
    { duration: YIN.duration, easing: YIN.easing, delay: 70, fill: 'backwards' });
  // 新的一年：浮上来
  for (const el of lay.children) {
    const m = +el.dataset.mon; const o = isFinite(m) ? ord(m) : 7;
    anim(el, [{ opacity: 0, transform: `translateY(${dir * 16}px) scale(.7)` }, { opacity: 1, transform: 'none' }],
      { duration: YIN.duration, easing: YIN.easing, delay: 80 + o * 30, fill: 'backwards' });
  }
  return true;
}
// 回到今天：不管在哪一层（明年的年视图也一样），都一路「钻」回今天的日视图。
// 明年 → 先把年份翻回今年；然后沿着 年 → 月 → 周 → 日 的缩放轴一口气缩进去（稍慢的弹簧，看得见经过的每一层）；
// 落地时「现在」那条线从左往右扫一下、今天的日期弹一下
let homing = false;
// 去到某一天的日视图（回到今天、新加了别的日子的事都走这里）：
// 在日视图看别的日子 → 先拉远（同一周 → 周、同一年 → 月、跨年 → 年），在高处换到那天，再一路缩回来；
// 已经在周 / 月 / 年视图 → 直接缩进那天。每层约 0.2 秒，两头缓、中间快，看得见经过的每一层
function travelTo(d, land) {
  if (homing) return;
  d = d0(d);
  const lv = Math.round(Z.x);
  homing = true;
  setTimeout(() => { homing = false; }, 2800 * SLOW);
  const ease = (t) => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const down = (from) => { refocus(d); zGoal = 0; Z.tween(0, 215 + from * 215, ease, () => { homing = false; land && land(); }); };
  const fromTop = (top) => { if (top === 3 && Y !== d.getFullYear()) { yearFlip(d.getFullYear() - Y); setTimeout(() => down(top), 270 * SLOW); } else down(top); };
  if (lv === 0) {
    if (same(FOC, d)) { homing = false; land && land(); return; }
    const top = same(monday(FOC), monday(d)) ? 1 : FOC.getFullYear() === d.getFullYear() ? 2 : 3;
    Z.tween(top, 165 + top * 105, (t) => 1 - Math.pow(1 - t, 3), () => fromTop(top));
    return;
  }
  fromTop(lv);
}
function goToday() { log(L('回到今天', 'Back to today')); travelTo(TODAY, () => { revealH(NOWH); landPulse(); }); }
// 新加的事落地：滚到它那个钟点，它自己弹一下、外面一圈光晕散开
function landOn(it) {
  const h = it.s ?? it.dueH;
  if (h != null) revealH(h);
  setTimeout(() => {
    const el = EL[TL.indexOf(it)] || $(`.td[data-id="${it.id}"]`); if (!el) return;
    anim(el, [{ scale: .82, opacity: 0 }, { scale: 1, opacity: 1 }], { duration: POP.duration, easing: POP.easing });
    const r = el.getBoundingClientRect(), ring = document.createElement('div');
    ring.style.cssText = `position:fixed;z-index:40;pointer-events:none;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border-radius:12px;box-shadow:0 0 0 2px var(--accent)`;
    document.body.appendChild(ring);
    const a = anim(ring, [{ opacity: .9, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.08)' }], { duration: 750, easing: 'cubic-bezier(.2,.8,.3,1)' });
    a ? a.finished.then(() => ring.remove(), () => ring.remove()) : ring.remove();
  }, 160 * SLOW);
}
function landPulse() {
  const hd = heads[0];
  anim(hd, [{ transform: 'translateY(6px) scale(.96)', opacity: .4, filter: 'blur(2px)' }, { transform: 'none', opacity: 1, filter: 'blur(0)' }], { duration: POP.duration, easing: POP.easing });
  const ln = $('.layer[data-k="0"] .nowh') || $('.nowh');
  if (ln) {
    anim(ln, [{ clipPath: 'inset(-6px 100% -6px 0)' }, { clipPath: 'inset(-6px 0 -6px 0)' }], { duration: 520, easing: 'cubic-bezier(.2,.9,.25,1)' });
    const r = ln.getBoundingClientRect(), dot = document.createElement('div');
    dot.style.cssText = `position:fixed;z-index:40;pointer-events:none;left:${r.left - 7}px;top:${r.top + r.height / 2 - 7}px;width:14px;height:14px;border-radius:50%;background:var(--accent)`;
    document.body.appendChild(dot);
    const a = anim(dot, [{ transform: 'scale(.4)', opacity: .9 }, { transform: 'scale(3.2)', opacity: 0 }], { duration: 700, easing: 'cubic-bezier(.2,.8,.3,1)' });
    a ? a.finished.then(() => dot.remove(), () => dot.remove()) : dot.remove();
  }
}
$('#tdy').addEventListener('click', goToday);

// 把待办排进时间轴
function schedule(it, date, s, e, from) {
  const before = snapIt(it);
  it.date = date; it.s = s; it.e = e;
  rebuild();
  if (it.ser) askSeries(it, before);
  const el = EL[TL.indexOf(it)];
  if (el) {
    el.classList.add('pop');
    const fr = from ? [{ translate: `${from.dx}px ${from.dy}px`, scale: from.sc || 1 }] : [{ scale: .85, opacity: 0 }];
    anim(el, [...fr, { translate: '0 0', scale: 1, opacity: 1 }], { duration: POP.duration, easing: POP.easing }).finished?.then(() => el.classList.remove('pop'));
  }
  log(L(`「${it.title}」排到了 ${dname(date)} ${fmt(s)}–${fmt(e)}`, `“${it.title}” → ${dname(date)} ${fmt(s)}–${fmt(e)}`));
}

// ---------- 拖：待办 → 时间轴；空白处划一段时间 ----------
const snap = (h) => Math.round(h * 4) / 4;
function stageXY(e) { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
function timeAt(y, top) { return T0 + (y - top) / (G.H - top - 8) * (T1 - T0); }
function slotAt(p) {   // 鼠标下面是哪一天的哪一列
  const lv = Math.round(Z.x); if (Math.abs(Z.x - lv) > .05) return null;
  if (lv === 0 && p.x >= G.GX && p.x <= G.DX1 && p.y >= 0 && p.y <= G.H) { const tAt = (y) => (y + DSM.x - G.DTOP) / G.PXH;
    return { date: FOC, h: tAt(p.y), tAt, x: G.GX + 2, w: G.DX1 - G.GX - 4, y: (h) => G.yD(h) - DSM.x }; }
  if (lv === 1 && p.x >= G.GX && p.y >= G.WTOP && p.y <= G.H) { const i = clamp(Math.floor((p.x - G.GX) / G.cw), 0, 6), tAt = (y) => (y - G.WTOP) / (G.H - G.WTOP - 8) * 24;
    return { date: addD(WEEK0, i), h: tAt(p.y), tAt, x: G.GX + i * G.cw + 3, w: G.cw - 6, y: G.yW }; }
  return null;
}
let ghost = null;
// 影子块：名字 + 时间；左边刻度上用橙色标出开始和结束
let gts = null;
function showGhost(sl, s, e, title) {
  if (!ghost) { ghost = document.createElement('div'); ghost.className = 'ghost'; stage.appendChild(ghost);
    gts = [0, 1].map(() => { const g = document.createElement('div'); g.className = 'gt'; stage.appendChild(g); return g; });
    anim(ghost, [{ opacity: 0, scale: .96 }, { opacity: 1, scale: 1 }], { duration: 200, easing: 'ease-out' }); }
  hideHov();
  const pt = e <= s, top = sl.y(s), h = Math.max(18, sl.y(e) - top - 1), tm = pt ? fmt(s) + L(' · 时刻', '') : `${fmt(s)}–${fmt(e)}`;
  ghost.style.left = sl.x + 'px'; ghost.style.width = sl.w + 'px';
  ghost.style.top = top + 'px'; ghost.style.height = h + 'px';
  const thin = h < 38, key = `${title}|${tm}|${thin}`;
  if (ghost._k !== key) { ghost._k = key; ghost.classList.toggle('thin', thin);
    const dd = pt ? '' : '　' + dur(e - s); ghost.innerHTML = title ? `<b>${esc(title)}</b><span>${tm}${dd}</span>` : `<span>${tm}${dd}</span>`; }
  // 刻度上的两个时间；太近时只留开始
  const gx = G.GX - 6;
  [[s, top], [e, top + h + 1]].forEach(([v, y], i) => { const g = gts[i]; g.textContent = fmt(v);
    g.style.top = y + 'px'; g.style.right = (stage.clientWidth - gx) + 'px'; g.style.display = i && h < 26 ? 'none' : ''; });
  dimLabs(h < 26 ? [top] : [top, top + h + 1]);
}
function dropGhost() {
  if (!ghost) return; const g = ghost, t = gts; ghost = gts = null;
  t.forEach((x) => x.remove()); dimLabs([]);
  const a = anim(g, [{ opacity: 1 }, { opacity: 0 }], { duration: 160 }); a ? a.finished.then(() => g.remove()) : g.remove();
}

// 悬停在空白时间轴上：一条细线 + 左边刻度显示具体时间（5 分钟一档）
const hov = document.createElement('div'); hov.className = 'hov'; hov.innerHTML = '<i></i><b></b>'; stage.appendChild(hov);
const hovLine = hov.firstChild, hovLab = hov.lastChild;
function hideHov() { if (hov.classList.contains('on')) { hov.classList.remove('on'); if (!ghost) dimLabs([]); } }
// 时间小标签盖到整点刻度时，把那个刻度先藏起来
function dimLabs(ys) {
  const lv = Math.round(Z.x); if (lv > 1) return;
  for (const l of layers[lv].querySelectorAll('.lab.r')) {
    const h = parseInt(l.textContent, 10), y = lv === 0 ? G.yD(h) - DSM.x : G.yW(h);
    const d = ys.some((v) => Math.abs(v - y) < 15);
    if (l._dim !== d) { l._dim = d; l.style.opacity = d ? '0' : ''; }
  }
}
function showHov(e) {
  if (!open || ghost || dragging || qaState || popId !== null || $('.dragpill') || e.target.closest('.ev, .td, .sug, .ch, button, #pop, #qa')) return hideHov();
  const sl = slotAt(stageXY(e)); if (!sl) return hideHov();
  const h = clamp(Math.round(sl.h * 12) / 12, T0, T1), y = sl.y(h);
  if (y < 2 || y > G.H - 2) return hideHov();
  hov.style.top = y + 'px';
  hovLine.style.left = sl.x + 'px'; hovLine.style.width = sl.w + 'px';
  hovLab.textContent = fmt(h); hovLab.style.right = (stage.clientWidth - G.GX + 6) + 'px';
  hov.classList.add('on'); dimLabs([y]);
}
stage.addEventListener('mousemove', showHov);
stage.addEventListener('mouseleave', hideHov);
stage.addEventListener('wheel', hideHov, { passive: true });

stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !open) return;
  if (qaState) { closeQA(); log(L('点了别处 → 取消新建', 'Clicked elsewhere → cancelled')); return; }
  const td = e.target.closest('.td');
  if (e.target.closest('.ck, button, .sug')) return;
  if (td) return dragTodo(e, td);
  const evEl = e.target.closest('.ev');
  if (evEl) return dragEv(e, evEl);
  if (e.target.closest('[data-go], [data-day], [data-mon]')) return;
  const sl = slotAt(stageXY(e)); if (!sl) return;
  // 划一段时间
  e.preventDefault(); stage.setPointerCapture(e.pointerId);
  const h0 = clamp(Math.floor(sl.h * 4) / 4, T0, T1 - .25); let range = [h0, h0];   // 只点一下 = 一个时刻；往下拖 = 一段日程
  showGhost(sl, ...range);
  let moved = false;
  const mv = (ev) => { const h = clamp(snap(sl.tAt(stageXY(ev).y)), T0, T1);
    if (Math.abs(h - h0) >= .25) moved = true;
    if (moved) range = h >= h0 ? [h0, Math.max(h0 + .25, h)] : [h, h0 + .25];
    showGhost(sl, ...range); };
  const up = () => { stage.removeEventListener('pointermove', mv); stage.removeEventListener('pointerup', up);
    openQA({ fixed: { date: sl.date, s: range[0], e: range[1] } }); };
  stage.addEventListener('pointermove', mv); stage.addEventListener('pointerup', up);
});

function dragTodo(e, td) {
  const it = ITEMS.find((x) => x.id === +td.dataset.id); if (!it || it.done) return;
  e.preventDefault();
  const sx = e.clientX, sy = e.clientY; let pill = null, slot = null, range = null;
  const est = it.isDue ? 1 : it.est || (it.s !== null ? it.e - it.s : .5);
  const mv = (ev) => {
    if (!pill) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
      pill = document.createElement('div'); pill.className = 'dragpill'; pill.textContent = it.title; document.body.appendChild(pill);
      td.classList.add('lifted'); anim(pill, [{ scale: .9, opacity: .5 }, { scale: 1, opacity: 1 }], { duration: POP.duration, easing: POP.easing }); }
    pill.style.left = ev.clientX + 12 + 'px'; pill.style.top = ev.clientY - 16 + 'px';
    slot = slotAt(stageXY(ev));
    if (slot) { const s = clamp(snap(slot.h - est / 2), T0, T1 - est); range = [s, s + est]; showGhost(slot, s, s + est, it.title); pill.style.visibility = 'hidden'; }
    else { range = null; dropGhost(); pill.style.visibility = ''; }
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    td.classList.remove('lifted');
    if (!pill) return;
    draggedAt = performance.now();
    const pr = pill.getBoundingClientRect(); pill.remove();
    if (slot && range) {
      const gr = ghost.getBoundingClientRect(); dropGhost();
      if (it.isDue) { it.dueH = null; }
      schedule(it, slot.date, range[0], range[1], { dx: 0, dy: 0 });
    } else log(L('没放到时间轴上，取消', 'Not dropped on the timeline → cancelled'));
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

// ---------- 快速加入：一句话识别（全部在本地） ----------
const CN = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const cnum = (s) => { if (/^\d+(\.\d+)?$/.test(s)) return +s; s = s.replace(/^[零〇](?=.)/, ''); if (s === '十') return 10; if (s[0] === '十') return 10 + (CN[s[1]] || 0);
  if (s.length === 3 && s[1] === '十') return CN[s[0]] * 10 + CN[s[2]]; if (s.length === 2 && s[1] === '十') return CN[s[0]] * 10; return CN[s] ?? NaN; };
const NUM = '(\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})';
// 一句话识别：里面有中文就按中文规则，否则按英文规则（中文用户也会收到英文消息）
// 全角数字和符号（１０：３０）先换成半角
let REP_ON = false;
// 「明天 / 后天 / N 天后 / 周几」从哪天算：平时是今天；在日视图翻到别的日子再新建，就从那天算（「今天」永远是真的今天）
let BASE = TODAY;
const qaBase = () => (Math.round(Z.x) === 0 && FOC && !same(FOC, TODAY) ? FOC : TODAY);
// ---------- 群通知 / 长消息：去掉没用的（@所有人、问候、表情、内容清单），只留「叫什么、几点、在哪」 ----------
// 返回 { raw: 精简后交给原来识别的一句话, titles: [最可能的标题, 其他候选…], place }；短句不处理
const NT_LABEL = /^(?:时间|日期|时段|场次|上午场|下午场|晚上场|地点|地址|场地|活动内容|内容|主题|备注|报名|联系|咨询|形式|对象|参加对象|要求|注意|主讲|主讲人|嘉宾|主持|主办|承办)/;
const NT_KEY = /(活动|讲座|宣讲|会议|大会|例会|班会|比赛|竞赛|考试|测验|培训|招聘|开放日|分享会|交流会|见面会|晚会|典礼|仪式|答辩|课|会|聚餐|团建|面试|体检|讲堂|论坛|沙龙|展)/;
function noticeEn(raw) {
  const segs = raw.split(/\s*[|｜\n]\s*/).map((x) => x.trim()).filter(Boolean);
  if (segs.length < 2) return null;
  const keep = [];
  for (let x of segs) {
    x = x.replace(/^(?:hi|hello|hey|dear)\b[^!.:,]*[!.:,]\s*/i, '').replace(/^(?:reminder|notice|announcement|update|fyi|heads up)\s*[:!-]\s*/i, '').trim();
    if (!x || /^(?:please|pls|thanks|thank you|cheers|best|regards|see you)\b/i.test(x)) continue;
    keep.push(x);
  }
  const isT = (x) => /\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b|\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\b|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d|\b(?:today|tomorrow|tonight)\b/i.test(x);
  const isP = (x) => /^(?:place|location|venue|where|room)\s*:/i.test(x);
  const titles = keep.filter((x) => !isT(x) && !isP(x)).map((x) => (x.length > 40 ? x.slice(0, 40) + '…' : x)).map((x) => x[0].toUpperCase() + x.slice(1)).slice(0, 3);
  if (!titles.length) return null;
  return { raw: [titles[0], ...keep.filter((x) => isT(x) || isP(x))].join(' | '), titles, place: '' };
}
function notice(raw) {
  if (!/[一-鿿]/.test(raw)) return noticeEn(raw);
  const multi = /\s[|｜]\s/.test(raw);
  if (raw.length < 36 && !multi) return null;
  let t = raw.replace(/@\S+/g, ' ').replace(/[\p{Extended_Pictographic}\u25aa-\u25ab\u25a0-\u25a1\u2022\u2023\u2043\u25cf\u25cb\ufe0f\u200d\u2705\u2611]/gu, ' | ');
  // 「12月24日(周四)」「12月24日（ ）」：括号里的星期只是注释，日期说了算
  t = t.replace(/(\d{1,2}\s*月\s*\d{1,2}\s*[日号])\s*[（(]\s*(?:(?:周|星期|礼拜)\s*[一二三四五六日天])?\s*[)）]/g, '$1')
    .replace(/(?:下下|下|这|本)?(?:周|星期|礼拜)[一二三四五六日天]\s*[（(]\s*(\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)\s*[)）]/g, '$1');
  const segs = t.split(/\s*[|｜\n]\s*/).map((x) => x.trim()).filter(Boolean);
  const timeSeg = [], placeSeg = [], timeRaw = new Set();
  let place = '';
  for (const x of segs) {
    const pm = x.match(/(?:地点|地址|场地|教室|会议室)\s*[:：]\s*([^，,。；;\s]{2,24})/);
    if (pm && !place) { place = pm[1]; placeSeg.push(x); }
    if (/(?:时间|日期|时段|场次|上午场|下午场|晚上场)\s*[:：]/.test(x) || /\d{1,2}\s*[:：]\s*\d{2}\s*[-–—~至到]\s*\d{1,2}\s*[:：]\s*\d{2}/.test(x)) { timeSeg.push(x.replace(/^.*?(?:时间|日期|时段)\s*[:：]\s*/, '')); timeRaw.add(x); }
  }
  // 标题候选：去掉标签行、问候、清单项，带「活动 / 讲座 / 会…」的优先
  const cands = [];
  for (const x of timeRaw) {
    if (/^(?:时间|日期|时段)/.test(x)) continue;
    const q = parseZh(x.replace(/^【[^】]*】/, ''));
    const rest = q.title.replace(/^(?:举行|召开|进行|开展|举办|组织|将|会)+\s*/, '').replace(/^[，,。：:\s]+|[，,。！!\s]+$/g, '');
    if (rest.length >= 3 && !/^[\p{P}\s\d]+$/u.test(rest)) cands.push(rest.length > 30 ? rest.slice(0, 30) + '…' : rest);
    if (!place && q.place) place = q.place;
  }
  for (let x of segs) {
    if (NT_LABEL.test(x) || timeRaw.has(x) || placeSeg.includes(x)) continue;
    x = x.replace(/^[^，,。！!]{0,10}?(?:大家好|你们好|同学们好|各位好|家长们好|家长好|老师们好|老师好)[！!，,。~～\s]*/, '').replace(/^(?:亲爱的|各位|全体)?[^，,。！!]{0,6}(?:同学们|同学|老师们|大家|家人们)[，,。！!~～\s]*/, '').replace(/^[【\[]|[】\]]$/g, '').replace(/[【】]/g, ' ').trim().replace(/(?:有意向|欢迎|请|敬请|感兴趣)的?.{0,14}(?:参加|到场|了解|报名|关注)[。！!~～]*$/, '').trim();
    if (!x || x.length < 3 || /^[\p{P}\s]+$/u.test(x)) continue;
    if (/^(?:收到|请回复|回复|谢谢|多谢|感谢|辛苦|拜托|麻烦大家)/.test(x) && x.length < 16) continue;
    if (/^(?:参加|报名|到场|出席)/.test(x) || (/^(?:请|敬请|欢迎)/.test(x) && /(?:参加|配合|准时|出席|到场|关注)/.test(x) && x.length < 20)) continue;
    x = x.replace(/^\S{0,6}(?:通知|公告|提醒)\s+(?=\S{3})/, '');
    // 「××活动通知中国石油大学（北京）& ××活动」：通知前面那段就是名字
    const head = x.split(/通知|公告|提醒/)[0].replace(/^(?:关于|【|\[)/, '').replace(/的?$/, '').trim();
    for (let y of [head, x]) { if (!y || y.length < 3) continue; y = y.length > 30 ? y.slice(0, 30) + '…' : y; if (!cands.includes(y)) cands.push(y); }
  }
  const score = (t) => (NT_KEY.test(t) ? 2 : 0) - (/\d{1,2}\s*月\s*\d{1,2}|\d{1,2}\s*[:：]\s*\d{2}/.test(t) ? 2 : 0) - (t.length > 22 ? 1 : 0) - (/^(?:请|务必|注意|记得|提醒|需|要求)/.test(t) ? 2 : 0);
  cands.sort((a, b) => score(b) - score(a));
  if (!timeSeg.length && !place && !multi) {
    // 没有「时间：」「地点：」这种分栏的长句：只去掉 @谁、开头的称呼、结尾的「请准时参加……」
    const lite = raw.replace(/@\S+/g, ' ').replace(/^\s*(?:亲爱的|各位|全体)?[^，,。！!：:]{0,6}(?:同学们|同学|老师们|大家|家人们|成员)\s*[：:，,！!~～]*/, '')
      .replace(/[，,。；;]\s*(?:请|敬请|欢迎|务必|记得)[^。]*$/, '').replace(/[\p{Extended_Pictographic}\ufe0f]/gu, ' ').trim();
    return lite !== raw.trim() ? { raw: lite, titles: null, place: '', lite: true } : null;
  }
  // 日期写在正文里（「12月24日萨里大学将在…」）、时间栏只写了钟点：把正文里的日子也带上
  const DT = /(\d{1,2}\s*月\s*\d{1,2}\s*[日号]|(?:下下|下|这|本)?(?:周|星期|礼拜)[一二三四五六日天]|今天|明天|后天)/;
  if (!timeSeg.some((x) => DT.test(x))) { for (const x of segs) { const m = x.match(DT); if (m) { timeSeg.unshift(m[1]); break; } } }
  return { raw: [cands[0] || '', ...timeSeg, place ? '在' + place : ''].join(' '), titles: cands.slice(0, 3), place };
}
function parse(raw) {
  raw = raw.replace(/[０-９Ａ-Ｚａ-ｚ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/．/g, '.').replace(/－/g, '-').replace(/／/g, '/').replace(/\u3000/g, ' ');
  const nt = notice(raw); if (nt) raw = nt.raw;
  const rp = parseRep(raw); if (rp) raw = rp.rest;   // 「每周三」「共 16 周」这类先切出来
  REP_ON = !!rp;   // 周期的「8点」就是早上 8 点，不套「过了就算今晚」
  const fd = fullDate(raw); if (fd) raw = fd.rest;
  const p = /[一-鿿]/.test(raw) ? parseZh(raw) : parseEn(raw);
  // 写了年份的日期说了算；只写到月（2024/3）时，截止放在月底，其余放在 1 号
  if (fd) { p.date = fd.d ? new Date(fd.y, fd.m - 1, fd.d) : p.type === 'due' ? new Date(fd.y, fd.m, 0) : new Date(fd.y, fd.m - 1, 1); p.dSet = true; }
  if (rp) { p.rep = placeRep(p, rp); p.date = p.rep.first; p.dSet = true; }
  if (nt && nt.lite) p.title = p.title.replace(/^(?:举行|召开|进行|开展|举办|组织)\s*/, '');
  else if (nt) { if (nt.titles[0]) p.title = nt.titles[0]; if (nt.place) p.place = nt.place; p.titles = nt.titles; }
  if (p.title) p.title = p.title.replace(/\s*\|\s*/g, ' ').trim();
  return p;
}
// 03/04 这种两个数都不超过 12 的：按 Windows 区域设置的短日期格式来（日在前的地区就是 4 月 3 日）
let DMY = false;
// 带年份的数字日期：2025/04/09、2025-4-9、2025.4.9、2025年4月9日、10/20/2025（美式）、20/10/2025（日在前）、2024/3、2024年3月
function fullDate(raw) {
  const ok = (y, m, d) => y >= 1970 && y <= 2100 && m >= 1 && m <= 12 && (!d || new Date(y, m - 1, d).getMonth() === m - 1);
  const take = (m, y, mo, d) => ok(y, mo, d) ? { y, m: mo, d, rest: raw.slice(0, m.index) + ' ' + raw.slice(m.index + m[0].length) } : null;
  let m;
  if ((m = raw.match(/(?<![\d.\/-])(\d{4})\s*(?:([./-])\s*(\d{1,2})\s*\2\s*(\d{1,2})|年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?)(?![\d:：点點]|\.\d)/)))
    return take(m, +m[1], +(m[3] || m[5]), +(m[4] || m[6]));
  if ((m = raw.match(/(?<![\d.\/-])(\d{1,2})\s*([./-])\s*(\d{1,2})\s*\2\s*(\d{4})(?![\d.\/-])/)))
    return +m[1] > 12 || (DMY && +m[3] <= 12) ? take(m, +m[4], +m[3], +m[1]) : take(m, +m[4], +m[1], +m[3]);
  if ((m = raw.match(/(?<![\d.\/-])(\d{4})\s*(?:[./-]\s*(\d{1,2})|年\s*(\d{1,2})\s*月份?)(?![\d:：点點日号.\/-])/)))
    return take(m, +m[1], +(m[2] || m[3]), 0);
  return null;
}

// 英文：tomorrow 3pm / Fri 15:00-16:30 / 3-5pm / half past 3 / quarter to 5 / noon / in 30 minutes / by Thursday / Dec 18th / the 20th / for 2 hours / in A301
const W2N = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, 'twenty-five': 25 };
const HW = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';            // 钟点：数字或英文单词
const AMPM = '(a\\.?\\s?m\\.?|p\\.?\\s?m\\.?|o\'?\\s?clock)';
const NW = '(\\d+(?:\\.\\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|forty-five|half an?|a quarter of an?|quarter of an?)';
const wnum = (w) => { w = w.toLowerCase().trim(); if (/^half/.test(w)) return .5; if (/quarter/.test(w)) return .25; return W2N[w] ?? +w; };
function parseEn(raw) {
  const Y = BASE.getFullYear(), M = BASE.getMonth(), WEEK0 = monday(BASE);
  let s = ' ' + raw.replace(/[’‘]/g, "'").replace(/[，。；]/g, ' ') + ' ', date = null, sH = null, eH = null, dueH = null, place = '', part = null, pw = null, rel = null;
  const cut = (re, fn, ok) => { const g = new RegExp(re.source, re.flags.replace('g', '') + 'g');
    for (const m of s.matchAll(g)) { if (ok && !ok(m)) continue; s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); fn && fn(m); return true; } return false; };
  const later = (d, f) => (d < BASE ? f(d) : d);
  const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], MONS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const MON_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';
  const ymdOf = (y, mo, d) => (y ? new Date(y, mo, d) : later(new Date(Y, mo, d), () => new Date(Y + 1, mo, d)));
  const dueWord = cut(/\b(?:no later than|due(?: by| on| at)?|by|before|deadline:?)\s+(?=\S)/i);
  // —— 相对时间：in 30 minutes / in an hour / in half an hour / 20 min later / in 3 days / 2 weeks from now ——
  cut(new RegExp('\\b(?:in\\s+' + NW + '\\s*(minutes?|mins?|hours?|hrs?|h|days?|weeks?)|' + NW + '\\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\\s+(?:later|from now))\\b', 'i'), (m) => {
    const n = wnum(m[1] || m[3]), u = (m[2] || m[4]).toLowerCase();
    if (u[0] === 'm') rel = n / 60; else if (u[0] === 'h') rel = n; else date = addD(BASE, Math.round(n * (u[0] === 'w' ? 7 : 1)));
  });
  // —— 日期 ——
  let relW = false;   // today / tomorrow 后面又写了具体日期：以日期为准
  if (!date) cut(/\b(day after tomorrow|today|tonight|tomorrow|tmrw?|tmr)\b/i, (m) => { relW = true; const k = m[1].toLowerCase(); date = k === 'today' || k === 'tonight' ? TODAY : addD(BASE, k === 'day after tomorrow' ? 2 : 1); if (k === 'tonight') part = 'pm'; });
  if (!date) cut(/\b(?:on\s+)?(?:the\s+)?(this\s+|next\s+)?weekend\b/i, (m) => { date = addD(WEEK0, 5 + (/next/i.test(m[1] || '') ? 7 : 0)); if (!m[1]) date = later(date, (d) => addD(d, 7)); });
  // 「Thursday Dec 24」：写了几月几号，前面的星期只是注释，去掉
  if (!date && new RegExp('\\b' + MON_RE + '\\s+\\d{1,2}\\b|\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MON_RE, 'i').test(s))
    cut(/\b(?:on\s+)?(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?:day|nesday|urday|sday)?\b\.?,?/i);
  if (!date) cut(/\b(?:on\s+)?(next\s+|this\s+)?(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)(?:day|nesday|urday|sday)?\b\.?/i, (m) => {
    const w = DAYS.indexOf(m[2].slice(0, 3).toLowerCase()); let d = addD(WEEK0, w + (/next/i.test(m[1] || '') ? 7 : 0));
    if (!m[1]) d = later(d, (x) => addD(x, 7)); date = d; });
  if (!date || relW) cut(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, (m) => { relW = false; date = new Date(+m[1], +m[2] - 1, +m[3]); });
  if (!date || relW) cut(new RegExp('\\b(?:on\\s+)?' + MON_RE + '\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b', 'i'), (m) => { relW = false; date = ymdOf(m[3] && +m[3], MONS.indexOf(m[1].slice(0, 3).toLowerCase()), +m[2]); });
  if (!date || relW) cut(new RegExp('\\b(?:on\\s+)?(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MON_RE + '(?:,?\\s+(\\d{4}))?\\b', 'i'), (m) => { relW = false; date = ymdOf(m[3] && +m[3], MONS.indexOf(m[2].slice(0, 3).toLowerCase()), +m[1]); });
  if (!date || relW) cut(/\b(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/, (m) => { relW = false; const y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : 0, sw = +m[1] > 12 || (DMY && +m[2] <= 12); date = ymdOf(y, (sw ? +m[2] : +m[1]) - 1, sw ? +m[1] : +m[2]); });
  if (!date) cut(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b/i, (m) => { const d = +m[1]; date = later(new Date(Y, M, d), () => new Date(Y, M + 1, d)); });
  if (!date) cut(/\b(?:the\s+)?end of (?:the\s+)?(month|week)\b|\b(eom|eow)\b/i, (m) => { date = /^(month|eom)$/i.test(m[1] || m[2]) ? new Date(Y, M + 1, 0) : addD(WEEK0, 4); });
  if (!date) cut(/\bnext\s+week\b/i, () => { date = addD(WEEK0, 7); });
  const eod = cut(/\b(eod|end of (?:the\s+)?day|cob)\b/i);
  // —— 一天里的哪段 ——（「9am-noon」里的 noon 是结束时间）
  let endWord = null;
  cut(/\s*(?:-|–|—|\bto\b|\buntil\b|\btill\b)\s*(noon|midday|midnight)\b/i, (m) => { endWord = /mid(?!day)/i.test(m[1]) ? 24 : 12; });
  cut(/\b(?:this\s+|in the\s+|at\s+)?(morning|afternoon|evening|night|noon|midday|midnight)\b/i, (m) => { const k = m[1].toLowerCase(); pw = k; part = k === 'morning' ? 'am' : k === 'noon' || k === 'midday' ? 'noon' : k === 'midnight' ? 'mid' : 'pm'; });
  // —— 钟点 ——
  const toH = (h, min, ap) => { ap = (ap || '').toLowerCase().replace(/[.\s]/g, '');
    if (ap === 'pm' && h < 12) h += 12; else if (ap === 'am' && h === 12) h = 0;
    else if (!/^(am|pm)$/.test(ap) && (part === 'pm' || part === 'noon') && h < 12 && !(part === 'noon' && h >= 11)) h += 12;
    else if (!/^(am|pm)$/.test(ap) && !part && h >= 1 && h <= 6) h += 12;
    return h + min / 60; };
  const hn = (w) => wnum(w);
  const ok = (h, mi) => h >= 0 && h <= 24 && mi >= 0 && mi < 60;
  let sAp = null, sRaw = null;
  // half past 3 / quarter past 4 / quarter to 5 / 10 past 3 / 20 minutes to 4
  cut(new RegExp('\\b(?:at\\s+)?(half|a?\\s?quarter|\\d{1,2}|five|ten|twenty|twenty-five)\\s*(?:minutes?\\s+|mins?\\s+)?(past|after|to|before)\\s+' + HW + '(?:\\s*' + AMPM + ')?', 'i'), (m) => {
    const k = m[1].toLowerCase(), mins = /half/.test(k) ? 30 : /quarter/.test(k) ? 15 : wnum(k), h = hn(m[3]), to = /to|before/i.test(m[2]);
    let v = toH(h, 0, m[4]) + (to ? -mins : mins) / 60; sH = v; sAp = m[4] || null; },
    (m) => { const k = m[1].toLowerCase(); return /half|quarter/.test(k) || /past|after/i.test(m[2]) || /^\d/.test(k) && /minute|min/i.test(m[0]); });
  // 时间段的开头：3-5pm / 9 to 11 / from 2 to 4:30 / between 2 and 4（「3-5 people」这种光秃秃的不算）
  const CLK = HW + '(?:\\s*[:.]\\s*(\\d{2}))?\\s*' + AMPM + '?';
  if (sH === null) cut(new RegExp('(?:\\b(from|between)\\s+)?\\b' + CLK + '\\s*(?=(-|–|—|~|\\bto\\b|\\buntil\\b|\\btill\\b|\\btil\\b|\\band\\b)\\s*' + CLK + '(?![\\w/]))', 'i'), (m) => {
    sRaw = [hn(m[2]), +(m[3] || 0)]; sAp = m[4] || null; sH = toH(sRaw[0], sRaw[1], sAp); },
    (m) => ok(hn(m[2]), +(m[3] || 0)) && ok(hn(m[6]), +(m[7] || 0)) && (m[5].toLowerCase() !== 'and' || /between/i.test(m[1] || ''))
      && (/^(to|until|till|til)$/i.test(m[5]) || m[1] || m[3] || m[4] || m[7] || m[8]));
  // 10:10 / 10.10 / 10: 10 / 3pm / 3 p.m. / 7 o'clock / at 9 / at nine
  if (sH === null) cut(new RegExp('(?:\\b(at|from|between|@)\\s*)?\\b' + HW + '(?:\\s*[:.]\\s*(\\d{2}))?\\s*' + AMPM + '?(?![\\w/])', 'i'), (m) => {
    sRaw = [hn(m[2]), +(m[3] || 0)]; sAp = m[4] || null; sH = toH(sRaw[0], sRaw[1], sAp); },
    (m) => (m[1] || m[3] !== undefined || m[4]) && ok(hn(m[2]), +(m[3] || 0)) && (m[3] !== undefined || /^\d/.test(m[2]) || m[1] || m[4]));
  if (sH === null && part === 'noon') sH = 12;
  if (sH === null && part === 'mid') sH = 0;
  if (sH === null && rel !== null) { const nw = new Date(), tm = Math.ceil(nw.getHours() * 60 + nw.getMinutes() + nw.getSeconds() / 60 + rel * 60 - 1e-9), dd = Math.floor(tm / 1440); date = addD(TODAY, dd); sH = (tm - dd * 1440) / 60; }
  // —— 结束：3-5pm / 9 to 11 / until 5:30 / between 2 and 4 ——
  if (sH !== null) cut(new RegExp('(?:-|–|—|~|\\bto\\b|\\buntil\\b|\\btill\\b|\\btil\\b|\\band\\b)\\s*' + HW + '(?:\\s*[:.]\\s*(\\d{2}))?\\s*' + AMPM + '?(?![\\w/])', 'i'), (m) => {
    const h = hn(m[1]), mi = +(m[2] || 0), ap = m[3] && /m/i.test(m[3]) && !/clock/i.test(m[3]) ? m[3] : null;
    let v = toH(h, mi, ap);
    // 「3-5pm」：开头没写上下午，跟着结尾走；「11-1pm」开头还是上午
    if (ap && !sAp && sRaw) { let st = toH(sRaw[0], sRaw[1], ap); if (st >= v) st -= 12; if (st >= 0) sH = st; }
    if (!ap) { if (sH >= 12 && v < 12) v += 12; while (v <= sH && v + 12 <= 24) v += 12; }
    if (v > sH && v <= 24) eH = v; }, (m) => ok(hn(m[1]), +(m[2] || 0)));
  if (sH !== null && eH === null && endWord !== null && endWord > sH) eH = endWord;
  // —— 时长：for 2 hours / for an hour / for 90 minutes / 1h30 / 45min ——
  if (sH !== null && eH === null) cut(new RegExp('\\b(?:for\\s+)?' + NW + '\\s*(hours?|hrs?|h)(?:\\s*(\\d{1,2})\\s*(?:m|mins?|minutes?)?)?\\b', 'i'), (m) => { eH = sH + wnum(m[1]) + (m[3] ? +m[3] / 60 : 0); },
    (m) => /^for/i.test(m[0]) || /^\d/.test(m[1]));
  if (sH !== null && eH === null) cut(new RegExp('\\b(?:for\\s+)?' + NW + '\\s*(minutes?|mins?|m)\\b', 'i'), (m) => { eH = sH + wnum(m[1]) / 60; }, (m) => /^for/i.test(m[0]) || /^\d/.test(m[1]));
  if (eod && sH === null) sH = 23.98;
  cut(/\b(?:place|location|venue|where|room)\s*:\s*([^,;|]+?)\s*(?=[,;|]|$)/i, (m) => { place = m[1].trim(); })
    || cut(/\b(?:in|at)\s+((?:the\s+)?(?:[A-Z][\w'&.-]*)(?:\s+(?:[A-Z][\w'&.-]*|of|and|&|\d{1,4}[A-Za-z]?))*)/, (m) => { place = m[1].replace(/^the\s+/i, '').trim(); },
      (m) => !/^(?:the\s+)?(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Noon|Midnight)/i.test(m[1]))
    || cut(/\b(?:in|at)\s+((?:room|rm\.?)\s*[\w-]+|the library|library|the gym|gym|office\s*\d*)\b/i, (m) => { place = m[1].replace(/^the\s+/i, ''); place = place[0].toUpperCase() + place.slice(1); })
    || cut(/\b(?:in\s+|at\s+)?([A-Z]{1,2}\d{0,2}-?\d{2,4})\b/, (m) => { place = m[1]; });
  if (sH === null && /^(morning|afternoon|evening|night)$/.test(pw || '')) {
    if (dueWord) sH = { morning: 8, afternoon: 12, evening: 18, night: 22 }[pw];
    else [sH, eH] = { morning: [8, 12], afternoon: [14, 18], evening: [18, 22], night: [22, 24] }[pw];
  }
  const isDue = (dueWord || eod) && (date !== null || sH !== null);
  let title = s.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) title = title.replace(/^(?:let'?s|please|pls|plz|can you|could you|remember to|don't forget to|reminder:?|we|i|to|at|on|in|and|from|,|-)\s+/i, '').replace(/[\s,.;:!-]+$/, '').replace(/\s+(?:at|on|in|by|to|for|the|from|between|and)$/i, '');
  title = title.replace(/\s+([?!.,;:])/g, '$1');
  if (title) title = title[0].toUpperCase() + title.slice(1);
  let type = isDue ? 'due' : sH !== null && eH !== null ? 'event' : 'todo';
  if (isDue) { dueH = sH ?? 23.98; sH = null; if (!date) date = BASE; }
  const dSet = date !== null, eSet = eH !== null;
  if (!isDue && !REP_ON && same(BASE, TODAY) && sH !== null && !date && !sAp && !part && sH >= 1 && sH < 12 && sH <= NOWH && sH + 12 > NOWH) { sH += 12; if (eH !== null) eH += 12; }
  if (!isDue && sH !== null) { if (!date) date = !same(BASE, TODAY) ? BASE : sH > NOWH ? TODAY : addD(TODAY, 1); if (eH === null) eH = sH; }   // 没说多久：就是一个时刻
  return { title, date, s: sH, e: eH, dueH, place, type, dSet, eSet };
}

// 中文：时间段两头都可以带「下午 / 晚上」，分钟可以写「十分 / 05 / 一刻 / 半」，地点认教室号和「××楼 / 馆」
const PER = '(凌晨|清晨|早上|早晨|上午|中午|午后|下午|傍晚|晚上|夜里|夜间|晚)';
const CLOCK = NUM + '(?:\\s*[:：.．]\\s*(\\d{2})(?!\\d)(?:\\s*[点點]钟?)?|\\s*[点點]钟?整?\\s*(?:(半|一刻|三刻)|过?' + NUM + '\\s*分(?!钟)|(\\d{2})(?!\\d)|' + NUM + '(?![\\d一二三四五六七八九十个刻分钟天号日楼月周]))?)';
const PLACE_SUF = '(?:楼下|楼上|教学楼|大楼|楼|体育馆|游泳馆|馆|教室|食堂|会议室|活动室|中心|办公室|实验室|报告厅|礼堂|操场|体育场|球场|广场|商场|市场|会场|停车场|机场|大厅|展厅|咖啡厅|医院|诊所|医务室|机房|火车站|高铁站|地铁站|汽车站|客运站|车站|南站|北站|东站|西站|店|公园|酒店|宾馆|大厦|小区|校区|学院|大学|中学|小学|影院|影城|剧院|超市|银行|餐厅|饭店|酒吧|书店|健身房|宿舍|公寓|园区)';
const PLACE_MOD = '(?:楼下|楼上|门口|旁边|对面|附近|里面)?';
const UNIT = '(?![在去到的跟与上了个])[一-龥A-Za-z\\d](?:(?![在去到的跟与了])[一-龥A-Za-z\\d]){0,6}?' + PLACE_SUF + '(?:[一-龥]{0,3}' + PLACE_SUF + ')?' + '(?:\\s?[A-Za-z]?\\d{1,4}[A-Za-z]?(?:室|房间)?)?' + PLACE_MOD;
const PLACE_ONE = '(?:公司|单位|学校|机场|公园|商场|广场|电影院|影院|火车站|高铁站|地铁站|宿舍|食堂|操场|体育馆|图书馆|教室|办公室|医院|超市|健身房)' + PLACE_MOD;
// 人：张老师 / 王教授 / 刘总 / 小王 / 老李 / 和李明… / 接妈妈 / 和产品部…
const SURN = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤温康施牛樊葛邢齐易乔伍庞颜倪庄聂章鲁岳翟殷詹申欧耿关兰焦俞左柳甘祝包宁尚符舒阮柯纪梅童凌毕季裴霍涂苗谷盛曲翁冉骆蓝路游辛靳管柴蒙鲍华喻祁蒲房滕屈饶解牟艾尤阳穆农卓古吉缪简车项连麦褚娄窦戚岑景党宫费卜冷晏席卫柏宗瞿桂佟臧闵苟邬边卞姬仇栾隋商刁沙荣巫寇桑郎甄丛仲虞敖巩佘池查麻苑迟邝';
const KIN = '爸妈|父母|家人|爸爸|妈妈|爷爷|奶奶|姥姥|姥爷|外公|外婆|老婆|老公|女朋友|男朋友|对象|儿子|女儿|哥哥|姐姐|弟弟|妹妹|室友|导师|老板|领导|同事|客户|爸|妈';
const WHO_T = '[' + SURN + '](?:老师|教授|医生|大夫|总|经理|主任|院长|校长|导|老板|师傅|阿姨|叔叔|律师|主管|部长|书记|处长|科长|局长|董|姐|哥|工)';
const WHO_REL = new RegExp('(?:和|跟|与|同|找|约|见|接|送|陪|给|带|请|问|叫|联系|拜访|面试)\\s*(' + WHO_T + '|[小老][' + SURN + ']|' + KIN + '|[' + SURN + '][一-龥]{1,2}?|[A-Z][a-zA-Z]+|[一-龥]{2,4}?(?:部|组|团队|小组|班))(?=\\s|在|去|到|一起|吃|聊|讨论|见面|开会|碰头|商量|打|看|对|说|的|那|家|和|跟|$)', 'g');
const WHO_ANY = new RegExp('(' + WHO_T + '|(?<![一-龥])[小老][' + SURN + '](?![一-龥]{2}))', 'g');
function findWho(t) {
  const out = [];
  for (const m of t.matchAll(WHO_REL)) if (!out.includes(m[1])) out.push(m[1]);
  for (const m of t.matchAll(WHO_ANY)) if (!out.some((x) => x.includes(m[1]) || m[1].includes(x))) out.push(m[1]);
  return out.slice(0, 2).join('、');
}
// 节日：元旦、五一、国庆这些固定的；春节、端午、中秋这些按农历，写死近几年的公历日子
const HOLI_FIX = { 元旦: [0, 1], 情人节: [1, 14], 妇女节: [2, 8], 劳动节: [4, 1], 五一: [4, 1], 儿童节: [5, 1], 六一: [5, 1], 国庆: [9, 1], 万圣节: [9, 31], 平安夜: [11, 24], 圣诞: [11, 25] };
const HOLI_LUNAR = {
  2026: { 除夕: [1, 16], 春节: [1, 17], 元宵: [2, 3], 清明: [3, 5], 端午: [5, 19], 七夕: [7, 19], 中秋: [8, 25] },
  2027: { 除夕: [1, 5], 春节: [1, 6], 元宵: [1, 20], 清明: [3, 5], 端午: [5, 9], 七夕: [7, 8], 中秋: [8, 15] },
  2028: { 除夕: [0, 25], 春节: [0, 26], 元宵: [1, 9], 清明: [3, 4], 端午: [4, 28], 七夕: [7, 26], 中秋: [9, 3] },
};
function holiday(k) {
  k = { 大年三十: '除夕', 大年初一: '春节', 国庆节: '国庆', 圣诞节: '圣诞', 元宵节: '元宵', 端午节: '端午', 中秋节: '中秋', 清明节: '清明' }[k] || k;
  for (const y of [TODAY.getFullYear(), TODAY.getFullYear() + 1]) {
    const md = HOLI_FIX[k] || HOLI_LUNAR[y]?.[k]; if (!md) continue;
    const d = new Date(y, md[0], md[1]); if (d >= TODAY) return d;
  }
  return null;
}
const clockMin =(m, i) => m[i] ? +m[i] : m[i + 1] === '半' ? 30 : m[i + 1] === '一刻' ? 15 : m[i + 1] === '三刻' ? 45 : m[i + 2] ? cnum(m[i + 2]) : m[i + 3] ? +m[i + 3] : m[i + 4] ? cnum(m[i + 4]) : 0;
function parseZh(raw) {
  const Y = BASE.getFullYear(), M = BASE.getMonth(), WEEK0 = monday(BASE);
  let s = ' ' + raw.replace(/[，,。；;！!？?]/g, ' ') + ' ', date = null, sH = null, eH = null, dueH = null, place = '', evening = false, per = null;
  s = s.replace(/(^|[^\d.:：])(\d{1,2})\s*\.(?!\s*\d)/g, (x, a, n) => +n <= 24 ? a + n + '点' : x);   // 「10.外卖」：点号当「点」
  // 找第一处能用的（ok 不通过就接着往后找），切掉它
  const cut = (re, fn, ok) => { const g = new RegExp(re.source, re.flags.replace('g', '') + 'g');
    for (const m of s.matchAll(g)) { if (ok && !ok(m)) continue; s = s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length); fn && fn(m); return true; } return false; };
  const later = (d, step) => (d < BASE ? step(d) : d);
  const okClock = (m) => cnum(m[2]) <= 24 && clockMin(m, 3) < 60;   // 「30点」「10点70」不是时间
  // —— 日期 ——
  let relW = false;   // 「明天」这类：同一句里又写了具体日期（12月20日 / 12.20 / 20号），以日期为准
  cut(/(大后天|后天|明天|明日|明儿|今天|今日|今儿|今晚|明晚|明早|明晨)/, (m) => { const o = { 今天: 0, 今日: 0, 今儿: 0, 今晚: 0, 明天: 1, 明日: 1, 明儿: 1, 明晚: 1, 明早: 1, 明晨: 1, 后天: 2, 大后天: 3 }[m[1]]; date = o ? addD(BASE, o) : TODAY; relW = true; if (/晚/.test(m[1])) evening = true; });
  if (!date) cut(/(元旦|情人节|妇女节|劳动节|(?<![周期拜])五一(?![路街大广号起])|儿童节|(?<![周期拜])六一(?![路街大广号起])|国庆节?|万圣节|平安夜|圣诞节?|除夕|大年三十|春节|大年初一|元宵节?|清明节?|端午节?|七夕|中秋节?)/, (m) => { date = holiday(m[1]); }, (m) => !!holiday(m[1]));
  if (!date) cut(new RegExp(NUM + '\\s*(天|个?星期|个?礼拜|周)(?:以)?后'), (m) => { date = addD(BASE, cnum(m[1]) * (m[2] === '天' ? 1 : 7)); });
  if (!date) cut(/(下下|下|这|本)?(?:个)?(?:周|星期|礼拜)末/, (m) => { date = addD(WEEK0, 5 + ({ 下下: 14, 下: 7 }[m[1]] || 0)); if (!m[1]) date = later(date, (d) => addD(d, 7)); });
  if (!date) cut(/(下下|下|这|本)?(?:个)?(?:(?:周|星期|礼拜)的?\s*)?(周|星期|礼拜)([一二三四五六日天1-7])/, (m) => {
    const k = '一二三四五六日'.indexOf(m[3] === '天' ? '日' : m[3]), w = k >= 0 ? k : +m[3] - 1;
    date = addD(WEEK0, w + ({ 下下: 14, 下: 7 }[m[1]] || 0));
    if (!m[1]) date = later(date, (d) => addD(d, 7)); });
  if (!date) cut(/(下下|下)个?(?:周|星期|礼拜)(?![一二三四五六日天1-7末])/, (m) => { date = addD(WEEK0, m[1] === '下下' ? 14 : 7); });
  if (!date) cut(/(下个?月|这个?月|本月)?(月底|月末)/, (m) => { const n = /下/.test(m[1] || '') ? 2 : 1; date = new Date(Y, M + n, 0); });
  if (!date) cut(new RegExp('下个?月' + NUM + '[日号]?'), (m) => { date = new Date(Y, M + 1, cnum(m[1])); });
  if (!date || relW) cut(new RegExp(NUM + '\\s*月\\s*' + NUM + '\\s*[日号]?'), (m) => { relW = false; const mo = cnum(m[1]) - 1, dd = cnum(m[2]); date = later(new Date(Y, mo, dd), () => new Date(Y + 1, mo, dd)); });
  // 「12.20」是日期；「10.30」如果当日期要等到很久以后，多半说的是 10:30
  const mdOf = (m) => { const mo = +m[1] - 1, dd = +m[3]; return later(new Date(Y, mo, dd), () => new Date(Y + 1, mo, dd)); };
  if (!date || relW) cut(/(?<![\d.:：])(1[0-2]|0?[1-9])\s*([./-])\s*(3[01]|[12]\d|0?[1-9])(?![\d.:：点點]|\s*(?:小时|h|个|分))/, (m) => { relW = false; date = mdOf(m); },
    (m) => !(m[2] === '.' && /^\d{2}$/.test(m[3]) && (mdOf(m) - TODAY) / DAY > 60));
  if (!date || relW) cut(new RegExp(NUM + '\\s*[日号](?![楼馆院线门栋口])'), (m) => { relW = false; const dd = cnum(m[1]); date = later(new Date(Y, M, dd), () => new Date(Y, M + 1, dd)); });
  // —— 时间：「下午一点半到五点十分」「14:00-15:30」「晚上8点到10点」 ——
  const toH = (h, min, p) => {
    if (p && /下午|午后|傍晚|晚上|夜里|夜间|晚/.test(p) && h < 12) h += 12;
    else if (p === '中午' && h < 6) h += 12;
    else if (!p && h >= 1 && h <= 6) h += 12;   // 没说上下午的 1–6 点，多半是下午
    return h + min / 60;
  };
  let pm = null;
  // 「半小时后 / 一刻钟后 / 20分钟后 / 两个半小时以后」：从现在往后算
  const REL = '(半|\\d+(?:\\.\\d+)?|[一二两三四五六七八九十]+)\\s*(?:个)?\\s*(半)?\\s*(小时|钟头|分钟|分|刻钟)\\s*(?:以|之)?后';
  cut(new RegExp(REL), (m) => {
    const n = (m[1] === '半' ? .5 : cnum(m[1])) + (m[2] ? .5 : 0), h = /刻/.test(m[3]) ? n / 4 : /分/.test(m[3]) ? n / 60 : n;
    const nw = new Date(), tm = Math.ceil((nw.getHours() * 60 + nw.getMinutes() + nw.getSeconds() / 60 + h * 60) - 1e-9);   // 从这一刻（含秒）往后算，取整到下一分钟，不会比你说的早
    const dd = Math.floor(tm / 1440); date ??= addD(TODAY, dd); sH = [Math.floor((tm - dd * 1440) / 60), (tm - dd * 1440) % 60];
    pm = '__rel';
  });
  // 「早一点 / 快一点 / 多两点」不是时间
  if (!sH) cut(new RegExp('(?<![早快慢多少好大小高低差有些])(?:' + PER + '\\s*)?' + CLOCK), (m) => { pm = m[1] || null; sH = [cnum(m[2]), clockMin(m, 3)]; }, okClock);
  if (!pm) cut(/(凌晨|清晨|早上|早晨|上午|中午|午后|下午|傍晚|晚上|夜里)/, (m) => { pm = m[1]; if (!sH) per = m[1]; });
  if (evening && !pm) pm = '晚上';
  if (sH) {
    sH = toH(sH[0], sH[1], pm);
    cut(new RegExp('(?:到|至|-|－|~|～|—|–)\\s*(?:' + PER + '\\s*)?' + CLOCK + '?'), (m) => {
      const h = cnum(m[2]), min = clockMin(m, 3);
      let v = m[1] ? toH(h, min, m[1]) : h + min / 60;
      if (!m[1]) { if (sH >= 12 && v < 12) v += 12; while (v <= sH && v + 12 <= 24) v += 12; }
      if (v > sH && v <= 24) eH = v; }, okClock);
  }
  if (sH !== null && eH === null) cut(/(半|\d+(?:\.\d+)?|[一二两三四五六七八九十]+)\s*(?:个)?\s*(半)?\s*(?:小时|钟头|h\b|hr)/i, (m) => { eH = sH + (m[1] === '半' ? .5 : cnum(m[1])) + (m[2] ? .5 : 0); });
  if (sH !== null && eH === null) cut(/([一两二三])刻钟/, (m) => { eH = sH + cnum(m[1]) * .25; });
  if (sH !== null && eH === null) cut(new RegExp(NUM + '\\s*(?:分钟|min)'), (m) => { eH = sH + cnum(m[1]) / 60; });
  // 「…前」跟在日期 / 时间后面（被切掉的地方留了空格）也算截止，比如「10 点前给我反馈」「周四前把动效定下来」
  const isDue = cut(/(之前|以前|截止|ddl|DDL|前交|前完成|前提交|前)(?=\s|交|完成|提交|$)/, () => {}) || cut(/\s(之前|以前|前)(?![天面往台])/, () => {});
  // 只说了「下午 / 晚上」没说几点：截止 = 那一段开始之前（下午前 = 12 点前）；日程 = 占那一段（中午 11–14、下午 14–18、晚上 18–22）
  if (sH === null && (per || evening)) {
    const k = per || '晚上';
    if (isDue) { if (per) sH = { 凌晨: 6, 清晨: 8, 早上: 8, 早晨: 8, 上午: 8, 中午: 12, 午后: 12, 下午: 12, 傍晚: 17, 晚上: 18, 夜里: 22 }[k] ?? null; }
    else { const sp = { 凌晨: [0, 6], 清晨: [6, 8], 早上: [6, 8], 早晨: [6, 8], 上午: [8, 12], 中午: [11, 14], 午后: [13, 15], 下午: [14, 18], 傍晚: [17, 19], 晚上: [18, 22], 夜里: [22, 24] }[k]; if (sp) [sH, eH] = sp; }
  }
  // —— 地点：B201、A3-201、三教201、7号楼302、图书馆、学院楼 3 楼会议室 ——
  const who = findWho(s);
  cut(/(?:地点|地址|位置|会场)\s*[:：]\s*([^\s]{2,24})/, (m) => { place = m[1]; });
  if (!place) cut(/在家里?(?![人长具])/, () => { place = L('家', 'Home'); });
  if (!place) cut(/(腾讯会议|飞书会议|钉钉会议|Zoom|zoom|Teams|teams|Webex)\s*(?:会议号|会议ID|ID|id|号)?\s*[:：]?\s*(\d[\d -]{5,}\d)?/, (m) => { place = m[1] + (m[2] ? ' ' + m[2].replace(/\s/g, '') : ''); });
  if (!place) cut(new RegExp('(?:在|去|到|@)?\\s*((?<![A-Za-z])[A-Za-z]{1,2}\\d{0,2}[-－]?\\d{2,4}[A-Za-z]?(?![\\d:：])|[\\d一二三四五六七八九十]{1,2}(?:教|号楼|栋|幢)\\s?[A-Za-z]?\\d{2,4}|(?:' + UNIT + '){1,3}|' + PLACE_ONE + ')'),
    (m) => { place = m[1].trim(); },
    (m) => !/(高铁|动车|火车|航班|飞机|车次|班次)\s*$/.test(s.slice(0, m.index)));   // G102、MU5101 是车次航班，不是教室
  const notWho = (m) => !new RegExp(WHO_T + '|那里|那儿|这里|这儿|' + KIN).test(m[1]) && !/^[小老][一-龥]$/.test(m[1]);
  if (!place) cut(/在\s*([一-龥A-Za-z\d·]{2,8}?)\s*(?=看|吃|见|开|等|聚|玩|喝|买|逛|唱|集合|碰头|碰面|会合|上课|讨论|打|跑|拍|办|学习|自习|排练|彩排|练|上班|值班|面试|考试|答辩|聊|做|签)/, (m) => { place = m[1]; }, notWho);
  let softGo = '';
  if (!place) cut(/(去|到)\s*([一-龥A-Za-z\d·]{2,6}?)\s*(?=跑步|吃|玩|逛|看|买|游泳|健身|打|爬|旅游|拍|唱|喝|上课|集合|报到|签到|参观|复查|体检|拔牙|看病|办)/, (m) => { place = m[2]; softGo = m[1]; }, (m) => notWho([m[0], m[2]]));
  let title = s.replace(/\s+/g, ' ').trim().replace(/([一-鿿])\s+(?=[一-鿿])/g, '$1');
  for (let i = 0; i < 2; i++) title = title.replace(/^(?:记得|别忘了|提醒我|帮我|我要|我得|需要|有个|有一个|要|在|一会儿|一会|待会儿|待会|等会儿|等会|过一会儿|过会儿|过一会|回头)\s*/, '');
  title = title.replace(/^(交|去)\s*/, (x) => isDue ? '交' : x).replace(/[\s的了吧哦啊呢]+$/, '');
  if (isDue && !/^交/.test(title) && /^(报告|作业|论文)/.test(title)) title = '交' + title;
  if (softGo && title.replace(/^[去到]/, '').length <= 1) title = softGo + place + title.replace(/^[去到]/, '');
  title = title.replace(/([A-Za-z])\s+(?=[一-鿿])/g, '$1');
  let type = isDue ? 'due' : sH !== null && eH !== null ? 'event' : 'todo';
  if (isDue) { dueH = sH ?? 23.98; sH = null; if (!date) date = BASE; }
  const dSet = date !== null, eSet = eH !== null;
  // 没说上午下午、没说哪天的「7点」：早上 7 点已经过了、晚上 7 点还没到 → 就是今晚 7 点
  if (!isDue && !REP_ON && same(BASE, TODAY) && sH !== null && !date && !pm && sH >= 1 && sH < 12 && sH <= NOWH && sH + 12 > NOWH) { sH += 12; if (eH !== null) eH += 12; }
  if (!isDue && sH !== null) { if (!date) date = !same(BASE, TODAY) ? BASE : sH > NOWH ? TODAY : addD(TODAY, 1); if (eH === null) eH = sH; }   // 没说多久：就是一个时刻
  return { title, date, s: sH, e: eH, dueH, place, who, type, dSet, eSet };
}

const qa = $('#qa'), qin = $('#qin'), qType = $('#qa .type'), qRow = $('#qa .row2');
let qaState = null;
function openQA(opt = {}) {
  if (!open) return;
  hidePop();
  requestAnimationFrame(() => glass(qa, { r: 16 }));
  qaState = { fixed: opt.fixed || null, override: null, pick: null, page: 0 };
  qin.value = opt.text || ''; qa.classList.add('on'); qaState.tpick = null; qaState.ov = null; qaState.forcePick = false; preview();
  setTimeout(() => qin.focus(), 10);
}
function closeQA(keepGhost) { if (!qaState) return; qaState = null; qa.classList.remove('on'); qin.blur(); if (!keepGhost) dropGhost(); }
function current() {
  BASE = qaBase();
  let p; try { p = parse(qin.value); } finally { BASE = TODAY; }
  const f = qaState?.fixed, onDay = qaBase() !== TODAY;
  if (qaState?.tpick && p.titles?.includes(qaState.tpick)) p.title = qaState.tpick;
  p.ask = false;
  if (f) { p.date = f.date; if (p.type !== 'due') { p.s = f.s; p.e = f.e; p.type = f.e > f.s ? 'event' : 'todo'; } }
  else if (!p.dSet && onDay) { p.date = FOC; if (p.type === 'todo' && p.s !== null && p.e > p.s) p.type = 'event'; }   // 翻到某一天再新建、没写日子：就放那天
  else if (!p.dSet && p.type !== 'due' && qin.value.trim()) {
    // 没写哪天：不替用户猜。下面给一排日期，选了 → 进日程；不选 → 放进待办（时间留着，拖到时间轴上就排好了）
    p.ask = true;
    const pk = qaState?.pick;
    if (pk) { p.date = pk; p.type = p.s !== null && p.e > p.s ? 'event' : 'todo'; }
    else { p.date = null; p.type = 'todo'; }
  }
  const ov = qaState?.ov;
  if (ov) {
    if (ov.date) { p.date = ov.date; p.dSet = true; p.ask = false; if (p.type === 'todo' && p.s !== null && p.e > p.s) p.type = 'event'; }
    if (ov.time) { if (p.type === 'due') p.dueH = ov.time.s; else { p.s = ov.time.s; p.e = ov.time.e; if (p.e > p.s && p.date) p.type = 'event'; } }
    if ('place' in ov) p.place = ov.place;
    if ('who' in ov) p.who = ov.who;
  }
  if (qaState?.override) {
    const o = qaState.override;
    if (o === 'todo' && p.type === 'event') { /* 排了时间的待办 */ }
    if (o === 'event' && p.s === null) { p.s = p.dueH && p.dueH < 23 ? p.dueH : Math.ceil(NOWH + .5); p.e = p.s + 1; p.dueH = null; p.date ??= TODAY; }
    if (o === 'event') { p.date ??= TODAY; if (!(p.e > p.s)) p.e = Math.min(24, p.s + 1); }
    if (o === 'due') { p.dueH = p.s ?? 23.98; p.s = p.e = null; p.date ??= TODAY; }
    if (o === 'todo' && p.type === 'due') { p.dueH = null; }
    p.type = o;
  }
  return p;
}
// 日期离今天隔几周：「本周」「下周」「下下周」，让「下周日」和「这周日」一眼分得清
const wkTag = (d) => { if (Math.abs(d - TODAY) < DAY * 3) return ''; const w = Math.round((monday(d) - monday(TODAY)) / DAY / 7);
  return w === 0 ? L(' · 本周', ' · this week') : w === 1 ? L(' · 下周', ' · next week') : w === 2 ? L(' · 下下周', ' · in 2 weeks') : ''; };
const TYPE_NAME = EN ? { event: 'Event', todo: 'To-do', due: 'Due' } : { event: '日程', todo: '待办', due: '截止' };
function preview() {
  const p = current();
  qType.textContent = TYPE_NAME[p.type]; qType.className = 'type ' + p.type;
  const chips = [];
  if (p.date && !p.ask) chips.push(`<span class="chip ed${qaState?.forcePick ? ' on' : ''}" data-ed="date" title="${L('点一下选日子 · 滚轮前后挪一天', 'Click to pick · scroll to shift a day')}">${p.rep ? L('从', 'from ') : ''}${dname(p.date)}${wkTag(p.date)}${p.rep ? L(' 开始', '') : ''}</span>`);
  if (p.type === 'due') chips.push(`<span class="chip hot ed" data-ed="time" data-v="${fmt(p.dueH)}">${L(fmt(p.dueH) + ' 截止', 'Due ' + fmt(p.dueH))}</span>`);
  else if (p.s !== null) chips.push(p.e > p.s ? `<span class="chip ed" data-ed="time" data-v="${fmt(p.s)}-${fmt(p.e)}">${fmt(p.s)}–${fmt(p.e)}</span>` : `<span class="chip ed" data-ed="time" data-v="${fmt(p.s)}">${fmt(p.s)}${L(' · 时刻', ' · at')}</span>`);
  else chips.push(`<span class="chip dim">${p.date ? L('没定几点 · 放进那天的待办', 'No time · to-do for that day') : L('不定时间 · 放进待办列表', 'No time · goes to the to-do list')}</span>`);
  if (p.place) chips.push(`<span class="chip ed" data-ed="place" data-v="${esc(p.place)}">${esc(p.place)}</span>`);
  else if (qin.value.trim() && p.type !== 'due') chips.push(`<span class="chip ed addpl" data-ed="place" data-v="">${L('＋地点', '+ place')}</span>`);
  if (p.who) chips.push(`<span class="chip ed who" data-ed="who" data-v="${esc(p.who)}">${ICON.who}${esc(p.who)}</span>`);
  if (p.rep) chips.push(`<span class="chip rep">${esc(repText({ rule: p.rep.rule, until: p.rep.until && ymd(p.rep.until), count: p.rep.count }))}</span>`);
  if (!qin.value.trim()) { chips.length = 0; chips.push(`<span class="chip dim">${L('一句话写下要做的事', 'Type what to do')}</span>`, `<button class="chip lnk" data-imp>${L('导入课程表…', 'Import timetable…')}</button>`); }
  const sig = chips.join('');
  if (qRow.dataset.sig !== sig) { qRow.dataset.sig = sig; qRow.innerHTML = sig + L('<span class="hint"><kbd>Enter</kbd>加入　<kbd>Tab</kbd>换类型　<span class="esc" data-qx="1"><kbd>Esc</kbd>取消</span></span>', '<span class="hint"><kbd>Enter</kbd> add　<kbd>Tab</kbd> type　<span class="esc" data-qx="1"><kbd>Esc</kbd> cancel</span></span>'); }
  renderPick(qaState?.forcePick ? p : p.ask && p.type !== 'due' ? p : null);
  renderTitles(p);
  // 时间轴上同步显示影子
  if (qaState?.fixed) return;
  if (p.date && same(p.date, FOC) && p.s !== null && Math.round(Z.x) === 0) showGhost({ x: G.GX + 2, w: G.DX1 - G.GX - 4, y: (h) => G.yD(h) - DSM.x }, p.s, p.e, p.title || L('新日程', 'New event'));
  else dropGhost();
}
// 长消息认出好几个可能的标题：列出来点一下换；不点就用第一个
const qRow4 = $('#qa .row4');
function renderTitles(p) {
  const ts = p.titles && p.titles.length > 1 ? p.titles : null;
  const k = ts ? ts.join('\u0001') + '\u0002' + p.title : '';
  if (qRow4.dataset.k === k) return;
  qRow4.dataset.k = k;
  qRow4.innerHTML = ts ? `<span class="qlab">${L('标题', 'Title')}</span>` + ts.map((t) => `<button class="tc${t === p.title ? ' on' : ''}" data-t="${esc(t)}">${esc(t)}</button>`).join('') + `<span class="note">${L('不对就点一下换', 'Click to change')}</span>` : '';
}
qRow4.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-t]'); if (!b || !qaState) return;
  e.preventDefault(); qaState.tpick = b.dataset.t; preview(); qin.focus();
});
// 选日期那一排：一次显示 7 天，› ‹ 翻一周；↓ ↑ 也能选
const qRow3 = $('#qa .row3');
function renderPick(p) {
  if (!p) { if (qRow3.innerHTML) { qRow3.dataset.k = ''; qRow3.innerHTML = ''; } return; }
  const pk = qaState.forcePick ? p.date : qaState.pick, pg = qaState.page || 0, k = 'p' + pg + (qaState.forcePick ? 'f' : '');
  if (qRow3.dataset.k !== k) {
    qRow3.dataset.k = k;
    let h = `<span class="qlab">${L('哪天？', 'When?')}</span>`;
    if (pg > 0) h += `<button class="pick nav" data-pg="-1" title="${L('前一周', 'Previous week')}">‹</button>`;
    for (let i = 0; i < 7; i++) {
      const n = pg * 7 + i, d = addD(TODAY, n);
      const name = n === 0 ? L('今天', 'Today') : n === 1 ? L('明天', 'Tmrw') : n === 2 && !EN ? '后天' : wdn(wdOf(d));
      h += `<button class="pick" data-pk="${+d}">${name}${n > 1 ? `<small>${EN ? d.getDate() : (d.getMonth() + 1) + '/' + d.getDate()}</small>` : ''}</button>`;
    }
    h += `<button class="pick nav" data-pg="1" title="${L('后一周', 'Next week')}">›</button>`;
    h += qaState.forcePick ? `<span class="note">${L('换一天', 'Pick another day')}</span>` : `<span class="note">${L('选了进日程 · 不选放进待办　<kbd>↓</kbd><kbd>↑</kbd>', 'Pick a day → calendar · none → to-do　<kbd>↓</kbd><kbd>↑</kbd>')}</span>`;
    qRow3.innerHTML = h;
  }
  for (const b of qRow3.querySelectorAll('[data-pk]')) b.classList.toggle('on', !!pk && +b.dataset.pk === +pk);
}
function setPick(d) {
  qaState.pick = d; qaState.override = null;
  if (d) qaState.page = Math.floor(Math.round((d - TODAY) / DAY) / 7);
  preview(); qin.focus();
}
qRow3.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });   // 不抢输入框的焦点
qRow3.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || !qaState) return;
  if (b.dataset.pg) { qaState.page = Math.max(0, (qaState.page || 0) + +b.dataset.pg); qRow3.dataset.k = ''; preview(); qin.focus(); return; }
  const d = new Date(+b.dataset.pk);
  if (qaState.forcePick) { (qaState.ov ||= {}).date = d; qaState.forcePick = false; qRow3.dataset.k = ''; preview(); qin.focus(); return; }
  setPick(qaState.pick && same(qaState.pick, d) ? null : d);   // 再点一下 = 不选
});
qin.addEventListener('input', preview);
qin.addEventListener('paste', (e) => {
  const t = e.clipboardData?.getData('text/plain') || '';
  if (!/\n/.test(t.trim())) return;
  e.preventDefault();
  const v = t.trim().split(/\s*\r?\n\s*/).filter(Boolean).join(' ｜ ');
  const a = qin.selectionStart, b = qin.selectionEnd;
  qin.value = qin.value.slice(0, a) + v + qin.value.slice(b);
  qin.selectionStart = qin.selectionEnd = a + v.length;
  if (qaState) { qaState.tpick = null; qaState.ov = null; }
  preview();
});
qType.addEventListener('click', () => cycleType());
function cycleType() { const order = ['event', 'todo', 'due'], cur = current().type; qaState.override = order[(order.indexOf(cur) + 1) % 3]; preview(); qin.focus(); }
qin.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') { closeQA(); log(L('取消新建', 'Cancelled')); }
  if (e.key === 'Tab') { e.preventDefault(); cycleType(); }
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && qRow3.dataset.k) {
    e.preventDefault();
    const n = qaState.pick ? Math.round((qaState.pick - TODAY) / DAY) : -1, m = n + (e.key === 'ArrowDown' ? 1 : -1);
    setPick(m < 0 ? null : addD(TODAY, m));
  }
  if (e.key === 'Enter' && !e.isComposing) commit();
});
function commit() {
  const p = current();
  if (!p.title.trim()) { anim(qa, [{ translate: '-6px 0' }, { translate: '6px 0' }, { translate: '0 0' }], { duration: 220 }); return; }
  const it = p.rep ? createSeries(p) : add({ type: p.type === 'event' ? 'event' : 'todo', title: p.title, place: p.place, who: p.who || '', date: p.date,
    s: p.type === 'due' ? null : p.s, e: p.type === 'due' ? null : p.e, dueH: p.type === 'due' ? p.dueH : null, est: p.s === null ? .5 : undefined });
  if (!it) { anim(qa, [{ translate: '-6px 0' }, { translate: '6px 0' }, { translate: '0 0' }], { duration: 220 }); return; }
  closeQA(true); dropGhost();
  rebuild();
  // 加在哪天就带你去哪天的日视图（不在眼前的日子：拉远 → 换到那天 → 缩回来），落地时它弹一下
  if (it.date) setTimeout(() => travelTo(it.date, () => landOn(it)), 60);
  else { if (Math.round(Z.x) !== 0) zoomTo(0); setTimeout(() => landOn(it), Math.round(Z.x) !== 0 ? 500 : 0); }
  log(L(`加入${TYPE_NAME[p.type]}「${p.title}」`, `Added ${TYPE_NAME[p.type]} “${p.title}”`) + `${p.date ? ' · ' + dname(p.date) : ''}${p.s !== null && p.type !== 'due' ? ' ' + fmt(p.s) : ''}`);
}
$('#add').addEventListener('click', () => openQA());
$('#qx').addEventListener('click', () => { closeQA(); log(L('点 × → 取消新建', 'Clicked × → cancelled')); });
// 点日期 → 下面出一排日子换；点钟点 / 地点 → 原地变成输入框，回车或点别处就生效，Esc 不改
qRow.addEventListener('pointerdown', (e) => { if (e.target.closest('[data-ed]')) e.preventDefault(); });
qRow.addEventListener('wheel', (e) => {
  const c = e.target.closest('[data-ed="date"], [data-ed="time"]'); if (!c || !qaState) return;
  e.preventDefault(); e.stopPropagation();
  const t = performance.now(); if (t - (qaState.wT || 0) < 70) return; qaState.wT = t;   // 触控板一下来一串，压一压
  const dir = e.deltaY > 0 ? 1 : -1, k = c.dataset.ed, p = current(), ov = (qaState.ov ||= {});
  if (k === 'date') ov.date = addD(p.date || TODAY, dir);
  else if (p.type === 'due') ov.time = { s: clamp(p.dueH + dir * .25, 0, 23.75), e: null };
  else if (p.s !== null) { const len = (p.e ?? p.s) - p.s, s0 = clamp(Math.round((p.s + dir * .25) * 4) / 4, 0, 24 - Math.max(len, .25)); ov.time = { s: s0, e: s0 + len }; }
  qRow.dataset.sig = ''; preview();
  const n = qRow.querySelector(`[data-ed="${k}"]`);
  if (n) anim(n, [{ transform: `translateY(${dir * 3}px)`, opacity: .6 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'cubic-bezier(.2,1,.3,1)' });
}, { passive: false });
qRow.addEventListener('click', (e) => {
  const c = e.target.closest('[data-ed]'); if (!c || !qaState) return;
  const k = c.dataset.ed;
  if (k === 'date') {
    qaState.forcePick = !qaState.forcePick;
    const p = current(); qaState.page = p.date ? Math.max(0, Math.floor(Math.round((d0(p.date) - TODAY) / DAY) / 7)) : 0;
    qRow3.dataset.k = ''; preview(); qin.focus(); return;
  }
  const inp = document.createElement('input');
  inp.className = 'chipin'; inp.value = c.dataset.v || ''; inp.placeholder = k === 'time' ? L('如 14:00-15:30', 'e.g. 14:00-15:30') : k === 'who' ? L('和谁', 'With whom') : L('地点', 'Place');
  inp.style.width = Math.max(90, c.offsetWidth + 24) + 'px';
  c.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = (save) => {
    if (done) return; done = true;
    if (save) {
      const v = inp.value.trim(), ov = (qaState.ov ||= {});
      if (k === 'place' || k === 'who') ov[k] = v;
      else if (v) {
        const m = v.match(/(\d{1,2})\s*[:：.]\s*(\d{2})\s*(?:[-–~至到]\s*(\d{1,2})\s*[:：.]\s*(\d{2}))?/);
        let t = m ? { s: +m[1] + +m[2] / 60, e: m[3] ? +m[3] + +m[4] / 60 : null } : null;
        if (!t) { const q = parse(v); if (q.s !== null) t = { s: q.s, e: q.e }; else if (q.dueH !== null) t = { s: q.dueH, e: null }; }
        if (t && t.s >= 0 && t.s < 24) ov.time = { s: t.s, e: t.e > t.s ? t.e : t.s };
      }
    }
    qRow.dataset.sig = ''; preview(); qin.focus();
  };
  inp.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); finish(true); } if (ev.key === 'Escape') { ev.preventDefault(); finish(false); } });
  inp.addEventListener('blur', () => finish(true));
});
qRow.addEventListener('click', (e) => { if (e.target.closest('[data-imp]')) { closeQA(); openImp(); return; } if (e.target.closest('[data-qx]')) { closeQA(); log(L('点「取消」→ 取消新建', 'Clicked “cancel” → cancelled')); } });
$('header').addEventListener('pointerdown', (e) => { if (qaState && !e.target.closest('#qa, #add')) closeQA(); });

// ---------- 面板开合 ----------
const panel = $('#panel'), inner = $('#inner'), scrim = $('#scrim');
let PH = 560, open = false;
function sizePanel() { PH = clamp(innerHeight - 100, 420, 600); panel.style.setProperty('--ph', PH + 'px'); }
function applyP(p) {
  const over = p - 1, y = over > 0 ? 34 * (1 - Math.exp(-over * 3.5)) : over * (PH + 70);
  panel.style.transform = `translate(-50%, ${y}px)`;
  panel.style.visibility = p > 0.002 ? 'visible' : 'hidden';
  scrim.style.opacity = clamp(p, 0, 1); scrim.style.visibility = p > 0.002 ? 'visible' : 'hidden';
  const q = clamp(p, 0, 1);
  inner.style.opacity = clamp((q - .12) / .55, 0, 1);
  inner.style.transform = `translateY(${-(1 - q) * 26}px)`;
  if (p <= 0.002 && !open && Z.x !== 0) { zGoal = 0; Z.set(0); }
  if (p <= 0.002 && !open) hideWin();
}
const P = new Motion(0, applyP);
function openPanel(v) { open = true; hideCtx(); P.spring(1, { k: 240, c: 22, v }); log(L('面板打开', 'Panel opened')); }
function closePanel(from) {
  if (!open && P.target === 0) return;
  open = false; tip.classList.remove('on'); closeQA(); hidePop(); if (typeof hideClr === 'function') { hideClr(); closeImp(); }
  P.tween(0, 80 + 150 * clamp(P.x, 0, 1), (t) => t * t * (2.2 - 1.2 * t));
  if (from) log(from);
}
scrim.addEventListener('mousedown', (e) => { if (e.button === 0) closePanel(L('点了外面 → 收起', 'Clicked outside → closed')); });
const foot = $('footer');
foot.addEventListener('pointerdown', (e) => {
  if (!open) return;
  foot.setPointerCapture(e.pointerId);
  const y0 = e.clientY, samples = []; P.stop();
  const mv = (ev) => { const dy = ev.clientY - y0; samples.push([performance.now(), ev.clientY]); if (samples.length > 8) samples.shift(); P.set(dy < 0 ? 1 + dy / (PH + 70) : 1 + dy / (PH + 70) * .5); };
  const up = () => { foot.removeEventListener('pointermove', mv); foot.removeEventListener('pointerup', up); foot.removeEventListener('pointercancel', up);
    const v = velocity(samples); if (P.x < .72 || v < -.45) closePanel(L('往上拖把手 → 收起', 'Dragged the handle up → closed')); else P.spring(1, { k: 260, c: 24, v: v * 1000 / (PH + 70) }); };
  foot.addEventListener('pointermove', mv); foot.addEventListener('pointerup', up); foot.addEventListener('pointercancel', up);
});
function velocity(s) { if (s.length < 2) return 0; const now = performance.now(), r = s.filter(([t]) => now - t < 100), a = r[0] || s[s.length - 2], b = s[s.length - 1];
  return b[0] - a[0] > 0 ? (b[1] - a[1]) / (b[0] - a[0]) : 0; }

function hideCtx() {}
addEventListener('contextmenu', (e) => e.preventDefault());

// ---------- 面板里的按键 ----------
addEventListener('keydown', (e) => {
  if (!open || e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape' && IMP) { closeImp(); return; }
  if (e.key === 'Escape') { if (clrOn) hideClr(); else if (popId !== null) hidePop(); else if (qaState) closeQA(); else closePanel(L('Esc → 收起', 'Esc → closed')); }
  if (clrOn || IMP) return;
  if (e.key === 'n' || e.key === 'N' || e.key === '+') { e.preventDefault(); openQA(); }
  if (/^[1-4]$/.test(e.key)) zoomTo(+e.key - 1);
  if ((e.key === 't' || e.key === 'T') && !qaState) goToday();
});

// ---------- 悬停提示 ----------
const tip = $('#tip');
stage.addEventListener('mousemove', (e) => {
  const el = e.target.closest('[data-tip]');
  if (!el || !open || ghost || dragging || $('.dragpill') || popId !== null) { tip.classList.remove('on'); return; }
  tip.textContent = el.dataset.tip;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.min(innerWidth - r.width - 8, e.clientX + 14) + 'px';
  tip.style.top = Math.min(innerHeight - r.height - 8, e.clientY + 16) + 'px';
  tip.classList.add('on');
});
stage.addEventListener('mouseleave', () => tip.classList.remove('on'));

// ---------- 拖动时间轴上的块：改时间；待办拖回右边 = 取消排期 ----------
let draggedAt = 0, dragging = false;
function revealH(h) {   // 让日视图滚到能看见 h 点
  const y = G.yD(h) - DSM.x;
  if (y < 30 || y > G.H - 60) { dsGoal = clamp(G.yD(h) - G.DTOP - G.H * .3, 0, G.DMAX); DSM.spring(dsGoal, { k: 220, c: 30 }); }
}
function dragEv(e, el) {
  const it = ITEMS.find((x) => x.id === +el.dataset.id);
  const lv = Math.round(Z.x);
  if (!it || Math.abs(Z.x - lv) > .05 || lv > 1) return;
  e.preventDefault();
  const due = it.isDue, sx = e.clientX, sy = e.clientY, len = due ? 0 : it.e - it.s, s0 = slotAt(stageXY(e)), grab = s0 ? s0.h - (due ? it.dueH : it.s) : 0;
  const zone = layers[0].querySelector('.dropzone');
  let moving = false, slot = null, range = null, toList = false;
  const mv = (ev) => {
    if (!moving) { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return; moving = dragging = true; el.classList.add('lifted'); tip.classList.remove('on'); hidePop(); }
    const p = stageXY(ev);
    toList = !due && lv === 0 && p.x > G.DX1 + 24;
    zone && zone.classList.toggle('on', toList && it.type === 'todo');
    if (toList) { slot = null; dropGhost(); return; }
    slot = slotAt(p);
    if (slot && due) { const h = clamp(snap(slot.h - grab), T0, 23.75); range = [h, h]; showGhost(slot, h, h, it.title + L(' · 截止', ' · due')); }   // 截止：拖到哪就几点截止
    else if (slot) { const s = clamp(snap(slot.h - grab), T0, T1 - len); range = [s, s + len]; showGhost(slot, s, s + len, it.title); }
    else { range = null; dropGhost(); }
  };
  const up = () => {
    removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
    zone && zone.classList.remove('on');
    if (!moving) return;
    draggedAt = performance.now(); dragging = false; el.classList.remove('lifted');
    if (toList) {
      dropGhost();
      if (it.type !== 'todo') { anim(el, [{ translate: '-5px 0' }, { translate: '5px 0' }, { translate: '0 0' }], { duration: 220 }); log(L('日程不能放进待办列表（待办才可以）', 'Events can’t go into the to-do list (only to-dos can)')); return; }
      it.s = it.e = null; it.date = null; rebuild();
      const td = $(`.td[data-id="${it.id}"]`); if (td) anim(td, [{ background: 'var(--accent-soft)' }, { background: 'transparent' }], { duration: 900 });
      log(L(`「${it.title}」放回了待办列表`, `“${it.title}” is back in the to-do list`)); return;
    }
    if (slot && range && due) { dropGhost(); const before = snapIt(it); it.date = slot.date; it.dueH = range[0]; rebuild(); if (it.ser) askSeries(it, before);
      log(L(`「${it.title}」改成 ${dname(it.date)} ${fmt(it.dueH)} 截止`, `“${it.title}” → due ${dname(it.date)} ${fmt(it.dueH)}`)); return; }
    if (slot && range) { dropGhost(); schedule(it, slot.date, range[0], range[1]); return; }
    dropGhost(); log(L('没放到时间轴上，取消', 'Not dropped on the timeline → cancelled'));
  };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
}

// ---------- 详情卡：点一下日程，从悬停提示「长」成一张卡 ----------
const pop = $('#pop');
let popId = null;
const ICON = {
  clock: '<svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5.6"/><path d="M7 4.2V7l1.9 1.2"/></svg>',
  who: '<svg viewBox="0 0 14 14"><circle cx="7" cy="4.8" r="2.3"/><path d="M2.6 12.3c.6-2.5 2.3-3.8 4.4-3.8s3.8 1.3 4.4 3.8"/></svg>',
  pin: '<svg viewBox="0 0 14 14"><path d="M7 12.6s4-3.6 4-6.6a4 4 0 0 0-8 0c0 3 4 6.6 4 6.6z"/><circle cx="7" cy="6" r="1.4"/></svg>',
  rep: '<svg viewBox="0 0 14 14"><path d="M2.5 6V5a2 2 0 0 1 2-2h7M9.5 1l2 2-2 2M11.5 8v1a2 2 0 0 1-2 2h-7M4.5 13l-2-2 2-2"/></svg>',
  flag: '<svg viewBox="0 0 14 14"><path d="M3 12.5V2M3 2.5h7l-1.5 2.5L10 7.5H3"/></svg>',
};
const longDur = (h) => { const m = Math.round(Math.abs(h) * 60); if (m < 60) return m + L(' 分钟', ' min'); if (m < 1440) return Math.floor(m / 60) + L(' 小时', ' hr') + (m % 60 ? ' ' + (m % 60) + L(' 分', ' min') : ''); return Math.round(m / 1440) + L(' 天', ' days'); };
const STAR = '<svg viewBox="0 0 12 12"><path d="M6 1.2l1.45 3 3.3.42-2.43 2.28.62 3.27L6 8.6 3.06 10.17l.62-3.27L1.25 4.62l3.3-.42z"/></svg>';
// 一排 5 颗星：点第几颗就是几星，再点同一颗 = 清掉
// 星数：没打过分的，不定时刻的待办默认 2 星；排了时刻的、截止的默认 0 星（最低）
const priOf = (it) => it.pri ?? (it.type === 'todo' && it.s === null && it.dueH === null ? 2 : 0);
const starsHTML = (it, cls) => `<span class="${cls}" title="${L('重要程度：点星星打分，再点一次清掉', 'Priority: click a star, click again to clear')}">${[1, 2, 3, 4, 5].map((k) => `<button data-star="${k}" class="${k <= priOf(it) ? 'on' : ''}">${STAR}</button>`).join('')}</span>`;
function setStars(it, k) {
  it.pri = priOf(it) === k ? 0 : k;   // 再点同一颗 = 清成 0 星（不会再回到默认 2 星）
  if (popId === it.id) { pop.innerHTML = popHTML(it); glass(pop, { r: 18 }); }
  reorderTodos();
  log(it.pri ? L(`「${it.title}」${it.pri} 星`, `“${it.title}” ${it.pri} star${it.pri > 1 ? 's' : ''}`) : L(`「${it.title}」清掉了星星`, `“${it.title}” stars cleared`));
}
function popHTML(it) {
  const at = (h) => +it.date + h * 36e5, now = +NOW;
  let kind = 'event', kname = L('日程', 'Event'), rel = '', hot = false;
  if (it.isDue) { kind = 'due'; kname = L('截止', 'Due'); const d = (at(it.dueH) - now) / 36e5; rel = it.done ? L('已完成', 'Done') : d > 0 ? L(`还有 ${longDur(d)} 截止`, `Due in ${longDur(d)}`) : L('已过截止', 'Overdue'); hot = !it.done && d > 0 && d < 24; }
  else {
    if (it.type === 'todo') { kind = 'todo'; kname = L('待办', 'To-do'); } else if (it.next) { kind = 'next'; kname = L('下一件', 'Up next'); }
    const a = (at(it.s) - now) / 36e5, b = (at(it.e) - now) / 36e5;
    rel = it.type === 'todo' && it.done ? L('已完成', 'Done') : !it.date || it.s === null ? '' : !(it.e > it.s) ? (a > 0 ? L(`还有 ${longDur(a)}`, `In ${longDur(a)}`) : L('已过', 'Passed')) : a > 0 ? L(`${longDur(a)}后开始`, `Starts in ${longDur(a)}`) : b > 0 ? L(`进行中 · 还剩 ${longDur(b)}`, `Now · ${longDur(b)} left`) : L('已结束', 'Ended');
    hot = a > 0 && a < 1;
  }
  const ED = 'contenteditable="plaintext-only" spellcheck="false"';
  let rows = `<div class="row">${ICON.clock}<span class="ed" ${ED} data-f="when" title="${L('点一下改时间，可以直接打「后天下午3点到5点」', 'Click to change, e.g. “Fri 3pm-5pm”')}">${whenHTML(it)}</span>${it.isDue ? '' : `<span class="ed dur" ${ED} data-f="dur" title="${L('时长：点一下直接打（2h、1h30、90分钟、一个半小时、+30），或者在上面滚滚轮', 'Duration: type (2h, 1h30, 90m, +30) or scroll here')}">${durTxt(it)}</span>`}</div><div class="ehint"></div>`;
  rows += `<div class="row">${ICON.pin}<span class="ed" ${ED} data-f="place" data-ph="${L('添加地点', 'Add a place')}">${esc(it.place)}</span></div>`;
  if (it.type === 'todo') rows += `<div class="row">${ICON.flag}${starsHTML(it, 'stars')}</div>`;
  if (it.who) rows += `<div class="row">${ICON.who}<span class="ed" ${ED} data-f="who" data-ph="${L('和谁', 'With whom')}">${esc(it.who)}</span></div>`;
  if (serOf(it)) rows += `<div class="row">${ICON.rep}<span>${esc(repText(serOf(it)))}</span></div>`;
  else if (it.rep) rows += `<div class="row">${ICON.rep}<span>${L(`每周${WD[wdOf(it.date)]}重复`, `Every ${WD_EN[wdOf(it.date)]}`)}</span></div>`;
  if (it.isDue && it.routine) rows += `<div class="row">${ICON.flag}<span>${L('每周固定的作业', 'Weekly assignment')}</span></div>`;
  const acts = (it.type === 'todo' ? `<button class="pri" data-pa="done">${it.done ? L('标记未完成', 'Mark not done') : L('标记完成', 'Mark done')}</button>` : '')
    + `<button data-pa="copy">${L('复制', 'Copy')}</button><button class="del" data-pa="del">${L('删除', 'Delete')}</button>`;
  return `<div class="top"><button class="kind ${kind}" data-pa="kind" title="${L('点一下切换：日程 → 待办 → 截止', 'Click to switch: event → to-do → due')}">${kname}</button><span class="rel${hot ? ' hot' : ''}">${rel}</span>
      <button class="xbtn" data-pa="x" title="${L('关闭（Esc）', 'Close (Esc)')}"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></button></div>
    <h3 class="ed${it.type === 'todo' && it.done ? ' done-t' : ''}" ${ED} data-f="title" data-ph="${L('标题', 'Title')}">${esc(it.title)}</h3>${rows}<div class="acts">${acts}</div>`;
}
const whenHTML = (it) => !it.date ? `<span class="dim">${L('没定日子 · 点一下写，比如「明天下午」', 'No date · click to set, e.g. “tomorrow 3pm”')}</span>` : it.s === null && !it.isDue ? `${dname(it.date)}` : it.isDue ? `${dname(it.date)}　` + L(`<b>${fmt(it.dueH)}</b> 截止`, `due <b>${fmt(it.dueH)}</b>`) : `${dname(it.date)}　<b>${it.e > it.s ? fmt(it.s) + '–' + fmt(it.e) : fmt(it.s)}</b>`;
// 时长：「2h」「1h30」「90分钟」「一个半小时」「三刻钟」「2:30」；光一个数，12 以内算小时、再大算分钟；「+30」「-15」在原来的基础上加减
const durTxt = (it) => it.e > it.s ? dur(it.e - it.s) : L('时刻', 'point');
function durOf(v, cur) {
  v = v.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[＋]/g, '+').replace(/[－—]/g, '-').replace(/\s+/g, '').toLowerCase();
  let sign = 0; if (/^[+-]/.test(v)) { sign = v[0] === '+' ? 1 : -1; v = v.slice(1); }
  let h = null, m;
  if (/^(时刻.*|0|无|没有|point.*)$/.test(v)) return 0;
  if ((m = v.match(/^(\d{1,2}):(\d{2})$/))) h = +m[1] + m[2] / 60;
  else if (/^\d+(\.\d+)?$/.test(v)) h = sign ? +v / 60 : +v <= 12 ? +v : +v / 60;   // 「+30」是加 30 分钟
  else {
    let hit = false; h = 0;
    v = v.replace(/(半|\d+(?:\.\d+)?|[零〇一二两三四五六七八九十]+)个?(半)?(?:小时|钟头|hours?|hrs?|h)(半)?/, (_, n, a, b) => { h += (n === '半' ? .5 : cnum(n)) + (a || b ? .5 : 0); hit = true; return ''; });
    v = v.replace(/([一二两三1-3])刻钟?/, (_, n) => { h += cnum(n) * .25; hit = true; return ''; });
    v = v.replace(/(\d+|[零〇一二两三四五六七八九十]+)(分钟|分|minutes?|mins?|m)?$/, (_, n, u) => { if (!u && !hit) return _; h += cnum(n) / 60; hit = true; return ''; });
    if (!hit || v.replace(/[,，和又零]/g, '') !== '' || isNaN(h)) return null;
  }
  if (sign) h = cur + sign * h;
  h = Math.round(h * 12) / 12;
  return h >= 0 && !isNaN(h) ? h : null;
}
// 改时间时框里放的是一句能被识别的话，改哪部分都行
const whenText = (it) => { if (!it.date) return ''; if (it.s === null && !it.isDue) return dname(it.date); const near = [0, 1, EN ? 1 : 2].some((n) => same(it.date, addD(TODAY, n))), d = near ? dname(it.date) : md(it.date);
  return it.isDue ? `${d} ${fmt(it.dueH)}${L('前', '')}` : it.e > it.s ? `${d} ${fmt(it.s)}-${fmt(it.e)}` : `${d} ${fmt(it.s)}`; };
// 按输入的话算出新的日期和时间；什么都没认出来就返回 null
function whenFrom(it, v) {
  const p = parse(v), hasT = p.s !== null || (p.type === 'due' && p.dueH !== 23.98);
  if (!p.dSet && !hasT) return null;
  const date = p.dSet ? p.date : it.date;
  if (it.isDue) return { date, dueH: hasT ? (p.s ?? p.dueH) : it.dueH };
  let s = it.s, e = it.e;
  if (p.s !== null) { s = p.s; e = p.eSet ? p.e : Math.min(24, p.s + (it.e - it.s)); }
  if (e < s) e = s;
  return { date, s, e };
}
// 详情卡里的「改」：点标题 / 时间 / 地点，Enter 或点别处保存，Esc 放弃
pop.addEventListener('focusin', (e) => {
  const f = e.target.closest?.('.ed'); if (!f || popId === null) return;
  f._it = ITEMS.find((x) => x.id === popId);
  if (f.dataset.f === 'when' && f._it) f.textContent = whenText(f._it);
  f._orig = f.textContent;
  tip.classList.remove('on');
  requestAnimationFrame(() => { const r = document.createRange(); r.selectNodeContents(f); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); });
});
pop.addEventListener('input', (e) => {
  const f = e.target.closest?.('.ed'); if (!f || !f._it) return;
  if (f.dataset.f === 'dur') return durHint(f);
  if (f.dataset.f !== 'when') return;
  const r = whenFrom(f._it, f.textContent), h = f.parentNode.nextElementSibling;
  if (!h || !h.classList.contains('ehint')) return;
  h.classList.toggle('bad', !r);
  h.innerHTML = !r ? L('没认出日期或时间', 'No date or time found')
    : '→ ' + dname(r.date) + '　<b>' + (r.dueH !== undefined ? L(fmt(r.dueH) + ' 截止', 'due ' + fmt(r.dueH)) : `${fmt(r.s)}–${fmt(r.e)}`) + '</b>' + (r.s !== undefined ? '　' + dur(r.e - r.s) : '');
});
pop.addEventListener('keydown', (e) => {
  const f = e.target.closest?.('.ed'); if (!f) return;
  e.stopPropagation();
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); f.blur(); }
  if (e.key === 'Escape') { e.preventDefault(); f._cancel = true; f.blur(); }
  // 时长框里按 ↑↓：每下 15 分钟
  if (f.dataset.f === 'dur' && f._it && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault(); const it = f._it, cur = durOf(f.textContent, it.e - it.s) ?? it.e - it.s;
    const d = clamp(Math.round(cur * 4) / 4 + (e.key === 'ArrowDown' ? .25 : -.25), 0, 24 - it.s);   // 跟滚轮同向：往下 = 变长
    f.textContent = d ? dur(d) : L('时刻', 'point'); durHint(f);
    const r = document.createRange(); r.selectNodeContents(f); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  }
});
function durHint(f) {
  const it = f._it, h = f.parentNode.nextElementSibling; if (!h || !h.classList.contains('ehint')) return;
  const d = durOf(f.textContent, it.e - it.s); h.classList.toggle('bad', d === null);
  h.innerHTML = d === null ? L('没认出时长，比如 2h、1h30、90分钟、+30', 'Try 2h, 1h30, 90m, +30')
    : !d ? L('→ 只是一个时刻　', '→ point in time　') + `<b>${fmt(it.s)}</b>` : L('→ 开始不动　', '→ ') + `<b>${fmt(it.s)}–${fmt(Math.min(24, it.s + d))}</b>　${dur(Math.min(24, it.s + d) - it.s)}` + (it.s + d > 24 ? L('（最晚到 24:00）', ' (capped at 24:00)') : '');
}
// 改完一处，卡片上别的地方（时间、时长、还有多久）也跟着变
function syncPop(it, skip) {
  const w = pop.querySelector('[data-f="when"]'), d = pop.querySelector('[data-f="dur"]');
  if (w && w !== skip) w.innerHTML = whenHTML(it);
  if (d && d !== skip && !it.isDue) d.textContent = durTxt(it);
  const rel = pop.querySelector('.rel'), fresh = document.createElement('div'); fresh.innerHTML = popHTML(it);
  const nr = fresh.querySelector('.rel'); if (rel && nr) { rel.className = nr.className; rel.textContent = nr.textContent; }
}
// 在时间那一行上滚滚轮：改时长，每格 15 分钟（按住 Shift 是 5 分钟），开始时间不动
// 整行都算，不只是时长那几个字——滚一格时间文字变长，时长会被挤走，鼠标就不在上面了
pop.addEventListener('wheel', (e) => {
  const row = e.target.closest?.('.row'), f = row?.querySelector('[data-f="dur"]');
  const dueIt = popId !== null && row?.querySelector('[data-f="when"]') && !row.contains(document.activeElement) && ITEMS.find((x) => x.id === popId && x.isDue);
  if (dueIt) {   // 截止：滚一格挪 15 分钟（Shift 5 分钟）
    e.preventDefault(); e.stopPropagation();
    const st = e.shiftKey ? 1 / 12 : .25, h = clamp(Math.round(dueIt.dueH / st) * st + (e.deltaY > 0 ? st : -st), 0, 23.98);
    if (Math.abs(h - dueIt.dueH) < 1e-6) return;
    dueIt.dueH = h; rebuild(); derive(dueIt); syncPop(dueIt);
    clearTimeout(pop._lt); pop._lt = setTimeout(() => log(L(`「${dueIt.title}」改成 ${fmt(h)} 截止`, `“${dueIt.title}” → due ${fmt(h)}`)), 400);
    return;
  }
  if (!f || popId === null || row.contains(document.activeElement)) return;
  const it = ITEMS.find((x) => x.id === popId); if (!it || it.isDue) return;
  e.preventDefault(); e.stopPropagation();
  const st = e.shiftKey ? 1 / 12 : .25, cur = it.e - it.s;
  const d = clamp(Math.round(cur / st) * st + (e.deltaY > 0 ? st : -st), 0, 24 - it.s);   // 往下滚 = 往下拉长，跟时间轴同向
  if (Math.abs(d - cur) < 1e-6) return;
  it.e = it.s + d; rebuild(); derive(it); syncPop(it);
  const ed = pop.querySelector('[data-f="dur"]'); if (ed) ed.textContent = durTxt(it);
  clearTimeout(f._lt); f._lt = setTimeout(() => log(L(`「${it.title}」改成 ${fmt(it.s)}–${fmt(it.e)}`, `“${it.title}” → ${fmt(it.s)}–${fmt(it.e)}`)), 400);
}, { passive: false });
pop.addEventListener('focusout', (e) => {
  const f = e.target.closest?.('.ed'); if (!f) return;
  const it = f._it, k = f.dataset.f, v = f.textContent.replace(/\s+/g, ' ').trim(), cancel = f._cancel;
  f._cancel = false; getSelection().removeAllRanges();
  const hint = (k === 'when' || k === 'dur') && f.parentNode.nextElementSibling; if (hint && hint.classList.contains('ehint')) hint.innerHTML = '';
  const restore = () => { if (k === 'when') f.innerHTML = whenHTML(it); else if (k === 'dur') f.textContent = it.isDue ? '' : durTxt(it); else f.textContent = k === 'title' ? it.title : k === 'who' ? it.who : it.place; };
  if (!it || !ITEMS.includes(it)) return;
  if (cancel || v === f._orig.replace(/\s+/g, ' ').trim()) return restore();
  const before = snapIt(it);
  if (k === 'title') { if (!v) return restore(); it.title = v; }
  if (k === 'place') it.place = v;
  if (k === 'who') it.who = v;
  if (k === 'when') {
    const r = whenFrom(it, v);
    if (!r) { restore(); anim(f, [{ translate: '-4px 0' }, { translate: '4px 0' }, { translate: '0 0' }], { duration: 200 }); return; }
    Object.assign(it, r);
  }
  if (k === 'dur') {
    const d = durOf(v, it.e - it.s);
    if (d === null) { restore(); anim(f, [{ translate: '-4px 0' }, { translate: '4px 0' }, { translate: '0 0' }], { duration: 200 }); return; }
    it.e = Math.min(24, it.s + d);
  }
  rebuild(); derive(it);
  restore(); syncPop(it, f);
  if (it.ser) askSeries(it, before);
  // 换到了看不见的日子就跳过去
  if (k === 'when') { const lv = Math.round(Z.x); if (!it.inGrid || (lv === 0 && !it.foc) || (lv === 1 && !it.inWeek)) { hidePop(); goDay(it.date); } }
  log(L(`改了「${it.title}」`, `Edited “${it.title}”`));
});
const POPS = springEase(330, 30);
function openPop(el) {
  const it = ITEMS.find((x) => x.id === +el.dataset.id); if (!it) return;
  derive(it);
  const from = tip.classList.contains('on') ? tip.getBoundingClientRect() : el.getBoundingClientRect();
  tip.classList.remove('on');
  popId = it.id;
  pop.innerHTML = popHTML(it);
  pop.getAnimations().forEach((a) => a.cancel());
  pop.classList.add('on');
  // 放在块的右边，放不下就放左边；上下不出屏
  const er = el.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = er.right + 12; if (x + pw > innerWidth - 12) x = er.left - pw - 12; if (x < 12) x = clamp(from.left, 12, innerWidth - pw - 12);
  const y = clamp(er.top - 6, 12, innerHeight - ph - 12);
  pop.style.left = x + 'px'; pop.style.top = y + 'px';
  glass(pop, { r: 18 });
  // 从提示（或块本身）的位置和大小，弹簧长成卡片
  const sx = from.width / pw, sy = from.height / ph;
  anim(pop, [{ transform: `translate(${from.left - x}px,${from.top - y}px) scale(${sx},${sy})`, opacity: .5, borderRadius: '10px' },
             { transform: 'none', opacity: 1, borderRadius: '18px' }], { duration: POPS.duration, easing: POPS.easing });
  for (const [i, c] of [...pop.children].entries()) anim(c, [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: 70 + i * 22, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
  log(L(`打开「${it.title}」的详情`, `Opened “${it.title}”`));
}
function hidePop() {
  if (popId === null) return;
  popId = null;
  const a = anim(pop, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }], { duration: 140, easing: 'ease-in' });
  const done = () => { if (popId === null) pop.classList.remove('on'); };
  a ? a.finished.then(done, done) : done();
}
pop.addEventListener('click', async (e) => {
  const st = e.target.closest('[data-star]');
  if (st && popId !== null) { const it = ITEMS.find((x) => x.id === popId); if (it) setStars(it, +st.dataset.star); return; }
  const b = e.target.closest('[data-pa]'); if (!b || popId === null) return;
  const it = ITEMS.find((x) => x.id === popId); if (!it) return;
  const act = b.dataset.pa;
  if (act === 'x') return hidePop();
  if (act === 'kind') { setKind(it); derive(it); pop.innerHTML = popHTML(it); glass(pop, { r: 18 });
    anim(pop.querySelector('.kind'), [{ scale: .8 }, { scale: 1 }], { duration: POP.duration, easing: POP.easing }); return; }
  if (act === 'done') { toggleDone(it.id); derive(it); pop.innerHTML = popHTML(it); return; }
  if (act === 'copy') {
    const t = `${it.title}　${dname(it.date)} ${it.isDue ? L(fmt(it.dueH) + ' 截止', 'due ' + fmt(it.dueH)) : fmt(it.s) + '–' + fmt(it.e)}${it.place ? '　' + it.place : ''}`;
    try { await navigator.clipboard.writeText(t); } catch {}
    b.textContent = L('已复制 ✓', 'Copied ✓'); setTimeout(() => { if (b.isConnected) b.textContent = L('复制', 'Copy'); }, 1200); log(L('已复制：', 'Copied: ') + t); return;
  }
  if (act === 'del' && serOf(it)) {
    pop.querySelector('.acts').innerHTML = `<span class="dq">${L('删除：', 'Delete:')}</span><button data-pa="d1">${L('只这一次', 'This one')}</button><button data-pa="df">${L('这次及以后', 'This and later')}</button><button class="del" data-pa="da">${L('整个系列', 'All')}</button>`;
    return;
  }
  if (act === 'd1' || act === 'df' || act === 'da') { hidePop(); delSeries(it, { d1: 'one', df: 'fut', da: 'all' }[act]); return; }
  if (act === 'del') { delItem(it); return; }
});
// 日程 → 待办 → 截止 → 日程。截止时间取原来的结束时间；变回来时按原来的时长往前推
function setKind(it) {
  const cur = it.isDue ? 'due' : it.type; it.date ??= TODAY;
  if (cur === 'event') it.type = 'todo';
  else if (cur === 'todo') { it._span = it.s !== null ? it.e - it.s : 1; it.dueH = it.e ?? 23.98; it.s = it.e = null; it.type = 'todo'; }
  else { const e = it.dueH >= 23.9 ? 24 : it.dueH, d = it._span || 1; it.s = Math.max(0, e - d); it.e = Math.max(it.s + .25, e); it.dueH = null; it.type = 'event'; it.done = false; }
  rebuild();
  log(L(`「${it.title}」改成${TYPE_NAME[it.isDue || (it.s === null && it.dueH !== null) ? 'due' : it.type]}`, `“${it.title}” → ${TYPE_NAME[it.s === null && it.dueH !== null ? 'due' : it.type]}`));
}
function swallow(e) {   // 吞掉这一次点击：pointerdown 已经处理，接下来的 click 也不往下传
  e.preventDefault(); e.stopPropagation();
  const kill = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
  addEventListener('click', kill, true);
  addEventListener('pointerup', () => setTimeout(() => removeEventListener('click', kill, true), 0), { capture: true, once: true });
}
addEventListener('pointerdown', (e) => {
  const hdrBtn = e.target.closest('#clr, #add, #tdy, #seg');
  if (clrOn && !e.target.closest('#clrm, #clr')) { hideClr(); if (!hdrBtn) swallow(e); return; }
  if (popId !== null && !e.target.closest('#pop')) { hidePop(); if (!hdrBtn) swallow(e); return; }
  if (qaState && !e.target.closest('#qa, #add')) { closeQA(); if (!hdrBtn) swallow(e); log(L('点了别处 → 取消新建', 'Clicked elsewhere → cancelled')); }
}, true);

// ---------- 和右上角通知联动：消息卡上点「＋待办」 ----------
// 从消息里认出来的话常带着「在」「一下」这类口头词，去掉更像一条待办
const tidy = (t) => t.replace(/^[^\s：:]{1,12}[：:]\s*/, '').replace(/^(请于|请在|请|在|于|到)\s*/, '').replace(/\s*(在|于)$/, '').replace(/\s+/g, ' ').trim().replace(/^[a-z]/, (c) => c.toUpperCase());
function todoFromMessage(m) {
  const p = parse(m.text);
  let title = tidy(p.title) || m.text;
  if (title.length > 40) title = title.slice(0, 40) + '…';
  const base = { type: 'todo', title, place: p.place, who: p.who || '', src: m.app };
  let it, label;
  if (p.rep && (it = createSeries({ ...p, title }))) label = repText(serOf(it));
  else if (p.type === 'due') { it = add({ ...base, date: p.date, dueH: p.dueH }); label = L(`${dname(p.date)} ${fmt(p.dueH)} 前`, `by ${dname(p.date)} ${fmt(p.dueH)}`); }
  else if (p.date && p.s !== null) { it = add({ ...base, date: p.date, s: p.s, e: p.e }); label = `${dname(p.date)} ${fmt(p.s)}`; }   // 认出了哪天几点（日程或时刻）
  else if (p.dSet && p.date) { it = add({ ...base, date: p.date, est: .5 }); label = dname(p.date); }   // 只认出哪天
  else { it = add({ ...base, est: .5 }); label = L('没认出时间 · 先放进列表', 'No time found · added to the list'); }
  rebuild();
  // 面板开着：新待办闪一下；在别的层级就切到日视图，让人看到它进来了
  if (open) {
    if (it.date && !same(it.date, FOC)) { /* 别的日子：列表里不显示，切到那天 */ goDay(it.date); }
    else if (Math.round(Z.x) !== 0) zoomTo(0);
    requestAnimationFrame(() => {
      const td = $(`.tdclip .td[data-id="${it.id}"]`);
      if (td) {
        const y = td.offsetTop, k = +td.closest('.tdclip').dataset.k, g = G.LS[k], cur = k ? tsGoal2 : tsGoal;
        if (y < cur || y > cur + g.h - 40) { const v = clamp(y - 40, 0, g.max); if (k) { tsGoal2 = v; TSM2.spring(v, { k: 260, c: 32 }); } else { tsGoal = v; TSM.spring(v, { k: 260, c: 32 }); } }
        anim(td, [{ background: 'var(--accent-soft)', transform: 'translateX(14px)', opacity: 0 }, { background: 'var(--accent-soft)', transform: 'none', opacity: 1, offset: .35 }, { background: 'transparent' }], { duration: 1400, easing: 'cubic-bezier(.22,1,.36,1)' });
      }
      if (it.s !== null && same(it.date, FOC)) revealH(it.s);
    });
  }
  log(L(`从 ${m.app} 加入待办「${title}」· ${label}`, `From ${m.app}: added “${title}” · ${label}`));
  return label;
}
// 通知区发来的「＋待办」：直接加进去（面板不用打开），把认出来的时间回给通知卡显示
listen('msg-todo', (e) => {
  const m = e.payload || {}; if (!loaded || !m.text) return;
  let label = '';
  try { label = todoFromMessage({ app: m.app || '', text: String(m.text).slice(0, 300) }); } catch (err) { label = L('没加进去', 'Failed'); }
  window.__TAURI__.event.emitTo('toast', 'todo-added', { key: m.key, label });
});

// ---------- 一键清除：这天 / 这周 / 全部（点了再确认一次；清完 8 秒内能撤销） ----------
const clrBtn = $('#clr'), clrm = $('#clrm');
let clrOn = false;
function clrScopes() {
  const d = FOC, w0 = monday(FOC), w1 = addD(w0, 6), inR = (a, b) => (it) => !!it.date && it.date >= a && it.date <= b;
  const isT = same(d, TODAY), thisW = same(w0, monday(TODAY));
  return {
    day: { label: isT ? L('清除今天', 'Clear today') : L('清除这一天', 'Clear this day'), sub: mdw(d), what: isT ? L('今天', 'today') : md(d), test: inR(d, d) },
    week: { label: thisW ? L('清除本周', 'Clear this week') : L('清除这一周', 'Clear that week'), sub: `${md(w0)} – ${md(w1)}`, what: L(`${md(w0)} – ${md(w1)} 这一周`, `the week of ${md(w0)}`), test: inR(w0, w1) },
    all: { label: L('清除全部', 'Clear everything'), sub: L('包括没排日期的待办、所有重复日程', 'Incl. undated to-dos and all repeats'), what: L('全部日程和待办', 'everything'), test: () => true },
  };
}
const nItems = (n) => L(`${n} 项`, `${n} item${n === 1 ? '' : 's'}`);
function showClr() {
  const sc = clrScopes();
  clrm.innerHTML = `<button class="opt imp" data-imp><span>${L('导入课程表…', 'Import timetable…')}<br><small>${L('粘贴教务系统课表，或让 AI 认图', 'Paste from your school site, or via AI')}</small></span></button><div class="sep"></div>` + Object.entries(sc).map(([k, o]) => { const n = ITEMS.filter(o.test).length;
    return `<button class="opt" data-k="${k}"${n ? '' : ' disabled'}><span>${o.label}<br><small>${esc(o.sub)}</small></span><small>${nItems(n)}</small></button>`; }).join('');
  const r = clrBtn.getBoundingClientRect();
  clrm.style.top = r.bottom + 8 + 'px'; clrm.style.left = clamp(r.right - 268, 8, innerWidth - 276) + 'px';
  clrm.classList.add('on'); clrOn = true; glass(clrm, { r: 16 });
}
function hideClr() { if (!clrOn) return; clrOn = false; clrm.classList.remove('on'); }
clrBtn.addEventListener('click', () => { if (clrOn) return hideClr(); hidePop(); closeQA(); closeImp(); showClr(); });
clrm.addEventListener('click', (e) => {
  if (e.target.closest('[data-imp]')) return openImp();
  const o = e.target.closest('.opt');
  if (o && !o.disabled) {   // 第二步：再确认一次
    const k = o.dataset.k, sc = clrScopes()[k], list = ITEMS.filter(sc.test), reps = list.filter((x) => x.ser).length;
    const hint = k === 'all' ? (SERIES.length ? L(`${SERIES.length} 条重复规则也会一起删掉。`, `${SERIES.length} repeat rule(s) go too.`) : '')
      : reps ? L(`其中 ${reps} 项是重复日程，只删这几天的，以后的照常。`, `${reps} are repeats — only these days are removed.`) : '';
    clrm.innerHTML = `<div class="cf">${k === 'all' ? L(`确定删除全部 <b>${list.length} 项</b>日程和待办？`, `Delete all <b>${nItems(list.length)}</b>?`) : L(`确定删除${esc(sc.what)}的 <b>${list.length} 项</b>？`, `Delete <b>${nItems(list.length)}</b> from ${esc(sc.what)}?`)}`
      + `<p>${hint}${L('删完 8 秒内可以撤销。', 'You can undo for 8 seconds.')}</p></div>`
      + `<div class="cfb"><button data-c="no">${L('取消', 'Cancel')}</button><button class="go" data-c="go" data-k="${k}">${L('删除', 'Delete')}</button></div>`;
    glass(clrm, { r: 16 }); clrm.querySelector('[data-c="no"]').focus();
    return;
  }
  const b = e.target.closest('[data-c]'); if (!b) return;
  if (b.dataset.c === 'no') return showClr();
  hideClr(); clearItems(b.dataset.k);
});
function clearItems(k) {
  const sc = clrScopes()[k], snap = { items: ITEMS.slice(), series: JSON.parse(JSON.stringify(SERIES)) };
  const gone = ITEMS.filter(sc.test);
  if (k === 'all') { ITEMS = []; SERIES = []; }
  else {
    for (const it of gone) { const S = serOf(it), t = ymd(it.date); if (S && !S.skip.includes(t)) S.skip.push(t); }   // 重复日程：记下这天跳过，不会再补回来
    ITEMS = ITEMS.filter((x) => !sc.test(x));
  }
  hidePop(); rebuild();
  log(L(`清除了${sc.what}的 ${gone.length} 项`, `Cleared ${gone.length} from ${sc.what}`));
  if (!serBar) { serBar = document.createElement('div'); serBar.id = 'serbar'; document.body.appendChild(serBar); }
  serBar.innerHTML = `<span>${L(`已删除 ${gone.length} 项`, `Deleted ${nItems(gone.length)}`)}</span><button data-u="1">${L('撤销', 'Undo')}</button>`;
  serBar.classList.add('on'); clearTimeout(serT); serT = setTimeout(() => serBar.classList.remove('on'), 8000);
  serBar.onclick = (e) => {
    if (!e.target.closest('[data-u]')) return;
    serBar.classList.remove('on'); clearTimeout(serT);
    ITEMS = snap.items; SERIES = snap.series; rebuild();
    log(L('撤销了清除', 'Undid clear'));
  };
}


// ---------- 导入课程表（从「⋯」菜单进；小窗口，三步：粘贴 → 学期和作息 → 核对） ----------
// 来源：教务系统网页里复制的课表（读剪贴板里的表格结构）、一行一门课的文字、或者 AI 认图后回的结果（同一种文字格式）。
// 每门课存成一条「每周 / 隔周」的重复日程（SERIES，带 course: true），提醒、拖动、删除都和普通重复日程一样。
const CWD = ['一', '二', '三', '四', '五', '六', '日'];
const AI_PROMPT_EN = 'Read this timetable image. Output one line per class, exactly in this format:\nCourse | Weekday | periods | weeks | Room | Teacher\nExample: Calculus | Mon | periods 3-4 | weeks 1-16 | A301 | Zhang\nFor odd/even weeks add "odd" or "even" after the weeks, e.g. "weeks 1-16 odd". If a class meets at several times, write several lines.\nAdd "(?)" after anything you cannot read. Output only these lines, nothing else.';
const AI_PROMPT = '请识别这张课程表图片。每门课输出一行，格式固定为：\n课名 | 星期几 | 第几节到第几节 | 周次 | 地点 | 老师\n例如：高等数学 | 周一 | 3-4节 | 1-16周 | A301 | 张三\n单双周写在周次后面，例如「1-16周单周」；同一门课在不同时间上，就分成几行。\n看不清的字在后面加「(?)」。只输出这些行，不要别的内容。';
function cParse(raw, ctx = {}) {
  let s = ' ' + String(raw).normalize('NFKC').replace(/[｜]/g, '|') + ' ';
  const piped = /[|\t]/.test(s);   // 「课名 | 周一 | 3-4节 | …」按竖线分栏：课名里可以有空格（Linear Algebra）
  const c = { name: '', who: '', room: '', wd: ctx.wd ?? null, a: ctx.a ?? null, b: ctx.b ?? null, wk: '', odd: 0, flag: '', t0: null, t1: null };
  const cut = (re, fn) => { const m = s.match(re); if (!m) return false; s = s.slice(0, m.index) + ' | ' + s.slice(m.index + m[0].length); fn(m); return true; };
  if (/\(\s*\?\s*\)|\?/.test(s)) { c.flag = L('有字没认清', 'Some text unclear'); s = s.replace(/\(\s*\?\s*\)|\?/g, ''); }
  cut(/(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/, (m) => { c.wd = /\d/.test(m[1]) ? +m[1] - 1 : CWD.indexOf(m[1] === '天' ? '日' : m[1]); })
    || cut(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\b/i, (m) => { c.wd = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].indexOf(m[1].toLowerCase()); });
  cut(/第?\s*(\d{1,2})\s*(?:[-–~至到,、]\s*(\d{1,2}))?\s*节/, (m) => { c.a = +m[1]; c.b = +(m[2] || m[1]); });
  cut(/(\d{1,2})[:：](\d{2})\s*[-–~至到]\s*(\d{1,2})[:：](\d{2})/, (m) => { c.t0 = +m[1] * 60 + +m[2]; c.t1 = +m[3] * 60 + +m[4]; });
  cut(/((?:\d{1,2}\s*(?:[-–~至到]\s*\d{1,2})?\s*[,，、]?\s*)+)\s*周\s*[(（]?\s*([单双])?\s*周?\s*[)）]?/, (m) => { c.wk = m[1].replace(/[，、]/g, ',').replace(/[–~至到]/g, '-').replace(/\s+/g, '').replace(/,$/, ''); if (m[2]) c.odd = m[2] === '单' ? 1 : 2; });
  if (!c.odd) cut(/[(（]?\s*([单双])\s*周?\s*[)）]?/, (m) => { c.odd = m[1] === '单' ? 1 : 2; });
  if (!c.a) cut(/\b(?:periods?|p)\s*(\d{1,2})\s*(?:[-–~]\s*(\d{1,2}))?\b/i, (m) => { c.a = +m[1]; c.b = +(m[2] || m[1]); });
  if (!c.wk) cut(/\b(?:weeks?|wks?)\s*((?:\d{1,2}\s*(?:[-–~]\s*\d{1,2})?\s*,?\s*)+)/i, (m) => { c.wk = m[1].replace(/[–~]/g, '-').replace(/\s+/g, '').replace(/,$/, ''); });
  if (!c.odd) cut(/\b(odd|even)(?:\s+weeks?)?\b/i, (m) => { c.odd = /odd/i.test(m[1]) ? 1 : 2; });
  const toks = s.split(piped ? /[|\t\n]+/ : /[|\t\n]+|\s{2,}|\s(?=\S)/).map((t) => t.trim()).filter((t) => t && !/^\d+\s*级.*班$|^\d+\s*人$|^[,，、;；:：-]+$/.test(t));
  // 分栏的：去掉星期、节次、周次以后，剩下依次是课名、地点、老师
  if (piped && toks.length) { [c.name, c.room = '', c.who = ''] = toks; toks.length = 0; }
  for (const t of toks) {
    if (!c.name) { c.name = t; continue; }
    if (!c.room && /\d/.test(t) && /(教|楼|室|馆|厅|场|机房|实验|^[A-Za-z]{1,3}-?\d{2,})/.test(t)) { c.room = t; continue; }
    if (!c.who && /^[一-龥·]{2,5}$/.test(t)) { c.who = t; continue; }
    if (!c.room && /\d/.test(t)) { c.room = t; continue; }
  }
  if (/[一-龥]/.test(c.name)) c.name = c.name.replace(/\(/g, '（').replace(/\)/g, '）');
  return c.name && c.wd !== null && c.wd >= 0 && (c.a || c.t0 !== null) ? c : null;
}
// 教务系统网页的表格：按「星期几」那一列、「第几节」那一行（含跨行合并）对号入座
function cFromTable(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  let best = [];
  for (const tb of doc.querySelectorAll('table')) {
    const grid = [], origin = [];
    [...tb.rows].forEach((tr, r) => {
      grid[r] ??= []; let col = 0;
      for (const td of tr.cells) {
        while (grid[r][col]) col++;
        const rs = Math.max(1, td.rowSpan || 1), cs = Math.max(1, td.colSpan || 1);
        origin.push({ r, col, rs, td });
        for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) { (grid[r + i] ??= [])[col + j] = td; }
        col += cs;
      }
    });
    let hr = -1; const dayCol = {};
    for (let r = 0; r < Math.min(grid.length, 6) && hr < 0; r++) {
      (grid[r] || []).forEach((td, col) => { const m = (td?.textContent || '').match(/(?:星期|周|礼拜)\s*([一二三四五六日天])/); if (m) dayCol[col] = CWD.indexOf(m[1] === '天' ? '日' : m[1]); });
      if (Object.keys(dayCol).length >= 3) hr = r; else for (const k in dayCol) delete dayCol[k];
    }
    if (hr < 0) continue;
    const rowSec = {}; let auto = 0;
    for (let r = hr + 1; r < grid.length; r++) {
      const t = (grid[r] || []).slice(0, Math.min(...Object.keys(dayCol).map(Number))).map((td) => td?.textContent || '').join(' ');
      const m = t.match(/第?\s*(\d{1,2})\s*节/) || t.match(/^\s*(\d{1,2})\s*$/);
      rowSec[r] = m ? (auto = +m[1]) : auto && /\S/.test(t) ? null : null;
    }
    const out = [];
    for (const o of origin) {
      if (!(o.col in dayCol) || o.r <= hr) continue;
      const secs = []; for (let i = 0; i < o.rs; i++) if (rowSec[o.r + i]) secs.push(rowSec[o.r + i]);
      const txt = (o.td.innerText || o.td.textContent || '').trim(); if (!txt || !secs.length) continue;
      for (const part of txt.split(/\n\s*\n|(?<=周[)）]?)\s*\n(?=\S+\n)/)) {
        const c = cParse(part.replace(/\n/g, ' | '), { wd: dayCol[o.col], a: Math.min(...secs), b: Math.max(...secs) });
        if (c) out.push(c);
      }
    }
    if (out.length > best.length) best = out;
  }
  return best;
}
const cFromText = (t) => String(t).split(/\n+/).map((l) => cParse(l)).filter(Boolean);
const cWeeks = (c, max = 99) => { const out = []; for (const seg of String(c.wk || '1-' + max).split(',')) { const m = seg.match(/(\d+)(?:-(\d+))?/); if (!m) continue;
  for (let w = +m[1]; w <= Math.min(max, +(m[2] || m[1])); w++) if (!c.odd || w % 2 === (c.odd === 1 ? 1 : 0)) out.push(w); } return out; };

let IMP = null;   // { step, list, week, html }
const imp = document.createElement('div'); imp.id = 'imp'; imp.className = 'lg'; document.body.appendChild(imp);
const TERM_KEY = 'deskhub.term';
const termGet = () => { try { return JSON.parse(localStorage.getItem(TERM_KEY)) || {}; } catch { return {}; } };
function termRead() {
  const v = (n) => imp.querySelector(`[name="${n}"]`)?.value.trim() ?? '';
  const T = { start: v('start'), weeks: v('weeks'), exam: imp.querySelector('[name="exam"]')?.checked || false, am: v('am'), amN: v('amN'), pm: v('pm'), pmN: v('pmN'), ev: v('ev'), evN: v('evN'), len: v('len'), brk: v('brk'), big: v('big'), bigAt: v('bigAt') };
  localStorage.setItem(TERM_KEY, JSON.stringify(T));
  return T;
}
const hm2 = (s) => { const m = String(s).match(/^(\d{1,2})\s*[:：.]\s*(\d{2})$/); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const fm2 = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
function termSlots(T) {
  const len = +T.len, brk = T.brk === '' ? NaN : +T.brk, big = T.big === '' ? brk : +T.big, at = (T.bigAt.match(/\d+/g) || []).map(Number);
  if (!(len > 0) || !(brk >= 0)) return null;
  const out = []; let k = 0;
  for (const [s, n] of [[T.am, T.amN], [T.pm, T.pmN], [T.ev, T.evN]]) {
    const cnt = +n || 0; if (!cnt) continue;
    let t = hm2(s); if (t === null) return null;
    for (let i = 0; i < cnt; i++) { k++; out.push([t, t + len]); t += len + (at.includes(k) ? big : brk); }
  }
  return out.length ? out : null;
}
function termOk(T) {
  const st = fromYmd(T.start), miss = [];
  if (!st) miss.push(L('第一周周一', 'first Monday')); else if (wdOf(st) !== 0) miss.push(L('第一周那天不是周一', 'that day is not a Monday'));
  if (!(+T.weeks > 0)) miss.push(L('一共几周', 'number of weeks'));
  if (!termSlots(T)) miss.push(L('作息时间', 'class times'));
  return miss;
}

function openImp() {
  hidePop(); closeQA(); hideClr();
  IMP = { step: 0, list: [], week: 0 };
  const T = termGet(), f = (n, cls = 'w2', ph = '') => `<input name="${n}" class="${cls}" value="${esc(T[n] ?? '')}" placeholder="${ph}" autocomplete="off" spellcheck="false">`;
  imp.innerHTML = `
    <div class="ih"><b>${L('导入课程表', 'Import timetable')}</b><div class="dots"><i class="on"></i><i></i><i></i></div><button class="ix" data-x title="${L('关闭', 'Close')}"><svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6"/></svg></button></div>
    <div class="vp"><div class="track">
      <section data-s="0">
        <textarea id="impTxt" spellcheck="false" placeholder="${L('把课表粘贴到这里\n· 教务系统网页里的课表：全选、复制，直接粘贴\n· 或者一行一门课：高等数学 周一 3-4节 1-16周 A301 张三', 'Paste your timetable here\n· From your school website: select all, copy, paste\n· Or one class per line: Calculus Mon 3-4节 1-16周 A301 Zhang')}"></textarea>
        <div class="pic"><span>${L('课表只有图片？', 'Only have a picture?')}</span><button data-ai>${L('复制识图提示词', 'Copy AI prompt')}</button></div>
        <div class="tip" id="impTip">${L('把提示词和课表图片一起发给你常用的 AI（Gemini、ChatGPT、Claude 都行），再把它回的结果粘贴到上面。', 'Send the prompt with the picture to any AI chat, then paste its answer above.')}</div>
        <div class="row"><span class="st" id="impN"></span><button class="pri" data-next disabled>${L('下一步', 'Next')}</button></div>
      </section>
      <section data-s="1">
        <div class="g2">
          <div><h4>${L('学期', 'Term')}</h4>
            <div class="f">${L('第一周周一', 'Week 1 Monday')} ${f('start', 'wd', 'YYYY-MM-DD')}</div>
            <div class="f">${L('一共', 'Total')} ${f('weeks')} ${L('周', 'weeks')}</div>
            <label class="f ck"><input type="checkbox" name="exam"${T.exam ? ' checked' : ''}> ${L('最后一周是考试周', 'Last week is exams')}</label>
            <h4>${L('作息', 'Daily schedule')}</h4>
            <div class="f">${L('上午第一节', 'Morning from')} ${f('am', 'w3', '--:--')} ${L('共', '×')} ${f('amN')} ${L('节', '')}</div>
            <div class="f">${L('下午第一节', 'Afternoon from')} ${f('pm', 'w3', '--:--')} ${L('共', '×')} ${f('pmN')} ${L('节', '')}</div>
            <div class="f">${L('晚上第一节', 'Evening from')} ${f('ev', 'w3', '--:--')} ${L('共', '×')} ${f('evN')} ${L('节', '')}</div>
            <div class="f">${L('每节', 'Class')} ${f('len')} ${L('分钟，课间', 'min, break')} ${f('brk')} ${L('分钟', 'min')}</div>
            <div class="f">${L('大课间', 'Long break')} ${f('big')} ${L('分钟，在第', 'min after #')} ${f('bigAt', 'w3', '2, 6')} ${L('节后', '')}</div>
          </div>
          <div class="slots" id="impSlots"></div>
        </div>
        <div class="row"><button data-back>${L('上一步', 'Back')}</button><span class="st warn" id="impMiss"></span><button class="pri" data-next>${L('下一步', 'Next')}</button></div>
      </section>
      <section data-s="2">
        <div class="wkbar"><button data-w="-1">‹</button><div class="wl" id="impWl"></div><button data-w="1">›</button></div>
        <div class="mini" id="impMini"></div>
        <div class="list" id="impList"></div>
        <div class="row"><button data-back>${L('上一步', 'Back')}</button><label class="st ck" id="impRep"></label><button class="pri" data-go></button></div>
      </section>
    </div></div>`;
  imp.querySelector('.track').addEventListener('transitionend', () => {}, { once: true });
  const r = clrBtn.getBoundingClientRect();
  imp.style.transformOrigin = `${r.left + r.width / 2 - (innerWidth - 560) / 2}px -20px`;
  imp.classList.add('on');
  impStep(0, true);
  setTimeout(() => $('#impTxt').focus(), 60);
}
function closeImp() { if (!IMP) return; IMP = null; imp.classList.remove('on'); }
// 换步：整条往左右滑，窗口高度跟着平滑变
function impStep(n, instant) {
  IMP.step = n;
  const vp = imp.querySelector('.vp'), sec = imp.querySelectorAll('section')[n];
  const from = vp.offsetHeight;
  imp.querySelector('.track').style.transform = `translateX(${-n * 100}%)`;
  imp.querySelectorAll('section').forEach((s, i) => s.classList.toggle('act', i === n));
  imp.querySelectorAll('.dots i').forEach((d, i) => d.classList.toggle('on', i <= n));
  if (n === 1) impTerm();
  if (n === 2) impReview(true);
  const to = sec.offsetHeight;
  if (instant || reduced) { vp.style.height = to + 'px'; return; }
  vp.style.height = from + 'px'; vp.offsetHeight; vp.style.height = to + 'px';
}
const impFit = () => { if (!IMP) return; const vp = imp.querySelector('.vp'), sec = imp.querySelectorAll('section')[IMP.step]; vp.style.height = sec.offsetHeight + 'px'; };
function impRead() {
  const t = $('#impTxt').value;
  const fromHtml = IMP.html ? cFromTable(IMP.html) : [];
  IMP.list = fromHtml.length ? fromHtml : cFromText(t);
  const n = new Set(IMP.list.map((c) => c.name)).size;
  $('#impN').textContent = t.trim() ? (IMP.list.length ? L(`认出 ${n} 门课 · ${IMP.list.length} 个时间段`, `${n} classes · ${IMP.list.length} slots`) : L('还没认出课来，检查一下格式', 'Nothing recognized yet')) : '';
  imp.querySelector('[data-s="0"] [data-next]').disabled = !IMP.list.length;
}
function impTerm() {
  const T = termRead(), S = termSlots(T), miss = termOk(T);
  const maxSec = Math.max(0, ...IMP.list.map((c) => c.b || 0));
  $('#impSlots').innerHTML = `<h4>${L('每节时间', 'Periods')}</h4>` + (S ? S.map((x, i) => `<div><span>${L(`第${i + 1}节`, `#${i + 1}`)}</span>${fm2(x[0])}–${fm2(x[1])}</div>`).join('')
    : `<p>${L('填好左边，这里会排出每节课几点到几点。', 'Fill in the left side to see each period.')}</p>`)
    + (S && maxSec > S.length ? `<p class="warn">${L(`课表里有第 ${maxSec} 节，作息只排到第 ${S.length} 节`, `Timetable uses period ${maxSec}, only ${S.length} defined`)}</p>` : '');
  imp.querySelectorAll('[data-s="1"] input:not([type=checkbox])').forEach((i) => i.classList.toggle('need', ['start', 'weeks', 'am', 'len', 'brk'].includes(i.name) && !i.value.trim()));
  $('#impMiss').textContent = miss.length ? L('还差：', 'Missing: ') + miss.join(L('、', ', ')) : '';
  imp.querySelector('[data-s="1"] [data-next]').disabled = miss.length > 0;
  requestAnimationFrame(impFit);
}
// 核对：小课表（换周时课块淡入淡出）+ 课程列表（点开就地改）
function impReview(full) {
  const T = termRead(), S = termSlots(T) || [], nW = +T.weeks || 0, st = fromYmd(T.start);
  const w = IMP.week;
  const wl = $('#impWl');
  const lab = w ? `<b>${L(`第 ${w} 周`, `Week ${w}`)}</b><span>${md(addD(st, (w - 1) * 7))} – ${md(addD(st, (w - 1) * 7 + 6))}</span>${T.exam && w === nW ? `<em>${L('考试周', 'Exams')}</em>` : ''}`
    : `<b>${L('全部周', 'All weeks')}</b><span>${L(`共 ${nW} 周 · ‹ › 或滚轮看某一周`, `${nW} weeks · ‹ › or scroll`)}</span>`;
  if (wl.dataset.w !== String(w)) {
    const olds = [...wl.children], dir = +(wl.dataset.w || 0) < w ? 1 : -1;
    const nu = document.createElement('div'); nu.className = 'wli'; nu.innerHTML = lab; wl.appendChild(nu);
    if (olds.length && !full && !reduced) {
      for (const old of olds) {
        if (old._out) continue; old._out = true;
        const a = old.animate([{ transform: getComputedStyle(old).transform === 'none' ? 'none' : getComputedStyle(old).transform, opacity: getComputedStyle(old).opacity }, { transform: `translateX(${-dir * 26}px)`, opacity: 0 }], { duration: 200, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
        a.finished.then(() => old.remove(), () => old.remove());
      }
      anim(nu, [{ transform: `translateX(${dir * 26}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: 'cubic-bezier(.2,.9,.25,1)' });
    } else { olds.forEach((o) => o.remove()); }
    wl.dataset.w = String(w);
  }
  // 小课表：只建一次，之后换周只切 class（CSS 过渡）
  const days = Math.max(5, ...IMP.list.map((c) => c.wd + 1)), rows = Math.max(S.length, ...IMP.list.map((c) => c.b || 0), 1);
  const mini = $('#impMini');
  if (full || mini.dataset.sig !== `${days}x${rows}x${IMP.list.length}`) {
    mini.dataset.sig = `${days}x${rows}x${IMP.list.length}`;
    mini.style.gridTemplateColumns = `repeat(${days}, 1fr)`; mini.style.gridTemplateRows = `16px repeat(${rows}, 1fr)`;
    const hues = {}; let hi = 0; const hue = (n) => hues[n] ?? (hues[n] = [212, 150, 28, 280, 338, 190, 96, 48, 255, 4][hi++ % 10]);
    mini.innerHTML = CWD.slice(0, days).map((d, i) => `<span class="dh" style="grid-column:${i + 1}">${EN ? WD_EN[i] : d}</span>`).join('')
      + IMP.list.map((c, i) => `<i data-i="${i}" style="--h:${hue(c.name)};grid-column:${c.wd + 1};grid-row:${(c.a || 1) + 1}/${(c.b || c.a || 1) + 2}" title="${esc(c.name)}"><b>${esc(c.name)}</b></i>`).join('');
    IMP.hue = hue;
  }
  mini.querySelectorAll('i').forEach((el) => { const c = IMP.list[+el.dataset.i]; el.classList.toggle('off', !!w && !cWeeks(c, nW).includes(w)); });
  // 列表
  const list = $('#impList');
  if (full) {
    const order = IMP.list.map((c, i) => i).sort((x, y) => IMP.list[x].wd - IMP.list[y].wd || (IMP.list[x].a || 0) - (IMP.list[y].a || 0));
    list.innerHTML = order.map((i) => impRow(i)).join('');
  }
  list.querySelectorAll('.cr').forEach((el) => { const c = IMP.list[+el.dataset.i]; el.classList.toggle('off', !!w && !cWeeks(c, nW).includes(w)); });
  // 统计 + 导入按钮
  const total = IMP.list.reduce((s, c) => s + cWeeks(c, nW).length, 0);
  const old = SERIES.filter((x) => x.course).length;
  $('#impRep').innerHTML = old ? `<input type="checkbox" id="impRepl" checked> ${L('替换之前导入的课表', 'Replace previous timetable')}` : '';
  const go = imp.querySelector('[data-go]');
  go.textContent = L(`导入 ${new Set(IMP.list.map((c) => c.name)).size} 门课（${total} 次）`, `Import ${total} classes`);
  go.disabled = !total;
  if (full) requestAnimationFrame(impFit);
}
function impRow(i) {
  const c = IMP.list[i], wk = `${c.wk || L('每', 'all')}${L('周', ' wk')}${c.odd === 1 ? L('·单', ' odd') : c.odd === 2 ? L('·双', ' even') : ''}`;
  const sec = c.a ? `${c.a}${c.b > c.a ? '-' + c.b : ''}${L('节', '')}` : `${fm2(c.t0)}–${fm2(c.t1)}`;
  const opt = (n, v) => Array.from({ length: n }, (_, k) => `<option value="${k + 1}"${k + 1 === v ? ' selected' : ''}>${k + 1}</option>`).join('');
  return `<div class="cr${c.flag ? ' flag' : ''}" data-i="${i}"><div class="cl"><span class="sw" style="--h:${IMP.hue ? IMP.hue(c.name) : 210}"></span><span class="cw">${EN ? WD_EN[c.wd] : '周' + CWD[c.wd]} ${sec}</span><b>${esc(c.name)}</b><span class="cm">${esc([c.room, c.who].filter(Boolean).join(' · '))}</span><span class="ck2">${wk}</span>${c.flag ? `<em>${L('核对', 'check')}</em>` : ''}</div>
    <div class="ce"><div><div class="f"><input data-k="name" value="${esc(c.name)}" placeholder="${L('课名', 'Name')}" style="flex:2"><input data-k="who" value="${esc(c.who)}" placeholder="${L('老师', 'Teacher')}"><input data-k="room" value="${esc(c.room)}" placeholder="${L('地点', 'Room')}"></div>
      <div class="f"><select data-k="wd">${CWD.map((d, k) => `<option value="${k}"${k === c.wd ? ' selected' : ''}>${EN ? WD_EN[k] : '周' + d}</option>`).join('')}</select>
        ${L('第', '#')}<select data-k="a">${opt(14, c.a)}</select>–<select data-k="b">${opt(14, c.b)}</select>${L('节', '')}
        <input data-k="wk" value="${esc(c.wk)}" placeholder="1-16" class="w3">${L('周', 'wk')}
        <select data-k="odd"><option value="0"${!c.odd ? ' selected' : ''}>${L('每周', 'every')}</option><option value="1"${c.odd === 1 ? ' selected' : ''}>${L('单周', 'odd')}</option><option value="2"${c.odd === 2 ? ' selected' : ''}>${L('双周', 'even')}</option></select>
        <button class="del" data-del>${L('删掉', 'Remove')}</button></div></div></div></div>`;
}
function impCommit() {
  const T = termRead(), S = termSlots(T), nW = +T.weeks, st = fromYmd(T.start);
  if (!S || !st || !nW) return;
  const snap = { items: ITEMS.slice(), series: JSON.parse(JSON.stringify(SERIES)) };
  if ($('#impRepl')?.checked) { const ids = new Set(SERIES.filter((x) => x.course).map((x) => x.id)); ITEMS = ITEMS.filter((x) => !ids.has(x.ser)); SERIES = SERIES.filter((x) => !x.course); }
  let made = 0;
  for (const c of IMP.list) {
    const s0 = c.a && S[c.a - 1] ? S[c.a - 1][0] : c.t0, s1 = c.b && S[c.b - 1] ? S[c.b - 1][1] : c.t1;
    if (s0 == null || s1 == null) continue;
    for (const seg of String(c.wk || '1-' + nW).split(',')) {
      const m = seg.match(/(\d+)(?:-(\d+))?/); if (!m) continue;
      let w0 = +m[1], w1 = Math.min(nW, +(m[2] || m[1]));
      if (c.odd) { const want = c.odd === 1 ? 1 : 0; if (w0 % 2 !== want) w0++; if (w1 % 2 !== want) w1--; }
      if (w0 > w1) continue;
      const id = SERIES.reduce((mx, x) => Math.max(mx, x.id), 0) + 1;
      const Sx = { id, course: true, rule: { f: 'w', iv: c.odd ? 2 : 1, wd: [c.wd] }, start: ymd(addD(st, (w0 - 1) * 7 + c.wd)), until: ymd(addD(st, (w1 - 1) * 7 + c.wd)), count: null,
        tpl: { type: 'event', title: c.name, place: [c.room, c.who].filter(Boolean).join(' · '), s: s0 / 60, e: s1 / 60, dueH: null, src: L('课表', 'Timetable') }, made: 0, filled: null, skip: [] };
      SERIES.push(Sx); fillSeries(Sx); made++;
    }
  }
  if (T.exam) { const d = addD(st, (nW - 1) * 7); if (!ITEMS.some((x) => x.title === L('考试周', 'Exam week') && same(x.date, d))) add({ type: 'todo', title: L('考试周', 'Exam week'), date: d, est: .5, src: L('课表', 'Timetable') }); }
  closeImp(); rebuild();
  log(L(`导入了课表（${made} 条重复日程）`, `Imported timetable (${made} series)`));
  if (!serBar) { serBar = document.createElement('div'); serBar.id = 'serbar'; document.body.appendChild(serBar); }
  serBar.innerHTML = `<span>${L(`课表已导入，在周视图里看看`, 'Timetable imported — check the week view')}</span><button data-u="1">${L('撤销', 'Undo')}</button><button data-wk="1">${L('看周视图', 'Week view')}</button>`;
  serBar.classList.add('on'); clearTimeout(serT); serT = setTimeout(() => serBar.classList.remove('on'), 9000);
  serBar.onclick = (e) => {
    if (e.target.closest('[data-wk]')) { serBar.classList.remove('on'); goDay(addD(st, 0) > TODAY ? addD(st, 0) : TODAY); zoomTo(1); return; }
    if (!e.target.closest('[data-u]')) return;
    serBar.classList.remove('on'); clearTimeout(serT);
    ITEMS = snap.items; SERIES = snap.series; rebuild();
  };
}
imp.addEventListener('paste', (e) => {
  if (e.target.id !== 'impTxt') return;
  const html = e.clipboardData?.getData('text/html') || '';
  IMP.html = /<table/i.test(html) ? html : null;
  setTimeout(impRead, 0);
});
imp.addEventListener('input', (e) => {
  if (!IMP) return;
  if (e.target.id === 'impTxt') { if (!e.target.value.trim()) IMP.html = null; return impRead(); }
  if (IMP.step === 1) return impTerm();
  const row = e.target.closest('.cr'), k = e.target.dataset.k;
  if (row && k) {
    const c = IMP.list[+row.dataset.i]; c[k] = ['wd', 'a', 'b', 'odd'].includes(k) ? +e.target.value : e.target.value.trim();
    if (c.b < c.a) c.b = c.a;
    if (k === 'name' || k === 'who' || k === 'room') { c.flag = ''; row.classList.remove('flag'); row.querySelector('.cl em')?.remove(); }
    row.querySelector('.cl').outerHTML = impRow(+row.dataset.i).match(/<div class="cl">[\s\S]*?<\/div>(?=\s*<div class="ce">)/)[0];
    $('#impMini').dataset.sig = ''; impReview(false);
  }
});
imp.addEventListener('click', async (e) => {
  if (!IMP) return;
  const t = e.target;
  if (t.closest('[data-x]')) return closeImp();
  if (t.closest('[data-ai]')) {
    const b = t.closest('[data-ai]');
    b.classList.remove('ok'); b.offsetWidth; b.classList.add('ok');
    b.innerHTML = `<svg viewBox="0 0 12 12"><path d="M2.5 6.3l2.3 2.3 4.7-5"/></svg>${L('已复制，去发给 AI', 'Copied — send it to an AI')}`;
    $('#impTip').classList.add('on'); requestAnimationFrame(impFit); setTimeout(impFit, 380);
    clearTimeout(b._t); b._t = setTimeout(() => { b.textContent = L('再复制一次', 'Copy again'); b.classList.remove('ok'); }, 2400);
    const ok = await invoke('copy_text', { text: EN ? AI_PROMPT_EN : AI_PROMPT }).catch(() => false);
    if (!ok) { try { await navigator.clipboard.writeText(EN ? AI_PROMPT_EN : AI_PROMPT); } catch {} }
    return;
  }
  if (t.closest('[data-next]') && !t.closest('[data-next]').disabled) return impStep(IMP.step + 1);
  if (t.closest('[data-back]')) return impStep(IMP.step - 1);
  if (t.closest('[data-go]')) return impCommit();
  const wb = t.closest('[data-w]');
  if (wb) { const nW = +termGet().weeks || 0; IMP.week = clamp(IMP.week + +wb.dataset.w, 0, nW); return impReview(false); }
  const row = t.closest('.cr');
  if (row && t.closest('[data-del]')) {
    const i = +row.dataset.i; row.classList.add('gone');
    setTimeout(() => { IMP.list.splice(i, 1); $('#impMini').dataset.sig = ''; impReview(true); }, 260);
    return;
  }
  if (row && t.closest('.cl')) {
    const was = row.classList.contains('open');
    $$('#impList .cr.open').forEach((r) => r.classList.remove('open'));
    if (!was) row.classList.add('open');
    $$('#impMini i').forEach((el) => el.classList.toggle('hl', !was && el.dataset.i === row.dataset.i));
    setTimeout(impFit, 10); setTimeout(impFit, 300);
  }
  const mi = t.closest('#impMini i');
  if (mi) { const r = $(`#impList .cr[data-i="${mi.dataset.i}"]`); if (r) { r.querySelector('.cl').click(); r.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } }
});
imp.addEventListener('wheel', (e) => {
  if (!IMP || IMP.step !== 2 || !e.target.closest('#impMini, .wkbar')) return;
  e.preventDefault();
  const now = performance.now(); if (now - (imp._wt || 0) < 140) return; imp._wt = now;
  const nW = +termGet().weeks || 0; IMP.week = clamp(IMP.week + Math.sign(e.deltaY), 0, nW); impReview(false);
}, { passive: false });
imp.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeImp(); } });

// ---------- 液态玻璃：按控件的形状生成边缘折射贴图（越靠近边缘，背景被「掰弯」得越厉害） ----------
const SVGNS = 'http://www.w3.org/2000/svg';
const glassDefs = document.createElementNS(SVGNS, 'svg');
glassDefs.setAttribute('width', '0'); glassDefs.setAttribute('height', '0'); glassDefs.style.position = 'absolute';
document.body.appendChild(glassDefs);
const GLASS_OK = CSS.supports('backdrop-filter', 'url(#x) blur(2px)');
let glassN = 0;
function glass(el, { r = 14, rim = 14, scale = 28, blur = 16 } = {}) {
  const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
  if (!w || !h || !GLASS_OK) return;
  const key = w + 'x' + h; if (el._glass === key) return; el._glass = key;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const cx = cv.getContext('2d'), img = cx.createImageData(w, h), D = img.data;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const px = i + .5 - w / 2, py = j + .5 - h / 2, qx = Math.abs(px) - (w / 2 - r), qy = Math.abs(py) - (h / 2 - r);
    const inside = r - (Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0));   // 离边缘多远
    let dx = 0, dy = 0;
    if (inside < rim) {
      let nx = qx > 0 ? Math.sign(px) * qx : 0, ny = qy > 0 ? Math.sign(py) * qy : 0;
      if (!nx && !ny) { if (qx > qy) nx = Math.sign(px); else ny = Math.sign(py); }
      const L = Math.hypot(nx, ny) || 1, k = Math.pow(1 - clamp(inside, 0, rim) / rim, 2.2);
      dx = nx / L * k; dy = ny / L * k;
    }
    const o = (j * w + i) * 4; D[o] = 128 - dx * 127; D[o + 1] = 128 - dy * 127; D[o + 2] = 128; D[o + 3] = 255;
  }
  cx.putImageData(img, 0, 0);
  const id = 'lg' + (++glassN);
  const f = document.createElementNS(SVGNS, 'filter');
  f.setAttribute('id', id); f.setAttribute('filterUnits', 'userSpaceOnUse'); f.setAttribute('color-interpolation-filters', 'sRGB');
  f.setAttribute('x', 0); f.setAttribute('y', 0); f.setAttribute('width', w); f.setAttribute('height', h);
  f.innerHTML = `<feImage href="${cv.toDataURL()}" x="0" y="0" width="${w}" height="${h}" result="m"/><feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/>`;
  glassDefs.querySelector('#' + el.dataset.glass)?.remove(); el.dataset.glass = id;
  glassDefs.appendChild(f);
  el.style.backdropFilter = el.style.webkitBackdropFilter = `url(#${id}) blur(${blur}px) saturate(1.9)`;
}

// ---------- 和 Rust 的桥：拉出 / 收起 / 主题 ----------
function log() {}
const desk = $('#desk');
let winShown = false;
// 拉出：Rust 已经把这个透明窗口铺满鼠标所在的屏幕。先拍下面板后面那块屏幕给玻璃用，再弹出面板
async function onOpen() {
  winShown = true;
  tick();
  if (extendSeries()) rebuild();
  if (!same(FOC, TODAY)) { setFocus(TODAY); rebuild(); }
  dsGoal = null; tsGoal = 0;
  sizePanel(); layout();
  const pw = panel.offsetWidth, x = Math.max(0, Math.round((innerWidth - pw) / 2) - 40), w = Math.min(innerWidth - x, pw + 80), h = Math.min(innerHeight, PH + 140);
  // 截图：像普通图片一样从 http://deskhub.localhost/backdrop 取（最多等 400ms，取不到就不用背景）
  const img = new Image();
  img.src = `http://deskhub.localhost/backdrop?x=${x}&y=0&w=${w}&h=${h}&n=${Date.now()}`;
  const ok = await Promise.race([img.decode().then(() => true, () => false), new Promise((r) => setTimeout(() => r(false), 400))]);
  if (ok) {
    img.style.cssText = 'width:100%;height:100%;display:block';
    desk.replaceChildren(img);
    Object.assign(desk.style, { left: x + 'px', top: '0px', width: w + 'px', height: h + 'px', display: 'block' });
  } else { desk.style.display = 'none'; invoke('panel_log', { msg: 'backdrop not loaded' }); }
  openPanel();
  clearInterval(onOpen.t); onOpen.t = setInterval(() => { if (open) { tick(); rebuild(); } }, 30000);
}
// 收起动画走完：拿掉截图，等两帧让画面变成全透明，再请 Rust 藏起窗口
function hideWin() {
  if (!winShown) return; winShown = false;
  clearInterval(onOpen.t);
  desk.style.display = 'none'; desk.replaceChildren();
  requestAnimationFrame(() => requestAnimationFrame(() => invoke('panel_hide')));
}
// 「现在」随真实时间走；过了零点「今天」也跟着换
function tick() {
  NOW = new Date(); NOWH = NOW.getHours() + NOW.getMinutes() / 60;
  const t = d0(NOW); if (!same(t, TODAY)) { const was = same(FOC, TODAY); TODAY = t; if (was) setFocus(TODAY); }
}
listen('panel-open', () => { if (warming) { warming = false; document.documentElement.style.opacity = ''; } if (!open) onOpen(); });
// 开机预热：整体 1% 不透明（看不见），开一次再收起，把第一次布局、玻璃、动画的开销提前做掉
let warming = false;
listen('panel-warm', () => {
  if (winShown) return;
  const r = document.documentElement; warming = true; r.style.opacity = '.01';
  winShown = true; tick(); sizePanel(); layout(); openPanel();
  setTimeout(() => { if (!warming) return; closePanel(); setTimeout(() => { if (warming) { warming = false; r.style.opacity = ''; } }, 800); }, 900);
});
listen('panel-close', () => closePanel());
// 点了通知区里的日程提醒：跳到那天，打开那件事的详情
listen('sched-focus', (e) => {
  const it = ITEMS.find((x) => String(x.id) === String(e.payload)); if (!it || !it.date) return;
  setTimeout(() => { goDay(it.date); if (it.s !== null) revealH(it.s); else if (it.dueH !== null) revealH(it.dueH);
    setTimeout(() => { const el = $(`.ev[data-id="${it.id}"]`); if (el) openPop(el); }, 450); }, 350);
});
addEventListener('blur', () => { if (open) closePanel(); });
const setTheme = (t) => { document.body.dataset.theme = t === 'dark' ? 'dark' : 'light'; };
invoke('current_prefs').then((p) => setTheme(p.theme));
listen('theme', (e) => setTheme(e.payload));

sizePanel(); applyP(0);sizePanel(); applyP(0); rebuild(); requestAnimationFrame(() => glass($('#seg'), { r: 12, rim: 10, scale: 18 }));
addEventListener('resize', () => { sizePanel(); layout(); applyP(P.x); });
