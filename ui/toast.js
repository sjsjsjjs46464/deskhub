// DeskHub 通知区：每个来源一叠卡片
const stack = document.getElementById('stack');
const pill = document.getElementById('pill');

// ---------- Tauri 桥接 ----------
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const api = {
  empty: () => invoke('toast_empty'),
  open: (m) => invoke('toast_open', m),
  copy: (text) => invoke('copy_text', { text }),
  on: (ch, fn) => listen(ch, (e) => fn(e.payload)),
};

// ---------- 真实弹簧：解阻尼振动方程，采样成 CSS linear() ----------
function spring(stiffness, damping, mass = 1) {
  const w0 = Math.sqrt(stiffness / mass), zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const wd = w0 * Math.sqrt(Math.max(0, 1 - zeta * zeta));
  const x = (t) => zeta < 1
    ? 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + (zeta * w0 / wd) * Math.sin(wd * t))
    : 1 - (1 + w0 * t) * Math.exp(-w0 * t);
  let dur = 0.1;
  while (dur < 3 && !(Math.abs(1 - x(dur)) < 0.001 && Math.abs(1 - x(dur + 0.1)) < 0.001)) dur += 1 / 120;
  const pts = []; for (let i = 0; i <= 64; i++) pts.push(+x((i / 64) * dur).toFixed(4)); pts[64] = 1;
  return { easing: `linear(${pts.join(', ')})`, duration: Math.round(dur * 1000) };
}
const ENTER = spring(210, 22);  // 第一张卡片进场：一点点回弹
const MOVE  = spring(240, 31);  // 叠放 / 展开 / 滚动：干脆、无回弹
const POP   = spring(480, 30);  // 数字徽标出现：轻快、不弹
const SOFT  = spring(300, 32);  // 内容换新、后层轻沉：无回弹
const rootStyle = document.documentElement.style;
rootStyle.setProperty('--move', MOVE.easing); rootStyle.setProperty('--move-ms', MOVE.duration + 'ms');
rootStyle.setProperty('--pop', POP.easing);   rootStyle.setProperty('--pop-ms', POP.duration + 'ms');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const anim = (el, f, o) => (reduced ? null : el.animate(f, o));

const SHOW = 3;          // 叠放和展开时最多同时看到 3 张
const KEEP = 50;         // 每个来源最多保留 50 条
const MAX_DECKS = 3;     // 最多同时显示 3 个来源，更旧的收进胶囊
const LIFE = 6000;       // 没有新消息、鼠标也不在上面时，6 秒后自动收起（sticky 来源除外）
let H, PEEK, GAP, HH, RH;   // 都跟着字号走（HH：展开后应用标题栏高；RH：展开后每行高）
function measure() {
  const fs = parseFloat(getComputedStyle(stack).fontSize);
  H = fs * 5.3; PEEK = Math.round(fs * .5); GAP = Math.round(fs * .6); HH = fs * 2.55; RH = fs * 3.85;
}
const decks = new Map();
const order = [];        // 来源顺序，最新的在前（和 DOM 顺序一致）
const plain = (s) => String(s || '').replace(/```[\s\S]*?```/g, ' ').replace(/[#*`>|_]+/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- 界面文字：跟随系统语言（中文系统用中文，其余用英文） ----------
const STR = {
  zh: { todo: '加入待办（自动认时间）', added: '已加入', copy: '复制内容', close: '关闭', closeAll: '全部关闭', n: (n) => `${n} 条`, more: (n) => `还有 ${n} 条 · 滚轮查看`, end: (n) => `已到底 · 共 ${n} 条`, pill: (a, n) => `还有 ${a} 个应用 · ${n} 条` },
  en: { todo: 'Add to to-dos', added: 'Added', copy: 'Copy', close: 'Dismiss', closeAll: 'Dismiss all', n: (n) => `${n} messages`, more: (n) => `${n} more · scroll to see`, end: (n) => `End · ${n} in total`,
        pill: (a, n) => `${a} more app${a > 1 ? 's' : ''} · ${n} message${n > 1 ? 's' : ''}` },
};
let TXT = /^zh/i.test(navigator.language) ? STR.zh : STR.en;
const setLang = (l) => {
  TXT = STR[l] || STR.en; document.documentElement.lang = l === 'zh' ? 'zh-CN' : 'en';
  for (const d of decks.values()) place(d);
};

// ---------- 偏好：主题、字号 ----------
const setTheme = (t) => { document.documentElement.dataset.theme = t === 'dark' ? 'dark' : 'light'; };
const setFont = (px) => { stack.style.setProperty('--fs', (+px || 12) + 'px'); measure(); for (const d of decks.values()) place(d); };
measure();
invoke('current_prefs').then((p) => { setLang(p.lang); setTheme(p.theme); setFont(p.font); });
api.on('theme', setTheme);
api.on('font', setFont);

// ---------- 告诉 Rust 哪些区域是卡片：鼠标在上面才接收点击，其余穿透 ----------
let lastRects = '', reporting = false;
function reportRects() {
  const els = [...stack.querySelectorAll('.deck:not(.gone):not(.tucked)')];
  if (pill.classList.contains('on')) els.push(pill);
  if (tray) els.push(tray);
  const rects = els.map((el) => el.getBoundingClientRect()).filter((r) => r.height > 1)
    .map((r) => [r.left - 6, r.top - 4, r.width + 12, r.height + 10].map(Math.round));
  const sig = JSON.stringify(rects);
  if (sig !== lastRects) { lastRects = sig; invoke('toast_rects', { rects }); }
  if (decks.size || pill.classList.contains('on')) requestAnimationFrame(reportRects);
  else { reporting = false; lastRects = ''; }
}
const startReport = () => { if (!reporting) { reporting = true; requestAnimationFrame(reportRects); } };

// ---------- 卡片 ----------
const CARD_HTML = `<div class="inner">
    <div class="head"><span class="brand"><span class="badge"></span><span class="app"></span></span><span class="when"></span></div>
    <div class="body"><div class="title"></div><div class="text"></div></div>
  </div>
  <span class="rt"></span>
  <button class="btn todo"><svg class="i-add" viewBox="0 0 12 12"><rect x="1.5" y="1.5" width="9" height="9" rx="2.4"/><path d="M6 4v4M4 6h4"/></svg><svg class="i-ok" viewBox="0 0 12 12"><path d="M2.5 6.3l2.3 2.3 4.7-5"/></svg></button>
  <span class="hint"></span>
  <button class="btn copy"><svg class="i-copy" viewBox="0 0 12 12"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><path d="M8 4V2.8A1.3 1.3 0 0 0 6.7 1.5H2.8A1.3 1.3 0 0 0 1.5 2.8v3.9A1.3 1.3 0 0 0 2.8 8H4"/></svg><svg class="i-ok" viewBox="0 0 12 12"><path d="M2.5 6.3l2.3 2.3 4.7-5"/></svg></button>
  <button class="btn x"><svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg></button>`;

// 应用图标：认得的软件用线条图标，认不得的用描边方框写首字（图标是本地写死的 SVG，文字走 textContent）
function setBadge(el, m) {
  const svg = iconOf(m), sig = svg ? 'i:' + svg.length + m.source : 't:' + m.badge;
  if (el.dataset.sig === sig) return;
  el.dataset.sig = sig; el.classList.toggle('lt', !svg);
  if (svg) el.innerHTML = svg; else el.textContent = m.badge;
}

// 把消息填进卡片（textContent，天然防注入）；soft=true 时旧内容上移淡出、新内容从下面升上来
function fill(card, m, soft) {
  const set = (sel, v) => { const el = card.querySelector(sel); if (el.textContent !== v) el.textContent = v; };
  card.classList.toggle('failed', !!m.failed);
  card.classList.toggle('due', !!m.due);
  card.querySelector('.copy').style.display = m.text && !m.source.startsWith('win:') ? '' : 'none';   // 微信那种只有「有新消息」，没什么可复制
  // ＋待办：只给能读到正文的通知（微信闪光、日程提醒、T3 不给）
  const canTodo = !!(m.text || m.title) && m.source.startsWith('nc:'), td = card.querySelector('.todo');
  card.classList.toggle('can-todo', canTodo); td.style.display = canTodo ? '' : 'none'; td.title = m.added ? TXT.added + ' · ' + m.added : TXT.todo;
  td.classList.toggle('done', !!m.added);
  card.querySelector('.copy').title = TXT.copy; card.querySelector('.x').title = TXT.close;
  const app = card.querySelector('.app');
  const appSig = m.app + '|' + m.project;
  if (app.dataset.sig !== appSig) {
    app.dataset.sig = appSig; app.textContent = m.app;
    if (m.project) { const i = document.createElement('i'); i.textContent = ' · ' + m.project; app.appendChild(i); }
  }
  setBadge(card.querySelector('.badge'), m);
  set('.rt', m.when);
  if (!soft) { set('.when', m.when); set('.title', m.title); set('.text', m.text); return; }
  const body = card.querySelector('.body');
  card._ghost?.remove();
  const ghost = body.cloneNode(true);
  ghost.style.cssText = `position:absolute;left:${body.offsetLeft}px;top:${body.offsetTop}px;width:${body.offsetWidth}px;pointer-events:none`;
  card.appendChild(ghost); card._ghost = ghost;
  set('.when', m.when); set('.title', m.title); set('.text', m.text);
  const out = anim(ghost, [{ transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' }, { transform: 'translateY(-.65em)', opacity: 0, filter: 'blur(1.5px)' }],
    { duration: 200, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' });
  (out ? out.finished : Promise.resolve()).then(() => { if (card._ghost === ghost) card._ghost = null; ghost.remove(); }, () => {});
  anim(body, [{ transform: 'translateY(.65em)', opacity: 0, filter: 'blur(1.5px)' }, { transform: 'translateY(0)', opacity: 1, filter: 'blur(0)' }],
    { duration: SOFT.duration, easing: SOFT.easing, delay: 60, fill: 'backwards' });
}

// ---------- 布局：收起是叠放，展开是列表 ----------
function place(deck) {
  const open = deck.el.classList.contains('open');
  const n = deck.msgs.length;
  const grp = open && n > 1;      // 展开且不止一条：合成一张面板（应用标题栏 + 一行一条）
  deck.el.classList.toggle('grp', grp);
  deck.el.classList.toggle('due', deck.msgs.some((m) => m.due));
  const need = open ? n : Math.min(n, SHOW);
  while (deck.cards.length < need) addCard(deck, deck.cards.length);
  const STEP = RH + GAP;
  if (!deck.el.classList.contains('wheeling')) deck.sy = Math.max(0, Math.min(deck.sy, Math.max(0, n - SHOW) * STEP));
  deck.cards.forEach((c, i) => {
    if (i < n) fill(c, deck.msgs[i], false);
    let t, o, z = 100 - i, back = !open && i > 0;
    if (grp) {
      // 列表跟着滚动连续移动：滚出上沿的卡片缩进标签下面淡出；下沿外的下一张像收起时那样露出一条边，再往后的淡掉
      const y = i * STEP - deck.sy, bot = (SHOW - 1) * STEP;
      let yy = y, sc = 1; o = 1;
      if (y < 0) { const f = Math.min(1, -y / STEP); yy = -f * PEEK * .8; sc = 1 - f * .05; o = Math.max(0, 1 - f * 1.3); z = 40 + i; }
      else if (y > bot) {
        const f = Math.min(2, (y - bot) / STEP);
        yy = bot + Math.min(f, 1) * PEEK * 1.4; sc = 1 - Math.min(f, 1) * .05;
        o = f <= 1 ? 1 - f * .45 : Math.max(0, .55 - (f - 1) * .8); back = f > .5;
      }
      t = `translateY(${(HH + yy).toFixed(1)}px) scale(${sc.toFixed(4)})`;
    }
    else if (open) { t = 'translateY(0px)'; o = 1; }
    else {
      const d = Math.min(i, SHOW - 1);
      t = `translateY(${d * PEEK}px) scale(${1 - d * .05})`;
      o = i === 0 ? 1 : i < SHOW ? 1 - i * .24 : 0;
    }
    c.classList.toggle('back', back); c.style.zIndex = z;
    c.style.transform = t; c.style.opacity = o;
    c.classList.toggle('hide', grp ? (o < .6 || back) : !open && i >= SHOW);
  });
  const vis = Math.min(n, SHOW);
  const listH = grp ? HH + (vis - 1) * STEP + RH + (n > SHOW ? PEEK * 1.4 : 0) : H;
  // 标题栏：图标 + 应用名 + 共几条（悬停换成「全部关闭」）
  const m0 = deck.msgs[0];
  if (m0) {
    setBadge(deck.gbadge, m0);
    if (deck.gapp.textContent !== m0.app) deck.gapp.textContent = m0.app;
    deck.gn.textContent = TXT.n(n); deck.gx.title = TXT.closeAll;
  }
  deck.sheet.style.height = (grp ? listH : H) + 'px';
  const below = Math.max(0, n - Math.round(deck.sy / STEP) - SHOW);
  const scroll = open && n > SHOW;
  deck.el.classList.toggle('scroll', scroll);
  deck.el.classList.toggle('at-end', below === 0);
  deck.more.classList.toggle('on', scroll);
  deck.more.textContent = below > 0 ? TXT.more(below) : TXT.end(n);
  deck.more.style.top = (listH + 4) + 'px';
  const h = open ? listH + (scroll ? 4 + deck.more.offsetHeight : 0) : H + (vis - 1) * PEEK;
  deck.vp.style.height = (open ? listH : h) + 'px';
  deck.el.style.height = h + 'px';
}

function addCard(deck, i) {
  const c = document.createElement('div');
  c.className = 'card';
  c.innerHTML = CARD_HTML;
  // 新卡片先藏在上一层的正后方，place() 再把它推到自己的位置 → 看起来是从下面「长」出来
  const d = Math.max(0, Math.min(i, SHOW - 1) - 1);
  c.style.transition = 'none';
  c.style.transform = `translateY(${d * PEEK}px) scale(${1 - d * .05})`;
  c.style.opacity = 0;
  deck.vp.appendChild(c);
  c.offsetHeight;
  c.style.transition = '';
  deck.cards.push(c);
  if (i === 0) c.appendChild(deck.countEl);
  return c;
}

function trim(deck) {
  if (deck.el.classList.contains('open')) return;
  while (deck.cards.length > Math.min(deck.msgs.length, SHOW)) deck.cards.pop().remove();
}

function makeDeck(key) {
  const el = document.createElement('div');
  el.className = 'deck';
  el.innerHTML = '<div class="vp"></div><div class="more"></div>';
  const countEl = document.createElement('div');
  countEl.className = 'count';
  el.insertAdjacentHTML('afterbegin', '<div class="sheet"></div>');
  el.insertAdjacentHTML('beforeend', '<div class="ghead"><div class="head"><span class="brand"><span class="badge"></span><span class="app"></span></span><span class="gn"></span>'
    + '<button class="btn x gx"><svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2l-6 6"/></svg></button></div></div>');
  const gh = el.querySelector('.ghead');
  const deck = { key, el, vp: el.querySelector('.vp'), more: el.querySelector('.more'), sheet: el.querySelector('.sheet'), ghead: gh,
    gbadge: gh.querySelector('.badge'), gapp: gh.querySelector('.app'), gn: gh.querySelector('.gn'), gx: gh.querySelector('.gx'),
    cards: [], msgs: [], sy: 0, countEl, shown: 0, rolling: false };
  el.addEventListener('mouseenter', () => { deck.touched = true; clearTimeout(deck.trimT); el.classList.add('open'); place(deck); });
  el.addEventListener('mouseleave', () => {
    el.classList.remove('open', 'wheeling'); clearTimeout(deck.snapT); deck.sy = 0; place(deck);
    deck.trimT = setTimeout(() => trim(deck), MOVE.duration);
  });
  // 滚轮：鼠标滚轮一格正好翻一张（弹簧过去）；触控板跟手连续滚，松手吸附到整张；到头了有一点橡皮筋回弹
  const snap = (to) => { el.classList.remove('wheeling'); deck.sy = to; place(deck); };
  el.addEventListener('wheel', (e) => {
    if (!el.classList.contains('grp') || deck.msgs.length <= SHOW) return;
    e.preventDefault();
    const STEP = RH + GAP, max = (deck.msgs.length - SHOW) * STEP;
    let d = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
    clearTimeout(deck.snapT);
    if (Math.abs(d) >= 50) {
      const to = Math.round(deck.sy / STEP + Math.sign(d)) * STEP;
      if (to < 0 || to > max) { snap(to < 0 ? -STEP * .14 : max + STEP * .14); deck.snapT = setTimeout(() => snap(to < 0 ? 0 : max), 140); }
      else snap(to);
      return;
    }
    if (deck.sy < 0 || deck.sy > max) d *= .35;
    deck.sy = Math.max(-STEP * .5, Math.min(max + STEP * .5, deck.sy + d));
    el.classList.add('wheeling'); place(deck);
    deck.snapT = setTimeout(() => snap(Math.max(0, Math.min(max, Math.round(deck.sy / STEP) * STEP))), 120);
  }, { passive: false });
  el.addEventListener('click', async (e) => {
    if (deck.closing || performance.now() - (deck._dragAt || 0) < 350) return;   // 刚拖过，不算点
    if (e.target.closest('.ghead')) {
      // 标题栏：× 收起这个应用的全部消息；点别处打开这个应用（最新那条）
      if (e.target.closest('.gx')) return dismiss(deck.key, 'right');
      const m = deck.msgs[0]; if (m?.target) api.open({ source: m.source, target: m.target });
      return dismiss(deck.key, 'accept');
    }
    const card = e.target.closest('.card'); if (!card) return;
    const i = Math.max(0, deck.cards.indexOf(card)), m = deck.msgs[i]; if (!m) return;
    if (e.target.closest('.todo')) {
      if (m.added || m.todoKey) return;
      m.todoKey = 'k' + Date.now() + Math.random().toString(36).slice(2, 6);
      const text = m.text && m.text.length >= 4 ? m.text : [m.title, m.text].filter(Boolean).join(' ');
      TODO_WAIT.set(m.todoKey, m);
      window.__TAURI__.event.emitTo('panel', 'msg-todo', { key: m.todoKey, app: m.app, text });
      setTimeout(() => { if (TODO_WAIT.get(m.todoKey) === m) { TODO_WAIT.delete(m.todoKey); m.todoKey = null; } }, 3000);
      return;
    }
    const copy = e.target.closest('.copy');
    if (copy) {
      if (await api.copy(m.rawText || m.text)) { copy.classList.add('done'); setTimeout(() => copy.classList.remove('done'), 1200); }
      return;
    }
    // 点 ×：合成面板时只关这一条，单张时关这一叠；点卡片打开对应的软件，整叠收起
    if (e.target.closest('.x')) return el.classList.contains('grp') ? removeMsg(deck, i, 'right') : dismiss(deck.key, 'right');
    if (m.target) api.open({ source: m.source, target: m.target });
    dismiss(deck.key, 'accept');
  });
  // 按住往右拖 = 点 ×：拖面板里的某一行只关这一条；拖标题栏或单张卡片，整个应用一起收走。没拖够就弹回去
  let drag = null;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || deck.closing || e.target.closest('.btn')) return;
    const card = e.target.closest('.card');
    if (!card && !e.target.closest('.ghead')) return;
    const row = card && el.classList.contains('grp') ? card : null;
    drag = { row, mv: row || el, id: e.pointerId, x0: e.clientX, y0: e.clientY, dx: 0, t: performance.now(), v: 0, on: false };
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x0;
    if (!drag.on) {
      if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(e.clientY - drag.y0)) return;
      drag.on = true; el.setPointerCapture(e.pointerId); drag.mv.style.transition = 'none';
    }
    const now = performance.now(); drag.v = (dx - drag.dx) / Math.max(1, now - drag.t); drag.t = now; drag.dx = dx;
    drag.mv.style.translate = `${(dx > 0 ? dx : dx / 4).toFixed(1)}px 0`;   // 往左拖有阻力
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const d = drag; drag = null; if (!d.on) return;
    deck._dragAt = performance.now();
    d.mv.style.transition = '';
    if (!deck.closing && (d.dx > 90 || (d.dx > 30 && d.v > .5))) {
      const i = d.row ? deck.cards.indexOf(d.row) : -1;
      return i >= 0 ? removeMsg(deck, i, 'right') : dismiss(deck.key, 'right');
    }
    d.mv.style.transition = 'translate .34s cubic-bezier(.2,1.35,.4,1)'; d.mv.style.translate = '0px 0';
    setTimeout(() => { d.mv.style.transition = ''; d.mv.style.translate = ''; }, 360);
  };
  el.addEventListener('pointerup', endDrag); el.addEventListener('pointercancel', endDrag);
  decks.set(key, deck);
  return deck;
}

function flip(mutate) {
  const before = new Map([...stack.children].map((c) => [c, c.getBoundingClientRect()]));
  mutate();
  for (const [c, r] of before) {
    if (!r.height || !c.isConnected || c.classList.contains('gone')) continue;
    const dy = r.top - c.getBoundingClientRect().top;
    if (Math.abs(dy) > .5) anim(c, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: MOVE.duration, easing: MOVE.easing, composite: 'add' });
  }
}

// ---------- 来源多了：最多显示 3 叠，更旧的收进底部胶囊 ----------
const OUT = { transform: 'translateY(.8em) scale(.9)', opacity: 0, filter: 'blur(3px)' };
function conceal(d) {
  d.hidden = true;
  d.el.style.pointerEvents = 'none';
  const a = anim(d.el, [{ transform: 'none', opacity: 1, filter: 'blur(0)' }, OUT], { duration: 260, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' });
  (a ? a.finished : Promise.resolve()).then(() => {
    if (!d.hidden) return;
    flip(() => d.el.classList.add('gone'));
    a?.cancel();
  }, () => {});
}
function reveal(d) {
  d.hidden = false;
  d.el.getAnimations().forEach((x) => x.cancel());
  d.el.classList.remove('gone');
  d.el.style.pointerEvents = '';
  anim(d.el, [OUT, { transform: 'none', opacity: 1, filter: 'blur(0)' }], { duration: MOVE.duration, easing: MOVE.easing });
}
function layoutDecks() {
  const lim = stack.classList.contains('all') ? Infinity : MAX_DECKS;
  const hid = [];
  order.filter((k) => !decks.get(k).tucked).forEach((k, i) => {
    const d = decks.get(k);
    if (i < lim) { if (d.hidden) reveal(d); }
    else { if (!d.hidden) conceal(d); hid.push(d); }
  });
  if (hid.length) {
    const bs = pill.querySelector('.bs'); bs.innerHTML = '';
    for (const d of hid.slice(0, 3)) { const s = document.createElement('span'); s.className = 'badge'; setBadge(s, d.msgs[0]); bs.appendChild(s); }
    const t = pill.querySelector('.t');
    const txt = TXT.pill(hid.length, hid.reduce((s, d) => s + d.msgs.length, 0));
    if (t.textContent !== txt) {
      t.textContent = txt;
      if (pill.classList.contains('on')) anim(t, [{ opacity: .3 }, { opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' });
    }
  }
  pill.classList.toggle('on', hid.length > 0);
}
pill.addEventListener('mouseenter', () => { stack.classList.add('all'); flip(layoutDecks); });
stack.addEventListener('mouseleave', () => { if (stack.classList.contains('all')) { stack.classList.remove('all'); flip(layoutDecks); } });

// ---------- 数字：连发时最多每 180ms 滚一次，直接滚到最新值 ----------
function setCount(deck) {
  const n = deck.msgs.length, el = deck.countEl;
  if (n <= SHOW) { el.classList.remove('on'); deck.shown = n; return; }
  const label = (v) => (v > 99 ? '99+' : String(v));
  if (!el.classList.contains('on')) {
    el.innerHTML = `<span class="n">${label(n)}</span>`; deck.shown = n;
    requestAnimationFrame(() => el.classList.add('on'));
    return;
  }
  if (deck.rolling || deck.shown === n) return;
  deck.rolling = true;
  const old = el.querySelector('.n');
  const nu = document.createElement('span');
  nu.className = 'n'; nu.textContent = label(n);
  el.appendChild(nu); deck.shown = n;
  if (old) anim(old, [{ transform: 'translateY(0)', opacity: 1 }, { transform: 'translateY(-70%)', opacity: 0 }], { duration: 200, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
  anim(nu, [{ transform: 'translateY(70%)', opacity: 0 }, { transform: 'translateY(0)', opacity: 1 }], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' });
  setTimeout(() => { old?.remove(); deck.rolling = false; if (deck.shown !== deck.msgs.length) setCount(deck); }, reduced ? 0 : 180);
}

// ---------- 自动收起：鼠标在通知区上时暂停 ----------
// 鼠标停留超过 1 秒（算看过了）又没点开就移走：剩余时间缩到 2 秒，加快收起
const READ_MS = 1000, FAST = 2000;
let hoverAt = 0;
// AI 跑完的卡（T3 / Claude Code）多留一会儿：你可能正在别的软件里，6 秒太容易错过
const LIFE_AI = 20000, isAI = (m) => m.source === 't3' || m.source === 'cli:claude';
function arm(deck, ms = deck.msgs.some(isAI) ? LIFE_AI : LIFE) {
  clearTimeout(deck.lifeT);
  if (deck.sticky) return;
  deck.dieAt = Date.now() + ms;
  deck.lifeT = setTimeout(function tick() {
    if (stack.matches(':hover')) { deck.dieAt = Date.now() + 1500; deck.lifeT = setTimeout(tick, 1500); return; }
    if (!deck.touched && !deck.revived) tuck(deck); else dismiss(deck.key, 'right');
  }, ms);
}

// ---------- 没看见就收回去的：都收进屏幕右上角同一条小边，叠几层表示收了几个；30 秒内鼠标划过去，全部重新弹出来 ----------
// 你碰过的（鼠标进去过、点过）不留；从小边弹回来的那次，按「看过了」走：鼠标离开几秒就彻底收走
const TUCK_MS = 30000;
let tray = null;
function drawTray() {
  const n = [...decks.values()].filter((d) => d.tucked).length;
  if (!n) {
    if (tray && !tray._out) { const t = tray; t._out = true; tray = null;
      const a = anim(t, [{ transform: 'none' }, { transform: 'translateX(100%)' }], { duration: 200, easing: 'cubic-bezier(.4,0,.7,.2)', fill: 'forwards' });
      (a ? a.finished : Promise.resolve()).then(() => t.remove(), () => t.remove()); }
    return;
  }
  if (!tray) {
    tray = document.createElement('div'); tray.id = 'tray';
    document.body.appendChild(tray);
    anim(tray, [{ transform: 'translateX(100%)' }, { transform: 'none' }], { duration: 360, delay: 200, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'backwards' });
    tray.addEventListener('mouseenter', untuckAll);
  }
  const hot = [...decks.values()].some((d) => d.tucked && d.msgs.some((m) => m.failed || m.due));
  tray.classList.toggle('hot', hot);
  const k = Math.min(n, 4);
  tray.style.top = stack.getBoundingClientRect().top + 'px';
  tray.style.height = H * .55 + 'px';   // 短短一截；条都一样长，越往里越淡
  if (tray._n !== k) { tray._n = k; tray.innerHTML = Array.from({ length: k }, (_, i) => `<i style="right:${i * 4}px;opacity:${[1, .62, .4, .25][i]}"></i>`).join('');
    anim(tray, [{ transform: 'translateX(-3px)' }, { transform: 'none' }], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' }); }
  startReport();
}
function tuck(deck) {
  deck.tucked = true;
  clearTimeout(deck.lifeT);
  deck.el.classList.add('tucked');
  deck.el.style.pointerEvents = 'none';
  const outs = deck.cards.filter((c) => +c.style.opacity > 0).map((c, i) =>
    anim(c, [{ transform: c.style.transform, opacity: c.style.opacity }, { transform: `translateX(calc(100% + 28px)) ${c.style.transform}`, opacity: 0 }], { duration: 280, easing: 'cubic-bezier(.4,0,.7,.2)', delay: i * 30, fill: 'forwards' }));
  // 滑走以后这一叠让出位置，下面的往上补
  Promise.all(outs.map((a) => a?.finished)).then(() => { if (deck.tucked) { flip(() => { deck.el.classList.add('gone'); layoutDecks(); }); outs.forEach((a) => a?.cancel()); } }, () => {});
  deck.stripT = setTimeout(() => dismiss(deck.key, 'right'), TUCK_MS);
  drawTray();
}
// 一叠从小边回来（revived：是你划出来的，按「看过了」收）
function untuck(deck, revived) {
  if (!deck.tucked) return;
  deck.tucked = false; deck.revived = revived; deck.touched = false;
  clearTimeout(deck.stripT);
  deck.el.getAnimations().forEach((a) => a.cancel());
  deck.cards.forEach((c) => c.getAnimations().forEach((a) => a.cancel()));
  deck.el.classList.remove('tucked', 'gone');
  deck.el.style.pointerEvents = '';
  deck.hidden = false;
  deck.cards.filter((c) => +c.style.opacity > 0).forEach((c, i) => {
    anim(c, [{ transform: 'translateX(calc(100% + 24px))' }, { transform: 'none' }], { duration: ENTER.duration, easing: ENTER.easing, delay: i * 30, composite: 'add' });
    anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)', delay: i * 30, fill: 'backwards' });
  });
  if (revived) arm(deck, 4000);   // 划出来以后：鼠标不放上去，4 秒收走；放上去就等你看完（离开后 2 秒）
}
// 鼠标划到小边：收着的全部出来，跟划到「还有 N 个应用」一样整片展开
function untuckAll() {
  const ds = [...decks.values()].filter((d) => d.tucked);
  if (!ds.length) return;
  stack.classList.add('all');
  flip(() => { for (const d of ds) untuck(d, true); layoutDecks(); });
  drawTray();
  // 划出来了但鼠标一直没进通知区：到时候把「全部展开」也收回来（进去过的话，离开时原来的逻辑会收）
  setTimeout(function chk() { if (stack.matches(':hover')) return; if (stack.classList.contains('all')) { stack.classList.remove('all'); flip(layoutDecks); } }, 4300);
}
stack.addEventListener('mouseenter', () => { hoverAt = Date.now(); });
stack.addEventListener('mouseleave', () => {
  if (hoverAt && Date.now() - hoverAt >= READ_MS) for (const d of decks.values()) if (!d.closing) arm(d, FAST);
  hoverAt = 0;
});

function push(key, m) {
  const isNew = !decks.has(key);
  const deck = decks.get(key) || makeDeck(key);
  if (deck.tucked) { untuck(deck, false); deck.hidden = true; drawTray(); }   // hidden：下面按「藏着的来新消息」挪到最上面再进场
  deck.revived = false; deck.touched = deck.el.matches(':hover');   // 来新的了：重新算你有没有看到
  // 同一个对话的旧消息先拿掉，只留最新的（任务栏闪光那种只知道「有新消息」的不合并：每来一次叠一张、数字加一）
  if (m.target && !m.source.startsWith('win:')) {
    const j = deck.msgs.findIndex((x) => x.target === m.target);
    if (j > 0) { deck.msgs.splice(j, 1); const c = deck.cards[j]; if (c) { deck.cards.splice(j, 1); c.remove(); } }
    else if (j === 0) deck.msgs.shift();
  }
  deck.msgs.unshift(m);
  if (deck.msgs.length > KEEP) deck.msgs.pop();
  deck.sticky = deck.msgs.some((x) => x.sticky);   // 一叠里还有常驻的（比如今天的截止），整叠就不自动收起
  if (deck.el.classList.contains('open') && deck.sy > 0) deck.sy += RH + GAP;   // 正在往下翻看时来新消息，不把你看的位置冲掉

  if (isNew) {
    let c;
    flip(() => {
      stack.insertBefore(deck.el, stack.firstChild); order.unshift(key);
      c = addCard(deck, 0);
      fill(c, m, false);
      c.style.opacity = 1;
      place(deck);
      layoutDecks();
    });
    anim(c, [{ transform: 'translateX(calc(100% + 24px))' }, { transform: 'none' }], { duration: ENTER.duration, easing: ENTER.easing, composite: 'add' });
    anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'cubic-bezier(.22,1,.36,1)' });
  } else if (deck.hidden) {
    flip(() => {
      stack.insertBefore(deck.el, stack.firstChild); order.splice(order.indexOf(key), 1); order.unshift(key);
      place(deck);
      layoutDecks();
    });
  } else {
    if (deck.cards[0]) fill(deck.cards[0], m, true);
    place(deck);
    deck.cards.slice(1, SHOW).forEach((c, i) =>
      anim(c, [{ transform: 'translateY(0)' }, { transform: `translateY(${2 + i}px)` }, { transform: 'translateY(0)' }],
        { duration: 420, easing: 'cubic-bezier(.33,0,.2,1)', delay: 40 + i * 40, composite: 'add' }));
    layoutDecks();
  }
  setCount(deck);
  arm(deck);
  startReport();
}

// 一叠里只拿掉一条：这张卡片退场，下面的顺势补上
function removeMsg(deck, i, how) {
  if (deck.msgs.length <= 1) return dismiss(deck.key, how);
  const c = deck.cards[i];
  deck.msgs.splice(i, 1);
  const was = deck.sticky; deck.sticky = deck.msgs.some((x) => x.sticky); if (was && !deck.sticky) arm(deck);
  if (c) deck.cards.splice(i, 1);
  const done = () => {
    c?.remove();
    if (deck.cards[0] && deck.countEl.parentNode !== deck.cards[0]) deck.cards[0].appendChild(deck.countEl);
    place(deck); setCount(deck);
  };
  if (!c) return done();
  c.style.pointerEvents = 'none';
  const a = how === 'accept'
    ? anim(c, [{ opacity: 1 }, { opacity: 0, transform: c.style.transform + ' scale(.96)' }], { duration: 200, easing: 'cubic-bezier(.4,0,.7,.2)', fill: 'forwards' })
    : anim(c, [{ opacity: 1 }, { opacity: 0, transform: `translateX(calc(100% + 28px)) ${c.style.transform}` }], { duration: 240, easing: 'cubic-bezier(.4,0,.7,.2)', fill: 'forwards' });
  // 先让其他卡片补位，被拿掉的那张同时退场
  if (deck.cards[0] && deck.countEl.parentNode !== deck.cards[0]) deck.cards[0].appendChild(deck.countEl);
  place(deck); setCount(deck);
  (a ? a.finished : Promise.resolve()).then(() => c.remove(), () => c.remove());
}

// 整叠收起：向右滑走（或点开后原地淡出），然后高度收拢
function dismiss(key, how) {
  const deck = decks.get(key); if (!deck) return;
  decks.delete(key);
  clearTimeout(deck.lifeT);
  deck.closing = true;
  order.splice(order.indexOf(key), 1);
  deck.el.style.pointerEvents = 'none';
  const finish = () => { deck.el.remove(); layoutDecks(); if (!decks.size) { pill.classList.remove('on'); api.empty(); } };
  if (deck.hidden) { finish(); return; }
  if (deck.tucked) { clearTimeout(deck.stripT); deck.tucked = false; deck.el.remove(); layoutDecks(); drawTray(); if (!decks.size) { pill.classList.remove('on'); api.empty(); } return; }
  const live = deck.cards.filter((c) => +c.style.opacity > 0);
  const outs = live.map((c, i) => how === 'accept'
    ? anim(c, [{ opacity: c.style.opacity, transform: c.style.transform }, { opacity: 0, transform: c.style.transform + ' scale(.96)' }], { duration: 220, easing: 'cubic-bezier(.4,0,.7,.2)', delay: i * 20, fill: 'forwards' })
    : anim(c, [{ transform: c.style.transform, opacity: c.style.opacity }, { transform: `translateX(calc(100% + 28px)) ${c.style.transform}`, opacity: 0 }], { duration: 280, easing: 'cubic-bezier(.4,0,.7,.2)', delay: i * 30, fill: 'forwards' }));
  Promise.all(outs.map((a) => a?.finished)).then(() => {
    const a = anim(deck.el, [{ height: deck.el.offsetHeight + 'px', marginBottom: getComputedStyle(deck.el).marginBottom }, { height: '0px', marginBottom: '0px' }], { duration: MOVE.duration, easing: MOVE.easing, fill: 'forwards' });
    (a ? a.finished : Promise.resolve()).then(() => flip(finish));
  });
}

// 日程面板加好了待办：按钮变成 ✓，卡片上提示认出的时间
const TODO_WAIT = new Map();
api.on('todo-added', ({ key, label }) => {
  const m = TODO_WAIT.get(key); if (!m) return;
  TODO_WAIT.delete(key); m.added = label || TXT.added;
  for (const d of decks.values()) {
    const i = d.msgs.indexOf(m), c = d.cards[i]; if (i < 0 || !c) continue;
    fill(c, m, false);
    const h = c.querySelector('.hint'); h.textContent = '✓ ' + TXT.added + ' · ' + m.added; h.classList.add('on');
    clearTimeout(c._hintT); c._hintT = setTimeout(() => h.classList.remove('on'), 2600);
    arm(d);
  }
});

// 那个窗口已经被你切过去（或关掉）了：对应卡片悄悄收起
api.on('toast-clear', (target) => {
  for (const d of [...decks.values()]) {
    if (d.closing || !d.msgs.some((m) => m.target === target)) continue;
    if (d.msgs.every((m) => m.target === target)) { dismiss(d.key, 'accept'); continue; }   // 整叠都是这个窗口的：一起收
    for (let i = d.msgs.length - 1; i >= 0; i--) if (d.msgs[i].target === target) removeMsg(d, i, 'accept');
  }
});

// ---------- 来自 Rust 的通知 ----------
// 你自己切到 T3 / 终端了：那边跑完的卡（不倒计时的）悄悄收起
api.on('toast-clear-src', (src) => {
  for (const d of [...decks.values()]) {
    if (d.closing || !d.msgs.some((m) => m.source === src)) continue;
    if (d.msgs.every((m) => m.source === src)) { dismiss(d.key, 'accept'); continue; }
    for (let i = d.msgs.length - 1; i >= 0; i--) if (d.msgs[i].source === src) removeMsg(d, i, 'accept');
  }
});
api.on('toast', (t) => {
  push(t.source, {
    source: t.source, target: t.target, badge: t.badge, app: t.sourceName,
    project: t.project && t.project !== t.sourceName ? t.project : '',
    title: t.title, text: plain(t.text), rawText: t.text, failed: t.failed, sticky: !!t.sticky, due: !!t.due,
    when: new Date(t.at).toTimeString().slice(0, 5),
  });
});
