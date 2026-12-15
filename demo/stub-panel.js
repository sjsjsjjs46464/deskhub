// 在浏览器里模拟 Tauri，让 ui/panel.html 不装程序也能跑（录 README 动图 / 试界面用）。
// 示例日程全是编的，日期相对「今天」生成。语言跟浏览器：中文浏览器中文，其余英文。
(() => {
  const ZH = /^zh/i.test(navigator.language);
  // 录屏固定在上午 10:20（日期还是今天），晚上录出来也是一天刚开始的样子
  const RD = Date, n0 = new RD(), off = new RD(n0.getFullYear(), n0.getMonth(), n0.getDate(), 10, 20) - n0;
  class FakeDate extends RD { constructor(...a) { if (a.length) super(...a); else super(RD.now() + off); } static now() { return RD.now() + off; } }
  window.Date = FakeDate;
  const t = new Date(), ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const day = (n) => ymd(new Date(t.getFullYear(), t.getMonth(), t.getDate() + n));
  let id = 1;
  const it = (d, zh, en, o = {}) => ({ id: id++, date: day(d), type: o.s != null && o.e > o.s ? 'event' : 'todo', title: ZH ? zh : en, done: false, ...o,
    place: o.place ? (ZH ? o.place[0] : o.place[1]) : '' });
  const items = [
    it(0, '站会', 'Stand-up', { s: 9, e: 9.5, done: true }),
    it(0, '产品评审', 'Design review', { s: 10.5, e: 12, place: ['3 楼会议室', 'Room 301'] }),
    it(0, '午饭', 'Lunch', { s: 12.5, e: 13.25 }),
    it(0, '写周报', 'Weekly report', { s: 14, e: 15.5 }),
    it(0, '健身', 'Gym', { s: 18.5, e: 19.5, place: ['健身房', 'Gym'] }),
    it(0, '交季度报告', 'Submit Q4 report', { dueH: 23.98, est: .5 }),
    it(0, '回复邮件', 'Reply to emails', { s: 9.75, e: 9.75, done: true }),
    it(0, '买牛奶', 'Buy milk', { est: .5 }),
    it(1, '数据结构', 'Data Structures', { s: 8, e: 9.67, place: ['A301', 'A301'] }),
    it(1, '看牙医', 'Dentist', { s: 15, e: 16 }),
    it(2, '朋友聚餐', 'Dinner with friends', { s: 19, e: 21 }),
    it(3, '1:1 沟通', '1:1 with Alex', { s: 11, e: 11.5 }),
    it(-1, '读书会', 'Book club', { s: 20, e: 21.5 }),
    it(-2, '项目复盘', 'Retro', { s: 16, e: 17 }),
  ];
  // 月 / 年视图里的热度：前后两个月零星撒一些
  const POOL = [['开会', 'Meeting'], ['跑步', 'Run'], ['上课', 'Class'], ['写代码', 'Coding'], ['看电影', 'Movie'], ['复习', 'Review']];
  for (let k = -60; k <= 75; k++) {
    if (k >= -2 && k <= 3) continue;
    const r = Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1;
    if (r < .45) continue;
    const n = r > .85 ? 3 : r > .65 ? 2 : 1;
    for (let j = 0; j < n; j++) { const md = (x, n) => ((x % n) + n) % n, p = POOL[md(k * 7 + j * 3, POOL.length)], s = 9 + md(k + j * 5, 9); items.push(it(k, p[0], p[1], { s, e: s + 1 })); }
  }
  const SAMPLE = { v: 1, items };
  const LS = {};
  window.__TAURI__ = {
    core: { invoke: (cmd, a) => {
      if (cmd === 'sched_load') return Promise.resolve(JSON.stringify(SAMPLE));
      if (cmd === 'current_prefs') return Promise.resolve({ theme: 'light', font: '12', lang: ZH ? 'zh' : 'en' });
      if (cmd === 'copy_text') return Promise.resolve(true);
      if (cmd === 'date_pattern') return Promise.resolve('yyyy/M/d');
      return Promise.resolve(null);
    } },
    event: { listen: (ch, fn) => { LS[ch] = fn; return Promise.resolve(); }, emitTo: () => Promise.resolve() },
  };
  window.fire = (ch, p) => LS[ch] && LS[ch]({ payload: p });
  addEventListener('DOMContentLoaded', () => document.documentElement.style.background = 'radial-gradient(60% 70% at 12% 18%, #c9d8f2 0%, transparent 60%), radial-gradient(55% 60% at 88% 12%, #f3d9c8 0%, transparent 60%), #e4e6ea');
  // 打开就把面板拉出来
  addEventListener('load', () => setTimeout(() => fire('panel-open'), 300));
})();
