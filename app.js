// 盯票：讀取 routes.json 與 data/prices.json，畫出首頁、航線詳情、搜尋頁。
const app = document.getElementById('app');
let ROUTES = [], DATA = { routes: {} };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n == null ? '—' : 'NT$' + Number(n).toLocaleString('en-US'));
const md = (iso) => { if (!iso) return ''; const [, m, d] = iso.split('-'); return `${+m}/${+d}`; };
const AIRPORTS = { KHH: '高雄', TPE: '桃園', TSA: '松山', RMQ: '台中', NRT: '成田', HND: '羽田', KIX: '關西', ICN: '仁川', BKK: '曼谷' };

function repoInfo() {
  const h = location.hostname;
  if (!h.endsWith('github.io')) return null;
  const owner = h.split('.')[0];
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return { owner, repo: seg || `${owner}.github.io` };
}

function change(today, yest) {
  if (today == null || yest == null) return { text: '—', cls: 'flat' };
  const d = today - yest;
  if (d < 0) return { text: '↓ ' + money(-d), cls: 'down' };
  if (d > 0) return { text: '↑ ' + money(d), cls: 'up' };
  return { text: '— 持平', cls: 'flat' };
}
function gap(price, target) {
  if (price == null || !target) return { text: '—', cls: 'flat' };
  return price <= target ? { text: '已低於目標價', cls: 'down' } : { text: '還差 ' + money(price - target), cls: 'flat' };
}
function periodText(r) {
  const trip = r.trip === 'one-way' ? '單程' : `來回・玩 ${Math.min(...r.stay_days)}–${Math.max(...r.stay_days)} 天`;
  return `${md(r.depart_from)} – ${md(r.depart_to)} 出發・${trip}`;
}
function routeState(r) {
  const rs = DATA.routes[r.id];
  if (!rs || !rs.latest) return null;
  const main = r.trip === 'one-way' ? rs.latest.oneWay : rs.latest.roundTrip;
  const h = rs.history || [];
  const t = h[h.length - 1], y = h[h.length - 2];
  return { rs, main, ow: rs.latest.oneWay, today: t, yest: y };
}
function whenText(b) {
  if (!b) return '';
  return b.ret ? `${md(b.dep)} 去・${md(b.ret)} 回・${AIRPORTS[b.to] || b.to}` : `${md(b.dep)}・${AIRPORTS[b.to] || b.to}`;
}

// ---------- 首頁 ----------
function renderHome() {
  const cards = ROUTES.map((r) => {
    const s = routeState(r);
    const price = s?.main?.min;
    const c = change(s?.today?.min, s?.yest?.min);
    const g = gap(price, r.target);
    return `
    <a class="card route-card" href="#/route/${encodeURIComponent(r.id)}">
      <div>
        <div class="route-title">${esc(r.name)}</div>
        <div class="muted" style="margin-top:4px">${esc(periodText(r))}</div>
      </div>
      <div>
        <div class="muted">目前最低</div>
        <div class="price">${money(price)}</div>
        <div class="muted">${s?.main?.best ? esc(s.main.best.airlines.join('、') + '・' + whenText(s.main.best)) : '還沒有資料，等第一次查價'}</div>
      </div>
      <div class="pair">
        <div><div class="muted">比昨天</div><div class="val ${c.cls}">${c.text}</div></div>
        <div><div class="muted">離目標價 ${money(r.target)}</div><div class="val ${g.cls}">${g.text}</div></div>
      </div>
    </a>`;
  }).join('');
  app.innerHTML = `
    <div class="row-between">
      <div>
        <h1>我釘選的航線</h1>
        <p class="sub">每天自動更新一次・最後更新 ${DATA.updated ? esc(DATA.updated.replace('T', ' ').slice(0, 16)) : '尚未更新'}</p>
      </div>
      <a class="btn" href="#/search">＋ 新增釘選航線</a>
    </div>
    ${ROUTES.length ? `<div class="grid">${cards}</div>` : '<div class="card empty">還沒有釘選的航線，到「搜尋航班」加一條吧。</div>'}
    <p class="note">價格來自 Google Flights，以實際訂票頁面為準。</p>`;
}

// ---------- 航線詳情 ----------
function chartSVG(history, target) {
  const pts = history.filter((h) => h.min != null);
  if (pts.length < 2) return '<div class="empty">累積兩天以上的資料就會出現走勢圖。</div>';
  const vals = pts.map((p) => p.min).concat(target ? [target] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.15, 200); lo -= pad; hi += pad;
  const W = 1000, H = 280, L = 70, R = 20, T = 20, B = 40;
  const x = (i) => L + (i * (W - L - R)) / (pts.length - 1);
  const y = (v) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.min).toFixed(1)}`).join(' ');
  const ticks = [0, 1, 2, 3].map((k) => lo + ((hi - lo) * k) / 3);
  const last = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="最低價走勢，最新 ${money(last.min)}" style="display:block">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="#F0F1F3"/><text x="${L - 10}" y="${y(v) + 4}" text-anchor="end" font-size="13" fill="#4B5563">${Math.round(v).toLocaleString('en-US')}</text>`).join('')}
    ${target ? `<line x1="${L}" x2="${W - R}" y1="${y(target)}" y2="${y(target)}" stroke="#C2410C" stroke-width="2" stroke-dasharray="6 6"/>` : ''}
    <path d="${d}" fill="none" stroke="#2563EB" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${x(pts.length - 1)}" cy="${y(last.min)}" r="6" fill="#2563EB" stroke="#fff" stroke-width="2"/>
    <text x="${L}" y="${H - 12}" font-size="13" fill="#4B5563">${md(pts[0].date)}</text>
    <text x="${W - R}" y="${H - 12}" text-anchor="end" font-size="13" fill="#4B5563">${md(last.date)}</text>
  </svg>`;
}

function renderRoute(id) {
  const r = ROUTES.find((x) => x.id === id);
  if (!r) { app.innerHTML = '<div class="card empty">找不到這條航線。<a href="#/">回首頁</a></div>'; return; }
  const s = routeState(r);
  const main = s?.main;
  const c = change(s?.today?.min, s?.yest?.min);
  const g = gap(main?.min, r.target);
  const yAir = s?.yest?.byAirline || {};

  const rows = (main?.byAirline || []).map((a, i) => {
    const ac = change(a.price, yAir[a.name]);
    const ag = gap(a.price, r.target);
    return `<div class="table-row ${i === 0 ? 'best' : ''}">
      <span style="font-weight:600">${esc(a.name)}${i === 0 ? '<span class="tag">最便宜</span>' : ''}</span>
      <span style="font-size:18px;font-weight:700">${money(a.price)}</span>
      <a href="${esc(a.link)}" target="_blank" rel="noopener">${esc(whenText(a))}${a.stops ? `・轉 ${a.stops} 次` : '・直飛'}</a>
      <span class="${ac.cls}" style="font-weight:600">${ac.text}</span>
      <span class="${ag.cls}">${ag.text}</span>
    </div>`;
  }).join('');

  const top = (main?.top || []).map((t, i) => `<div class="table-row" style="grid-template-columns: 40px 2fr 1.2fr 1.5fr">
      <span class="muted">${i + 1}</span>
      <a href="${esc(t.link)}" target="_blank" rel="noopener">${esc(whenText(t))}</a>
      <span style="font-weight:700">${money(t.price)}</span>
      <span class="muted">${esc(t.airlines.join('、'))}</span>
    </div>`).join('');

  app.innerHTML = `
    <a href="#/" class="muted">← 回首頁</a>
    <div class="row-between">
      <div>
        <h1>${esc(r.name)}</h1>
        <p class="sub">${esc(periodText(r))}・${r.adults || 1} 位成人・抵達 ${r.to.map((t) => AIRPORTS[t] || t).join('、')}</p>
      </div>
      <span class="muted">上次查價 ${s?.rs?.latest?.checkedAt ? esc(s.rs.latest.checkedAt.replace('T', ' ').slice(0, 16)) : '—'}</span>
    </div>
    <div class="stats">
      <div class="card stat"><div class="muted">現在最低價</div><div class="big">${money(main?.min)}</div>
        <div class="muted">${main?.best ? esc(main.best.airlines.join('、')) + '・' + esc(whenText(main.best)) : ''}</div></div>
      <div class="card stat"><div class="muted">比昨天</div><div class="big ${c.cls}">${c.text}</div>
        <div class="muted">昨天 ${money(s?.yest?.min)}</div></div>
      <div class="card stat"><div class="muted">目標價</div><div class="big">${money(r.target)}</div>
        <div class="muted ${g.cls}">${g.text}</div></div>
      ${r.trip !== 'one-way' && r.also_one_way ? `<div class="card stat"><div class="muted">單程最低</div><div class="big">${money(s?.ow?.min)}</div>
        <div class="muted">${s?.ow?.best ? esc(s.ow.best.airlines.join('、')) + '・' + esc(whenText(s.ow.best)) : ''}</div></div>` : ''}
    </div>

    <section class="card" style="overflow:hidden">
      <div class="section-head"><h2>各家航空價格</h2><span class="muted">由低到高・點日期可到 Google Flights 訂</span></div>
      ${rows ? `<div class="scroll"><div>
        <div class="table-head"><span>航空公司</span><span>現在最低</span><span>最便宜的日期</span><span>比昨天</span><span>離目標價</span></div>
        ${rows}</div></div>` : '<div class="empty">還沒有資料，等第一次查價。</div>'}
    </section>

    ${top ? `<section class="card" style="overflow:hidden">
      <div class="section-head"><h2>最便宜的 5 組日期</h2></div>${top}</section>` : ''}

    <section class="card pad" style="display:flex;flex-direction:column;gap:16px">
      <div class="row-between" style="align-items:center">
        <h2>最低價走勢</h2>
        <div class="legend">
          <span><span style="width:18px;height:3px;background:#2563EB;border-radius:2px"></span>最低價</span>
          <span><span style="width:18px;border-top:2px dashed #C2410C"></span>目標價 ${money(r.target)}</span>
        </div>
      </div>
      ${chartSVG(s?.rs?.history || [], r.target)}
    </section>
    <p class="note">要改目標價或日期，改 GitHub 上的 routes.json，下次查價就會套用。</p>`;
}

// ---------- 搜尋 ----------
let searchTrip = 'round-trip';
function renderSearch() {
  app.innerHTML = `
    <div><h1>搜尋航班</h1><p class="sub">查一次看 Google Flights；想每天盯就按「加入釘選」。</p></div>
    <form class="card search" id="sf">
      <div class="pills">
        <button type="button" class="pill ${searchTrip === 'round-trip' ? 'on' : ''}" data-trip="round-trip">來回</button>
        <button type="button" class="pill ${searchTrip === 'one-way' ? 'on' : ''}" data-trip="one-way">單程</button>
      </div>
      <div class="fields">
        <label class="f">出發地（機場代碼）<input name="from" value="KHH" required></label>
        <label class="f">目的地（多個用逗號）<input name="to" value="NRT,HND" required></label>
        <label class="f">最早出發<input type="date" name="d1" required></label>
        <label class="f">最晚出發<input type="date" name="d2" required></label>
        ${searchTrip === 'round-trip' ? '<label class="f">玩幾天（例：4-6）<input name="stay" value="4-6"></label>' : ''}
        <label class="f">人數<select name="adults">${[1, 2, 3, 4, 5, 6].map((n) => `<option>${n}</option>`).join('')}</select></label>
        <label class="f">目標價（NT$）<input type="number" name="target" value="8000" min="0" step="100"></label>
        <label class="f">名稱<input name="name" placeholder="例：高雄 → 東京"></label>
      </div>
      <div class="row-between" style="align-items:center">
        <span class="muted">機場代碼：高雄 KHH、桃園 TPE、成田 NRT、羽田 HND、關西 KIX</span>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button type="button" class="btn ghost" id="gf">在 Google Flights 查</button>
          <button type="submit" class="btn">＋ 加入釘選</button>
        </div>
      </div>
    </form>
    <p class="note">「加入釘選」會打開 GitHub 的 routes.json 編輯頁，新航線已複製好，貼到最後面再按 Commit 就完成。</p>`;

  const f = document.getElementById('sf');
  const today = new Date(); const iso = (d) => d.toISOString().slice(0, 10);
  f.d1.value = iso(new Date(today.getTime() + 30 * 864e5));
  f.d2.value = iso(new Date(today.getTime() + 60 * 864e5));
  f.querySelectorAll('[data-trip]').forEach((b) => b.addEventListener('click', () => { searchTrip = b.dataset.trip; renderSearch(); }));

  const read = () => {
    const codes = (v) => v.toUpperCase().split(/[,，\s]+/).filter(Boolean);
    const [s1, s2] = (f.stay?.value || '5').split(/[-~–]/).map((n) => parseInt(n, 10));
    const lo = s1 || 5, hi = s2 || lo;
    const stays = []; for (let i = Math.min(lo, hi); i <= Math.max(lo, hi); i++) stays.push(i);
    return { from: codes(f.from.value)[0], to: codes(f.to.value), d1: f.d1.value, d2: f.d2.value, stays,
      adults: +f.adults.value, target: +f.target.value || 0, name: f.name.value.trim() };
  };

  document.getElementById('gf').addEventListener('click', () => {
    const v = read();
    let q = `Flights from ${v.from} to ${v.to[0]} on ${v.d1}`;
    if (searchTrip === 'round-trip') {
      const ret = new Date(new Date(v.d1).getTime() + v.stays[0] * 864e5).toISOString().slice(0, 10);
      q += ` through ${ret}`;
    } else q += ' one way';
    window.open(`https://www.google.com/travel/flights?q=${encodeURIComponent(q)}&curr=TWD&hl=zh-TW`, '_blank', 'noopener');
  });

  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = read();
    if (!v.from || !v.to.length || !v.d1 || !v.d2) return toast('請把出發地、目的地、日期填完整');
    const id = `${v.from}-${v.to[0]}-${v.d1.slice(5, 7)}${v.d1.slice(8)}-${Date.now().toString(36).slice(-4)}`.toLowerCase();
    const route = { id, name: v.name || `${AIRPORTS[v.from] || v.from} → ${v.to.map((t) => AIRPORTS[t] || t).join('/')}`,
      from: v.from, to: v.to, depart_from: v.d1, depart_to: v.d2, trip: searchTrip,
      stay_days: searchTrip === 'round-trip' ? v.stays : [], also_one_way: false, target: v.target, adults: v.adults, seat: 'economy' };
    const snippet = ',\n  ' + JSON.stringify(route, null, 2).replace(/\n/g, '\n  ');
    try { await navigator.clipboard.writeText(snippet); } catch { /* 有些瀏覽器不給複製 */ }
    const info = repoInfo();
    if (info) {
      window.open(`https://github.com/${info.owner}/${info.repo}/edit/main/routes.json`, '_blank', 'noopener');
      toast('已複製新航線，請貼在 routes.json 最後一個 } 後面、] 前面，再按 Commit');
    } else {
      toast('已複製新航線，請貼到 routes.json');
    }
  });
}

function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 6000);
}

// ---------- 路由 ----------
function route() {
  const h = location.hash || '#/';
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on',
    (a.dataset.nav === 'search' && h.startsWith('#/search')) || (a.dataset.nav === 'home' && !h.startsWith('#/search'))));
  if (h.startsWith('#/route/')) renderRoute(decodeURIComponent(h.slice(8)));
  else if (h.startsWith('#/search')) renderSearch();
  else renderHome();
  window.scrollTo(0, 0);
}

async function boot() {
  try {
    const bust = '?t=' + Date.now();
    const [r, d] = await Promise.all([fetch('routes.json' + bust), fetch('data/prices.json' + bust)]);
    ROUTES = await r.json();
    DATA = d.ok ? await d.json() : { routes: {} };
  } catch (e) {
    app.innerHTML = '<div class="card empty">資料讀取失敗，請稍後再試。</div>'; return;
  }
  window.addEventListener('hashchange', route);
  route();
}
boot();
