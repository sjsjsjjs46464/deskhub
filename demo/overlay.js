// 录动图用：无头浏览器不画鼠标，这里画一个跟着真实鼠标事件走的假鼠标；再加一条底部字幕（window.__caption）
addEventListener('DOMContentLoaded', () => {
  const st = document.createElement('style');
  st.textContent = `
  #__cap { position: fixed; left: 50%; bottom: 22px; transform: translate(-50%, 6px); z-index: 2147483647; padding: 8px 18px; border-radius: 999px;
    background: rgba(23,24,28,.9); color: #fff; font: 15px/1.5 "Segoe UI", "Microsoft YaHei UI", system-ui, sans-serif; letter-spacing: .02em;
    opacity: 0; transition: opacity .25s, transform .25s; white-space: nowrap; pointer-events: none; }
  #__cap.on { opacity: 1; transform: translate(-50%, 0); }
  #__cur { position: fixed; left: -40px; top: -40px; z-index: 2147483647; pointer-events: none; width: 22px; height: 22px; transform: translate(-3px, -2px); }
  #__cur .ring { position: absolute; left: -11px; top: -11px; width: 26px; height: 26px; border-radius: 50%; border: 2px solid rgba(61,108,240,.7); opacity: 0; }
  #__cur.down .ring { animation: __ring .45s ease-out; }
  #__cur.wheel .ring { animation: __ring .35s ease-out; border-color: rgba(240,120,40,.75); }
  @keyframes __ring { from { opacity: 1; transform: scale(.4); } to { opacity: 0; transform: scale(1.3); } }`;
  document.head.appendChild(st);
  const cur = document.createElement('div'); cur.id = '__cur';
  cur.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l14 9.2-6.3 1.3 3.6 6.6-2.4 1.3-3.6-6.6L3.6 18z" fill="#17181c" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg><div class="ring"></div>';
  const cap = document.createElement('div'); cap.id = '__cap';
  const top = () => document.documentElement.append(cap, cur);
  top(); setInterval(top, 500);
  addEventListener('mousemove', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; }, true);
  addEventListener('mousedown', () => { cur.classList.remove('down'); void cur.offsetWidth; cur.classList.add('down'); }, true);
  addEventListener('wheel', (e) => { cur.style.left = e.clientX + 'px'; cur.style.top = e.clientY + 'px'; cur.classList.remove('wheel'); void cur.offsetWidth; cur.classList.add('wheel'); }, true);
  window.__caption = (t) => { if (!t) { cap.classList.remove('on'); return; } cap.textContent = t; cap.classList.add('on'); };
});
