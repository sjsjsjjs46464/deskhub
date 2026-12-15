// 在浏览器里模拟 Tauri，让 ui/toast.html 不装程序也能跑（录 README 动图 / 试界面用）。消息全是编的。
(() => {
  const ZH = /^zh/i.test(navigator.language);
  // 录屏固定在上午 10:20（日期还是今天），晚上录出来也是一天刚开始的样子
  const RD = Date, n0 = new RD(), off = new RD(n0.getFullYear(), n0.getMonth(), n0.getDate(), 10, 20) - n0;
  class FakeDate extends RD { constructor(...a) { if (a.length) super(...a); else super(RD.now() + off); } static now() { return RD.now() + off; } }
  window.Date = FakeDate;
  const LS = {};
  window.__TAURI__ = {
    core: { invoke: (cmd) => {
      if (cmd === 'current_prefs') return Promise.resolve({ theme: 'light', font: '12', lang: ZH ? 'zh' : 'en' });
      if (cmd === 'copy_text') return Promise.resolve(true);
      return Promise.resolve(null);
    } },
    // 「＋待办」会发给日程面板；这里假装面板收到了、回一句加到了哪天
    event: { listen: (ch, fn) => { LS[ch] = fn; return Promise.resolve(); },
      emitTo: (w, ch, p) => { setTimeout(() => fire('todo-added', { key: p.key, label: ZH ? '明天 10:00' : 'Tomorrow 10:00' }), 200); return Promise.resolve(); } },
  };
  window.fire = (ch, p) => LS[ch] && LS[ch]({ payload: p });
  const T = (o) => fire('toast', Object.assign({ project: '', failed: false, sticky: false, due: false, at: Date.now(), target: null }, o));
  let n = 0;
  window.DEMO = {
    wechat: () => T({ source: 'win:weixin.exe', sourceName: ZH ? '微信' : 'WeChat', badge: ZH ? '微' : 'W', target: '1001', title: ZH ? '有新消息' : 'New messages', text: ZH ? '点击打开微信' : 'Click to open WeChat' }),
    chat: (who, text) => T({ source: 'nc:Telegram', sourceName: 'Telegram', badge: 'TG', title: who, text }),
    slack: (title, text) => T({ source: 'nc:Slack', sourceName: 'Slack', badge: 'SL', title, text }),
    t3: () => T({ source: 't3', sourceName: 'T3 Code', badge: 'T3', target: 'th' + (++n), title: ZH ? '重构登录模块' : 'Refactor login flow',
      text: ZH ? '改完了：登录拆成三个小函数，测试全部通过。' : 'Done: split login into three small functions, all tests pass.' }),
    due: () => T({ source: 'sched', sourceName: ZH ? '日程提醒' : 'Reminder', badge: ZH ? '日程' : 'Cal', target: 'sched:d' + (++n), title: ZH ? '交季度报告' : 'Submit Q4 report',
      text: ZH ? '今天 18:00 截止 · 还剩 2 小时' : 'Due today 18:00 · 2h left', sticky: true, due: true }),
  };
  addEventListener('DOMContentLoaded', () => document.documentElement.style.background = 'radial-gradient(60% 70% at 12% 18%, #c9d8f2 0%, transparent 60%), radial-gradient(55% 60% at 88% 12%, #f3d9c8 0%, transparent 60%), #e4e6ea');
  addEventListener('DOMContentLoaded', () => { document.body.style.minHeight = '100vh'; });
})();
