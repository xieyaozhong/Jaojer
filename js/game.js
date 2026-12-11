'use strict';
/* 沼澤柏青哥 Jaojer — 原創程序化美術/音效/文字，機制靈感來自地下賭場「沼澤」傳說機台 */
const W = 420, H = 720;
const BALL_R = 6, PIN_R = 3;
const DISC = { x: 192, y: 505, rOut: 158 };
const RAIL_X = 384;
const BALL_PRICE = 4000;
const POOL_START = 700000000;
const GRAV = 700;

function mulberry32(seed){ let a = seed >>> 0; return function(){ a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/* ---------- 釘林生成 ---------- */
function buildPins(widened){
  const pins = [];
  for (let row = 0; row < 10; row++){
    const y = 128 + row * 23;
    const off = (row % 2) * 12;
    for (let x = 42 + off; x <= 346; x += 24){
      // 中央通道上方留空，讓甜蜜點力道的珠能落入
      pins.push({ x, y, r: PIN_R, kind: 'pin' });
    }
  }
  // 作弊機關一：人字形導流釘（apex 朝上），把珠往兩側撥開，避開中央入口
  const apexY = 238, footY = 340;
  const spread = widened ? 118 : 81;
  for (const s of [-1, 1]){
    const steps = 11;
    for (let i = 0; i <= steps; i++){
      const t = i / steps;
      const x = DISC.x + s * (widened ? 30 + t * spread : 10.5 + t * spread);
      const y = apexY + t * (footY - apexY);
      pins.push({ x, y, r: 3.2, kind: 'chevron' });
    }
  }
  if (widened){
    // 撐開後形成的中央導引柱
    for (let y = 252; y <= 330; y += 26){
      pins.push({ x: DISC.x - 27, y, r: PIN_R, kind: 'guide' });
      pins.push({ x: DISC.x + 27, y: y + 13, r: PIN_R, kind: 'guide' });
    }
  }
  return pins;
}
const SLOPES = [
  { x1: 16, y1: 372, x2: 166, y2: 348 },
  { x1: 218, y1: 348, x2: 368, y2: 372 },
];
const WINDMILLS = [ { x: 104, y: 202 }, { x: 280, y: 202 } ];
const HOLES = [
  { ring: 120, count: 6, omega: 0.55, phase: 0.4, dropTo: 100 },
  { ring: 76,  count: 5, omega: -0.75, phase: 1.7, dropTo: 58 },
  { ring: 30,  count: 4, omega: 1.0,  phase: 0.9, dropTo: 16 },
];
function discOmega(r){ return r > 112 ? 0.55 : r > 68 ? -0.75 : 1.0; }

function createEnv(opts){
  opts = opts || {};
  return {
    pins: buildPins(!!opts.widened),
    widened: !!opts.widened,
    tilt: opts.tilt || 0,            // -1..1，玩家傾斜（正值抵銷圓盤傾斜）
    flipperJam: !!opts.flipperJam,
    time: 0,
    rng: opts.rng || Math.random,
    events: [],
  };
}
function newBall(power, rng){
  return { x: RAIL_X, y: 646, vx: 0, vy: -(600 + power * 4.6), r: BALL_R,
    state: 'rail', power, age: 0, discAge: 0, layer: -1, passed: false, spin: rng() * 6.28 };
}

function collideCircle(b, cx, cy, cr, rest, rng, env){
  const dx = b.x - cx, dy = b.y - cy, rr = b.r + cr;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr || d2 === 0) return false;
  const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
  b.x = cx + nx * rr; b.y = cy + ny * rr;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0){
    b.vx -= (1 + rest) * vn * nx; b.vy -= (1 + rest) * vn * ny;
    b.vx *= 0.94; b.vy *= 0.94;
    b.vx += (rng() - 0.5) * 14; // 釘面微小不規則
    if (env && Math.abs(vn) > 90) env.events.push({ type: 'pin', x: b.x, y: b.y, v: Math.abs(vn) });
  }
  return true;
}
function collideSegment(b, s, rest){
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  let t = ((b.x - s.x1) * dx + (b.y - s.y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = s.x1 + t * dx, cy = s.y1 + t * dy;
  return collideCircle(b, cx, cy, 2.5, rest, () => 0.5, null);
}

/* 單步物理。回傳 ball.state 變化；env.events 收集演出事件 */
function stepBall(b, env, dt){
  if (b.state === 'dead' || b.state === 'win') return;
  b.age += dt;
  const rng = env.rng;

  if (b.state === 'rail'){
    b.vy += GRAV * dt; b.y += b.vy * dt;
    if (b.y <= 96 && b.vy < 0){
      const topSpeed = Math.abs(b.vy);
      b.state = 'forest';
      b.vx = -(90 + topSpeed * 0.9);
      b.vy = -topSpeed * 0.18;
      b.x = RAIL_X - 4;
    } else if (b.vy > 0 && b.y > 640){
      b.state = 'dead'; b.foul = true; // 力道不足，珠退回（不扣珠由上層處理）
    }
    return;
  }

  if (b.state === 'forest'){
    // 防卡死：低速停滯在釘/斜面上時給微小擾動（真實機台的震動）
    if (Math.hypot(b.vx, b.vy) < 26){ b.stall = (b.stall || 0) + dt; if (b.stall > 0.35){ b.vx += (rng() - 0.5) * 130; b.vy += 30; b.stall = 0; } }
    else b.stall = 0;
    b.vy += GRAV * dt;
    b.vx += -env.tilt * 46 * dt;           // 傾斜機台也影響釘林
    b.vx *= (1 - 0.06 * dt); b.vy *= (1 - 0.02 * dt);
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x < 24 + b.r){ b.x = 24 + b.r; b.vx = Math.abs(b.vx) * 0.5; }
    if (b.x > 360 - b.r && b.y > 120){ b.x = 360 - b.r; b.vx = -Math.abs(b.vx) * 0.5; }
    if (b.y < 66 + b.r){ b.y = 66 + b.r; b.vy = Math.abs(b.vy) * 0.4; }
    for (const p of env.pins){
      if (Math.abs(p.y - b.y) > 16 || Math.abs(p.x - b.x) > 16) continue;
      collideCircle(b, p.x, p.y, p.r, 0.42, rng, env);
    }
    for (const wm of WINDMILLS){
      collideCircle(b, wm.x, wm.y, 7, 0.5, rng, env);
      for (let k = 0; k < 4; k++){
        const a = env.time * 1.6 + k * Math.PI / 2 + (wm.x > 200 ? 0.8 : 0);
        collideCircle(b, wm.x + Math.cos(a) * 24, wm.y + Math.sin(a) * 24, 4.5, 0.55, rng, env);
      }
    }
    for (const s of SLOPES) collideSegment(b, s, 0.25);
    const dx = b.x - DISC.x, dy = b.y - DISC.y;
    if (b.y > 344 && Math.abs(b.x - DISC.x) < 30 && dx * dx + dy * dy < 162 * 162){
      b.state = 'disc'; b.passed = true; b.discAge = 0; b.layer = 0;
      env.events.push({ type: 'pass', x: b.x, y: b.y });
    } else if (b.y > 400 && (b.x < 36 || b.x > 348)){
      b.state = 'drain';
    } else if (b.y > 690){
      b.state = 'dead';
    }
    return;
  }

  if (b.state === 'drain'){
    b.vy += GRAV * dt; b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.y > 692) b.state = 'dead';
    return;
  }

  if (b.state === 'disc'){
    b.discAge += dt;
    let dx = b.x - DISC.x, dy = b.y - DISC.y;
    let r = Math.hypot(dx, dy) || 0.001;
    const ux = dx / r, uy = dy / r;
    const omega = discOmega(r);
    if (b.slip == null) b.slip = 0.8 + rng() * 0.18; // 與盤面的角速度滑差，讓洞口會逐漸對齊
    // 圓盤表面：分解徑向/切向速度。切向跟著盤面轉；徑向漂移由傾斜決定
    // 作弊傾斜把珠往外推（tilt=0 時 +40px/s），玩家傾斜 tilt≈0.49 抵銷、更高向內滾
    let vr = b.vx * ux + b.vy * uy;
    let vt = -b.vx * uy + b.vy * ux;
    if (b.driftBias == null) b.driftBias = (rng() - 0.5) * 13;
    const vrTarget = Math.max(-34, Math.min(34, (0.49 - env.tilt) * 44 + b.driftBias)) + (rng() - 0.5) * 9;
    vr += (vrTarget - vr) * Math.min(1, 1.25 * dt);
    vt += (omega * r * b.slip - vt) * Math.min(1, 1.1 * dt);
    const prevR = r;
    // 極座標積分，避免切向直線運動的離心假象
    const ang = Math.atan2(dy, dx) + (vt / r) * dt;
    const rNew = Math.max(4, r + vr * dt);
    b.x = DISC.x + Math.cos(ang) * rNew;
    b.y = DISC.y + Math.sin(ang) * rNew;
    const nux0 = Math.cos(ang), nuy0 = Math.sin(ang);
    b.vx = nux0 * vr - nuy0 * vt;
    b.vy = nuy0 * vr + nux0 * vt;
    dx = b.x - DISC.x; dy = b.y - DISC.y; r = Math.hypot(dx, dy) || 0.001;
    const nux = dx / r, nuy = dy / r;
    // 層間環壁：向內只能走洞口
    for (const wall of [112, 68]){
      if (prevR >= wall && r < wall){
        b.x = DISC.x + nux * wall; b.y = DISC.y + nuy * wall;
        const vn = b.vx * nux + b.vy * nuy;
        if (vn < 0){ b.vx -= vn * nux; b.vy -= vn * nuy; }
        r = wall;
      }
    }
    b.layer = r > 112 ? 0 : r > 68 ? 1 : 2;
    // 隱藏撥片：定時掃過內層，把接近的珠彈開
    if (!env.flipperJam){
      const cyc = env.time % 2.8;
      if (cyc < 0.4 && r > 30 && r < 74 && !b.flippedAt || (cyc < 0.4 && r > 30 && r < 74 && env.time - (b.flippedAt || -9) > 2.4)){
        const fa = env.time * 0.9;
        let da = Math.atan2(dy, dx) - fa;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        let da2 = Math.atan2(dy, dx) - (fa + Math.PI);
        da2 = Math.atan2(Math.sin(da2), Math.cos(da2));
        if (Math.abs(da) < 0.55 || Math.abs(da2) < 0.55){
          b.vx += nux * 165 - nuy * 70; b.vy += nuy * 165 + nux * 70;
          b.flippedAt = env.time;
          env.events.push({ type: 'flipper', x: b.x, y: b.y });
        }
      }
    }
    // 洞口捕捉
    if (b.holeCd > 0) b.holeCd -= dt;
    for (let li = 0; li < 3 && !(b.holeCd > 0); li++){
      const hole = HOLES[li];
      if (Math.abs(r - hole.ring) > 15) continue;
      for (let k = 0; k < hole.count; k++){
        const a = hole.phase + env.time * hole.omega + k * 2 * Math.PI / hole.count;
        const hx = DISC.x + Math.cos(a) * hole.ring, hy = DISC.y + Math.sin(a) * hole.ring;
        if (Math.hypot(b.x - hx, b.y - hy) < 9.5){
          if (rng() > [0.56, 0.38, 0.3][li]){ b.holeCd = 3.4; env.events.push({ type: 'bridge', layer: li + 1, x: b.x, y: b.y }); return; }
          const ang = Math.atan2(dy, dx);
          b.x = DISC.x + Math.cos(ang) * hole.dropTo;
          b.y = DISC.y + Math.sin(ang) * hole.dropTo;
          const o2 = discOmega(hole.dropTo);
          b.vx = -Math.sin(ang) * o2 * hole.dropTo * 0.7;
          b.vy = Math.cos(ang) * o2 * hole.dropTo * 0.7;
          b.layer = li + 1; b.holeCd = 1.4;
          env.events.push({ type: 'hole', layer: li + 1, x: b.x, y: b.y });
          return;
        }
      }
    }
    // 中央紅色中獎洞
    if (r < 15){
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < 31){ b.state = 'win'; env.events.push({ type: 'win', x: b.x, y: b.y }); return; }
      b.x = DISC.x + nux * 15; b.y = DISC.y + nuy * 15;
      const vn = b.vx * nux + b.vy * nuy;
      if (vn < 0){ b.vx -= 1.6 * vn * nux; b.vy -= 1.6 * vn * nuy; }
    }
    if (r > 166 || b.discAge > 12){
      b.state = 'drain'; b.vx = nux * 60; b.vy = Math.abs(nuy) * 40;
      env.events.push({ type: 'discOut', x: b.x, y: b.y });
    }
  }
}

/* 平衡模擬（Node harness 與遊戲共用物理） */
function simulate(opts, n){
  const rng = mulberry32(opts.seed || 12345);
  const env = createEnv({ widened: opts.widened, tilt: opts.tilt || 0, flipperJam: opts.flipperJam, rng });
  let passed = 0, wins = 0, fouls = 0, holes = [0, 0, 0];
  const dt = 1 / 120;
  for (let i = 0; i < n; i++){
    const power = (opts.power || 66) + (rng() - 0.5) * (opts.powerSpread == null ? 6 : opts.powerSpread);
    const b = newBall(power, rng);
    env.events.length = 0;
    for (let s = 0; s < 120 * 45 && b.state !== 'dead' && b.state !== 'win'; s++){
      env.time += dt;
      stepBall(b, env, dt);
    }
    if (b.foul) fouls++;
    if (b.passed) passed++;
    if (b.state === 'win') wins++;
    for (const e of env.events) if (e.type === 'hole') holes[e.layer - 1]++;
  }
  return { n, passed, wins, fouls, holes, passRate: passed / n, winRate: wins / n };
}

if (typeof module !== 'undefined' && module.exports){
  module.exports = { W, H, DISC, BALL_PRICE, POOL_START, buildPins, createEnv, newBall, stepBall, simulate, HOLES, SLOPES, WINDMILLS, mulberry32 };
}

/* ================= 瀏覽器遊戲層 ================= */
if (typeof document !== 'undefined'){
const $ = id => document.getElementById(id);
const canvas = $('game'), ctx = canvas.getContext('2d');
const fmt = n => '¥' + Math.round(n).toLocaleString('en-US');

const SAVE_KEY = 'jaojer-save-v1';
let S = null;
function freshState(){
  return { cash: 800000, balls: 50, debt: 0, pool: POOL_START, fired: 0, passed: 0, lost: 0,
    stage: 0, widened: false, flipperSeen: false, flipperJam: false, tiltUnlocked: false,
    suspicion: 0, wins: 0, muted: false, seenIntro: false, stratOffUntil: 0 };
}
function save(){ try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch(e){} }
function load(){
  try { const raw = localStorage.getItem(SAVE_KEY); if (raw){ S = Object.assign(freshState(), JSON.parse(raw)); return; } } catch(e){}
  S = freshState();
}
load();

let env = createEnv({ widened: S.widened, tilt: 0, flipperJam: S.flipperJam });
let balls = [], sparks = [], flood = [];
let power = 62, tiltVal = 0, autoFire = false, firing = false, fireCd = 0;
let timeScale = 1, shake = 0, winAnim = 0, lastTs = 0, interestAcc = 0, suspAcc = 0;
let gauge = null; // 撐釘小遊戲

/* ---------- 音效（程序化 WebAudio） ---------- */
let AC = null, master = null, lastTick = 0;
function audio(){
  if (AC) { if (AC.state === 'suspended') AC.resume(); return AC; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    master = AC.createGain(); master.gain.value = S.muted ? 0 : 0.5;
    const comp = AC.createDynamicsCompressor();
    master.connect(comp); comp.connect(AC.destination);
  } catch(e){}
  return AC;
}
function tone(freq, dur, type, vol, slideTo){
  if (!audio() || S.muted) return;
  const t = AC.currentTime, o = AC.createOscillator(), g = AC.createGain();
  o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol || 0.15, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function noiseBurst(dur, vol, freq){
  if (!audio() || S.muted) return;
  const t = AC.currentTime, len = AC.sampleRate * dur;
  const buf = AC.createBuffer(1, len, AC.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = AC.createBufferSource(); src.buffer = buf;
  const f = AC.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 2400;
  const g = AC.createGain(); g.gain.value = vol;
  src.connect(f); f.connect(g); g.connect(master); src.start(t);
}
const sfx = {
  pin(v){ const now = performance.now(); if (now - lastTick < 45) return; lastTick = now;
    tone(2100 + Math.random() * 1600, 0.05, 'triangle', Math.min(0.1, v / 2600)); },
  launch(){ noiseBurst(0.12, 0.12, 900); tone(320, 0.1, 'square', 0.05, 640); },
  pass(){ tone(880, 0.16, 'sine', 0.16); setTimeout(() => tone(1320, 0.2, 'sine', 0.16), 90); },
  hole(l){ tone(660 + l * 220, 0.25, 'sine', 0.2); noiseBurst(0.08, 0.1, 3200); },
  flipper(){ tone(180, 0.12, 'sawtooth', 0.12, 90); },
  heart(){ tone(58, 0.14, 'sine', 0.5); setTimeout(() => tone(52, 0.12, 'sine', 0.35), 160); },
  alarm(){ tone(740, 0.18, 'square', 0.1); setTimeout(() => tone(740, 0.18, 'square', 0.1), 220); },
  coin(){ tone(1560, 0.08, 'triangle', 0.12); setTimeout(() => tone(2090, 0.14, 'triangle', 0.12), 60); },
  win(){ noiseBurst(2.6, 0.3, 3600); [523,659,784,1046,1318].forEach((f,i) => setTimeout(() => tone(f, 0.5, 'triangle', 0.2), i * 140)); },
};
function vibrate(ms){ try { if (navigator.vibrate) navigator.vibrate(ms); } catch(e){} }

/* ---------- UI ---------- */
let toastTimer = 0;
function toast(msg){
  const el = $('toast'); el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
}
function refreshHUD(){
  $('poolAmt').textContent = fmt(S.pool);
  $('stCash').textContent = fmt(S.cash);
  $('stBalls').textContent = S.balls.toLocaleString();
  $('stDebt').textContent = fmt(S.debt);
  $('stSusp').textContent = Math.round(S.suspicion) + '%';
  $('suspFill').style.width = Math.min(100, S.suspicion) + '%';
  $('muteBtn').textContent = S.muted ? '🔇' : '🔊';
  $('tiltRow').classList.toggle('hidden', !S.tiltUnlocked);
}
function modal(title, body, btns){
  $('modalTitle').textContent = title;
  $('modalBody').textContent = body;
  const box = $('modalBtns'); box.innerHTML = '';
  (btns && btns.length ? btns : [{ label: '知道了' }]).forEach(b => {
    const btn = document.createElement('button');
    btn.textContent = b.label;
    btn.onclick = () => { $('modal').classList.add('hidden'); if (b.fn) b.fn(); };
    box.appendChild(btn);
  });
  $('modal').classList.remove('hidden');
}

let curTab = null;
function setTab(tab){
  curTab = curTab === tab ? null : tab;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === curTab));
  renderPanel();
}
function renderPanel(){
  const p = $('panel');
  if (!curTab){ p.innerHTML = ''; return; }
  if (curTab === 'shop'){
    p.innerHTML = `<h3>買珠（每顆 ${fmt(BALL_PRICE)}，普通機台的一千倍）</h3>
      <div class="row">
        <button data-buy="10">10 珠<small>${fmt(40000)}</small></button>
        <button data-buy="50">50 珠<small>${fmt(200000)}</small></button>
        <button data-buy="100">100 珠<small>${fmt(400000)}</small></button>
      </div>
      <h3>地下錢莊（利息每分鐘 0.8%，複利）</h3>
      <p>目前借款 ${fmt(S.debt)}。中獎後先扣借款，剩下的才是你的。</p>
      <div class="row">
        <button data-borrow="400000">借 ${fmt(400000)}<small>立刻入帳</small></button>
        <button data-borrow="1000000">借 ${fmt(1000000)}<small>利息很兇</small></button>
        <button data-repay="1">還款<small>盡量還清</small></button>
      </div>`;
    p.querySelectorAll('[data-buy]').forEach(b => b.onclick = () => buyBalls(+b.dataset.buy));
    p.querySelectorAll('[data-borrow]').forEach(b => b.onclick = () => borrow(+b.dataset.borrow));
    p.querySelector('[data-repay]').onclick = repay;
  } else if (curTab === 'strat'){
    const off = Date.now() < S.stratOffUntil;
    let html = '<h3>攻略進程</h3>';
    if (off) html += '<p>⚠️ 經理盯著你，攻略手段暫時停用中……</p>';
    html += `<p>${S.stage >= 1 ? '✅' : '🔒'} 機關一：釘距收緊 ${S.widened ? '— 已撐開釘距' : S.stage >= 1 ? '— 可嘗試撐釘' : '（多打幾珠觀察）'}</p>`;
    if (S.stage >= 1 && !S.widened)
      html += `<div class="row"><button id="pryBtn" ${off ? 'disabled' : ''}>撐開釘距<small>時機小遊戲，成功 3 次</small></button></div><div id="gaugeBox"></div>`;
    html += `<p>${S.flipperSeen ? '✅' : '🔒'} 機關二：隱藏撥片 ${S.flipperJam ? '— 已卡住撥片' : S.flipperSeen ? '— 撥片位置已摸清' : '（讓珠進到圓盤看看）'}</p>`;
    if (S.flipperSeen && !S.flipperJam)
      html += `<div class="row"><button id="jamBtn" ${off ? 'disabled' : ''}>卡住撥片<small>警戒 +20%</small></button></div>`;
    if (S.flipperJam)
      html += `<div class="row"><button id="unjamBtn" class="active">撥片已卡住<small>點此解除，降警戒</small></button></div>`;
    html += `<p>${S.tiltUnlocked ? '✅' : '🔒'} 機關三：圓盤傾斜 ${S.tiltUnlocked ? '— 用下方「機台傾斜」滑桿雙重傾斜抵銷' : '（多進幾次圓盤觀察）'}</p>`;
    html += '<p class="locked">提示：力道約 63–70 是甜蜜點；傾斜拉太高會被經理注意。</p>';
    p.innerHTML = html;
    const pry = $('pryBtn'); if (pry) pry.onclick = startGauge;
    const jam = $('jamBtn'); if (jam) jam.onclick = () => {
      S.flipperJam = true; env.flipperJam = true; addSuspicion(20);
      toast('撥片被卡住了'); save(); refreshHUD(); renderPanel();
    };
    const unjam = $('unjamBtn'); if (unjam) unjam.onclick = () => {
      S.flipperJam = false; env.flipperJam = false; toast('解除卡片'); save(); renderPanel();
    };
  } else if (curTab === 'help'){
    p.innerHTML = `<h3>「沼澤」的規矩</h3>
      <p>這台是地下賭場的鎮店之寶。歷來玩家輸掉的鋼珠全部累積在腳下珠倉，一格就是一億日圓，獎金 100% 回饋。</p>
      <p>每顆鋼珠 ${fmt(BALL_PRICE)}。鋼珠要穿過釘子森林、落入三層圓盤、逐層通過洞口，最後進入最內層的<b>紅色中獎洞</b>，才能奪走全部獎池。</p>
      <p>但傳說中這台有機關：釘距被收緊、藏著撥片、圓盤還被傾斜過。正常打，幾乎不可能中獎——除非你看穿機關，一一破解。</p>
      <p>操作：調力道（約 63–70 最好），按住「發射」連發。錢不夠可以買珠或向地下錢莊借，但利息會一直滾。</p>`;
  } else if (curTab === 'reset'){
    p.innerHTML = `<h3>重新開始</h3><p>清掉存檔，回到剛走進地下賭場的那一晚（獎池回到 ${fmt(POOL_START)}）。</p>
      <div class="row"><button id="resetBtn">確定重開<small>無法復原</small></button></div>`;
    $('resetBtn').onclick = () => {
      S = freshState(); S.seenIntro = true;
      env = createEnv({}); balls = []; tiltVal = 0; $('tilt').value = 0; $('tiltVal').textContent = '0';
      save(); refreshHUD(); renderPanel(); toast('新的夜晚開始了');
    };
  }
}
function buyBalls(n){
  const cost = n * BALL_PRICE;
  if (S.cash < cost){ toast('現金不足，先借錢或少買一點'); sfx.alarm(); return; }
  S.cash -= cost; S.balls += n; sfx.coin(); toast(`買了 ${n} 珠`);
  save(); refreshHUD(); if (curTab === 'shop') renderPanel();
}
function borrow(amt){
  if (S.debt + amt > 6000000){ toast('錢莊說：你借太多了'); return; }
  S.debt += amt; S.cash += amt; sfx.coin(); toast(`借了 ${fmt(amt)}，利息開始滾了`);
  save(); refreshHUD(); if (curTab === 'shop') renderPanel();
}
function repay(){
  const amt = Math.min(S.cash, S.debt);
  if (amt <= 0){ toast(S.debt > 0 ? '沒現金可還' : '沒有借款'); return; }
  S.cash -= amt; S.debt -= amt; sfx.coin(); toast(`還了 ${fmt(amt)}`);
  save(); refreshHUD(); if (curTab === 'shop') renderPanel();
}
function addSuspicion(n){
  S.suspicion = Math.max(0, Math.min(100, S.suspicion + n));
  if (S.suspicion >= 100) managerInspection();
  else if (S.suspicion >= 55 && !S.warned55){ S.warned55 = true; managerWarning(); }
  refreshHUD();
}
function managerWarning(){
  sfx.alarm();
  modal('經理走過來了', '「客人，您的手……是不是碰了不該碰的地方？」\n\n他笑著，眼睛卻盯著機台。',
    [{ label: '塞 ¥200,000 封口費', fn(){ if (S.cash >= 200000){ S.cash -= 200000; S.suspicion = 25; S.warned55 = false; toast('經理笑著走開了'); } else { toast('錢不夠！'); managerInspection(); } save(); refreshHUD(); } },
     { label: '裝沒事，收手一陣子', fn(){ S.stratOffUntil = Date.now() + 60000; S.suspicion = 35; S.warned55 = false; toast('攻略停用 60 秒'); save(); refreshHUD(); renderPanel(); } }]);
}
function managerInspection(){
  sfx.alarm(); vibrate(200);
  S.widened = false; S.flipperJam = false; S.suspicion = 30; S.warned55 = false;
  env = createEnv({ widened: false, tilt: env.tilt, flipperJam: false });
  modal('全面檢查', '經理叫來技師，把機台從頭到腳檢查了一遍。\n\n撐開的釘距被調回原樣，卡住的撥片也被取下。\n「客人，請繼續。我們很歡迎挑戰者。」',
    [{ label: '……再來', fn(){ save(); refreshHUD(); renderPanel(); } }]);
  save(); refreshHUD();
}

/* 撐釘時機小遊戲 */
function startGauge(){
  const box = $('gaugeBox'); if (!box) return;
  gauge = { pos: 0, dir: 1, hits: 0, speed: 1.15 };
  box.innerHTML = `<p>指針進入綠色區時點「撐！」連續成功 3 次（<span id="gaugeHits">0</span>/3）</p>
    <div class="gauge"><div class="zone" style="left:42%;width:16%"></div><div class="needle" id="needle"></div></div>
    <div class="row"><button id="gaugeBtn">撐！</button></div>`;
  $('gaugeBtn').onclick = () => {
    if (!gauge) return;
    if (gauge.pos >= 0.42 && gauge.pos <= 0.58){
      gauge.hits++; gauge.speed += 0.35; sfx.coin(); vibrate(40);
      const h = $('gaugeHits'); if (h) h.textContent = gauge.hits;
      if (gauge.hits >= 3){
        gauge = null; S.widened = true;
        env.pins = buildPins(true); env.widened = true;
        addSuspicion(15); toast('釘距撐開了！通過率大增');
        modal('釘距撐開', '你趁沒人注意，把中央的釘子一根根撐開。\n\n通道出現了。珠子通過釘林的機會，從百分之一變成了十分之一。');
        save(); refreshHUD(); renderPanel();
      }
    } else {
      gauge = null; addSuspicion(10); sfx.alarm();
      toast('失手了，被瞄了一眼'); renderPanel();
    }
  };
}

/* ---------- 劇情里程碑 ---------- */
function checkMilestones(){
  if (S.stage === 0 && S.fired >= 40){
    S.stage = 1;
    modal('不對勁', '打了四十珠，你盯著釘林看了很久。\n\n中央的釘子……間距比其他地方窄。珠子只要靠近中央，就被一排斜釘往兩邊撥開。\n\n這不是運氣問題。這台機器，被動過手腳。\n\n（攻略分頁解鎖「撐開釘距」）');
    save(); renderPanel();
  }
  if (!S.flipperSeen && S.passed >= 1){
    S.flipperSeen = true;
    modal('藏起來的手', '珠子好不容易進了圓盤，接近內層時——\n\n啪！有什麼東西從盤面下彈出來，把珠子打飛了。\n\n隱藏撥片。賭場在盤面下藏了機關。\n\n（攻略分頁可「卡住撥片」，但會提高警戒）');
    save(); renderPanel();
  }
  if (!S.tiltUnlocked && S.passed >= 3){
    S.tiltUnlocked = true;
    modal('盤面是斜的', '第三次進盤，你看清楚了：珠子在盤面上永遠往外側滾，像被無形的手推開中獎洞。\n\n三層圓盤被整體傾斜過。\n\n既然盤是斜的——那就把整台機器反過來傾斜，雙重傾斜，抵銷它。\n\n（解鎖「機台傾斜」滑桿，拉到約 65–80 向內滾；太高會被注意）');
    save(); refreshHUD(); renderPanel();
  }
}

/* ---------- 發射 ---------- */
function fire(){
  if (balls.length >= 40){ toast('場上珠子太多了'); return; }
  if (S.balls <= 0){ toast('沒珠了，先買珠'); sfx.alarm(); autoFire = false; syncAuto(); return; }
  S.balls--; S.fired++;
  const p = power + (Math.random() - 0.5) * 2.4;
  balls.push(newBall(p, Math.random));
  sfx.launch(); checkMilestones(); refreshHUD();
}
function syncAuto(){
  $('autoBtn').classList.toggle('on', autoFire);
  $('autoState').textContent = autoFire ? '開' : '關';
}
$('fireBtn').addEventListener('pointerdown', e => { e.preventDefault(); audio(); firing = true; fireCd = 0; });
window.addEventListener('pointerup', () => firing = false);
$('fireBtn').addEventListener('pointerleave', () => firing = false);
$('autoBtn').onclick = () => { audio(); autoFire = !autoFire; syncAuto(); };
$('buyQuick').onclick = () => buyBalls(50);
$('power').addEventListener('input', e => { power = +e.target.value; $('powerVal').textContent = power; });
$('tilt').addEventListener('input', e => {
  tiltVal = +e.target.value; $('tiltVal').textContent = tiltVal;
  env.tilt = Date.now() < S.stratOffUntil ? 0 : tiltVal / 100;
});
$('muteBtn').onclick = () => {
  S.muted = !S.muted; if (master) master.gain.value = S.muted ? 0 : 0.5;
  save(); refreshHUD();
};
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));
window.addEventListener('keydown', e => {
  if (e.code === 'Space'){ e.preventDefault(); if (!e.repeat){ audio(); firing = true; fireCd = 0; } }
  if (e.code === 'ArrowLeft'){ power = Math.max(0, power - 1); $('power').value = power; $('powerVal').textContent = power; }
  if (e.code === 'ArrowRight'){ power = Math.min(100, power + 1); $('power').value = power; $('powerVal').textContent = power; }
});
window.addEventListener('keyup', e => { if (e.code === 'Space') firing = false; });

/* ---------- 結算 ---------- */
function onWin(){
  S.wins++; winAnim = 1; shake = 14; sfx.win(); vibrate([120, 60, 200]);
  for (let i = 0; i < 130; i++)
    flood.push({ x: 40 + Math.random() * 304, y: 660 + Math.random() * 40,
      vx: (Math.random() - 0.5) * 260, vy: -(260 + Math.random() * 420), r: 5 + Math.random() * 3 });
  const prize = S.pool, debtPaid = Math.min(S.debt, prize), net = prize - debtPaid;
  S.cash += net; S.debt -= debtPaid; S.pool = POOL_START; S.suspicion = 0; S.warned55 = false;
  setTimeout(() => {
    modal('沼澤，被攻克了', `紅色中獎洞亮起的瞬間，整個地下賭場安靜了。\n\n珠倉全開，鋼珠像洪水一樣湧出來——那是歷來所有輸家留下的珠。\n\n獎池 ${fmt(prize)}${debtPaid ? `\n扣除借款 ${fmt(debtPaid)}` : ''}\n你帶走 ${fmt(net)}。\n\n經理站在原地，第一次笑不出來。\n（獎池已重新累積，可以繼續挑戰）`);
    save(); refreshHUD();
  }, 1600);
  save(); refreshHUD();
}
function checkBankrupt(){
  if (S.balls === 0 && balls.length === 0 && S.cash < BALL_PRICE && S.debt >= 6000000){
    modal('沉入沼澤', '珠打完了，錢借到上限，利息還在滾。\n\n你留下的鋼珠，成了獎池的一部分，等下一個挑戰者。\n\n（可以重開一局）',
      [{ label: '重新開始', fn(){ S = freshState(); S.seenIntro = true; env = createEnv({}); save(); refreshHUD(); } }]);
  }
}

/* ---------- 繪圖 ---------- */
function circle(x, y, r, fill){ ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fillStyle = fill; ctx.fill(); }
function ring(x, y, r, color, lw){ ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.stroke(); }

function draw(t){
  ctx.save();
  if (shake > 0){ ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); shake *= 0.88; if (shake < 0.3) shake = 0; }
  // 機台外框
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#0d2b1a'); bg.addColorStop(0.5, '#081a10'); bg.addColorStop(1, '#04100a');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  // 聚光燈
  const spot = ctx.createRadialGradient(192, 300, 40, 192, 380, 430);
  spot.addColorStop(0, 'rgba(255,240,190,0.20)'); spot.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = spot; ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 3; ctx.strokeRect(6, 6, W - 12, H - 12);
  ctx.strokeStyle = 'rgba(212,175,55,0.35)'; ctx.lineWidth = 1; ctx.strokeRect(12, 12, W - 24, H - 24);

  // 霓虹招牌「沼」
  const flick = (Math.sin(t * 23) > 0.96) ? 0.35 : 1;
  ctx.save();
  ctx.globalAlpha = flick;
  ctx.font = '900 44px "Noto Serif TC","PingFang TC",serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.shadowColor = '#2ecc71'; ctx.shadowBlur = 22;
  ctx.fillStyle = '#b8ffd2'; ctx.fillText('沼', 52, 44);
  ctx.shadowBlur = 0;
  ctx.font = '700 13px "Noto Sans TC",sans-serif'; ctx.fillStyle = '#d4af37';
  ctx.fillText('獎 金 1 0 0 % 回 饋', 192, 30);
  ctx.font = '11px "Noto Sans TC",sans-serif'; ctx.fillStyle = '#9db8a4';
  ctx.fillText('一 珠 ¥4,000 ・ 中 獎 洞 奪 全 部 獎 池', 192, 50);
  ctx.restore();
  // 跑馬燈
  for (let i = 0; i < 18; i++){
    const on = (Math.floor(t * 4) + i) % 2 === 0;
    circle(24 + i * 21.5, 66, 3.2, on ? '#f3d97b' : '#5a4a1a');
  }

  // 兩側裝飾柱與直式霓虹字
  ctx.save();
  ctx.font = '700 15px "Noto Serif TC","PingFang TC",serif';
  ctx.fillStyle = 'rgba(184,255,210,0.75)'; ctx.textAlign = 'center';
  '地下賭場'.split('').forEach((ch, i) => ctx.fillText(ch, 30, 120 + i * 24));
  ctx.fillStyle = 'rgba(243,217,123,0.8)';
  '鎮店之寶'.split('').forEach((ch, i) => ctx.fillText(ch, 354, 120 + i * 24));
  ctx.restore();
  // 發射軌道
  ctx.fillStyle = '#0a2013'; ctx.fillRect(366, 78, 36, 590);
  ctx.strokeStyle = '#2a5a3c'; ctx.lineWidth = 2; ctx.strokeRect(366, 78, 36, 590);
  ctx.save();
  ctx.translate(392, 420); ctx.rotate(Math.PI / 2);
  ctx.font = '11px "Noto Sans TC",sans-serif'; ctx.fillStyle = '#5f8268'; ctx.textAlign = 'center';
  ctx.fillText('發 射 軌 道', 0, 0);
  ctx.restore();
  // 力道指示
  ctx.fillStyle = '#12291a'; ctx.fillRect(372, 600, 24, 62);
  const ph = power / 100 * 58;
  ctx.fillStyle = power >= 60 && power <= 73 ? '#2ecc71' : '#d4af37';
  ctx.fillRect(374, 660 - ph, 20, ph);
  ctx.strokeStyle = '#2a5a3c'; ctx.strokeRect(372, 600, 24, 62);

  // 釘林底板
  ctx.fillStyle = 'rgba(16,52,32,0.55)'; ctx.fillRect(18, 78, 342, 300);
  // 風車
  for (const wm of WINDMILLS){
    ctx.save(); ctx.translate(wm.x, wm.y); ctx.rotate(t * 1.6 + (wm.x > 200 ? 0.8 : 0));
    ctx.fillStyle = '#c9a24a';
    for (let k = 0; k < 4; k++){ ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.ellipse(14, 0, 13, 5, 0.5, 0, 6.2832); ctx.fill(); }
    ctx.restore();
    circle(wm.x, wm.y, 6, '#8a6d2a'); circle(wm.x - 2, wm.y - 2, 2, '#f3d97b');
  }
  // 釘子
  for (const p of env.pins){
    circle(p.x, p.y + 1.2, p.r, 'rgba(0,0,0,0.45)');
    circle(p.x, p.y, p.r, p.kind === 'chevron' ? '#d8b48a' : '#cfd8dc');
    circle(p.x - 1, p.y - 1, 1.1, '#ffffff');
  }
  // 斜面導板
  ctx.strokeStyle = '#d4af37'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  for (const s of SLOPES){ ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke(); }
  // 中央入口
  ctx.fillStyle = 'rgba(243,217,123,0.9)';
  ctx.beginPath(); ctx.moveTo(178, 338); ctx.lineTo(206, 338); ctx.lineTo(192, 352); ctx.closePath(); ctx.fill();

  drawDisc(t);

  // 珠倉（底部刻度，每格一億）
  ctx.fillStyle = '#07150d'; ctx.fillRect(18, 672, 342, 36);
  ctx.strokeStyle = '#2a5a3c'; ctx.lineWidth = 1.5; ctx.strokeRect(18, 672, 342, 36);
  const cells = Math.min(10, S.pool / 100000000);
  for (let i = 0; i < 10; i++){
    const x = 24 + i * 33.4;
    ctx.fillStyle = i < Math.floor(cells) ? '#c9a24a' : 'rgba(201,162,74,0.15)';
    ctx.fillRect(x, 678, 28, 16);
    if (i < Math.floor(cells)) for (let j = 0; j < 7; j++) circle(x + 4 + (j % 4) * 7, 682 + Math.floor(j / 4) * 7, 2.6, '#e8eef2');
    ctx.fillStyle = '#9db8a4'; ctx.font = '8px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText((i + 1) + '億', x + 14, 704);
  }

  // 火花
  for (const sp of sparks){ ctx.globalAlpha = Math.max(0, sp.life * 3); circle(sp.x, sp.y, 1.6, '#ffe9a3'); }
  ctx.globalAlpha = 1;
  // 鋼珠
  for (const b of balls) drawBall(b.x, b.y, b.r);
  for (const f of flood) drawBall(f.x, f.y, f.r);
  ctx.restore();

  // 接近中獎洞的畫面收束
  if (timeScale < 0.9){
    const v = ctx.createRadialGradient(192, 505, 90, 192, 505, 420);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(20,0,4,0.55)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);
  }
}
function drawBall(x, y, r){
  const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.45, r * 0.15, x, y, r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.45, '#cfd8dc'); g.addColorStop(1, '#546e7a');
  circle(x, y + 1.5, r, 'rgba(0,0,0,0.4)');
  circle(x, y, r, g);
}
function drawDisc(t){
  const { x, y } = DISC;
  // 三層盤面
  circle(x, y + 6, DISC.rOut + 4, 'rgba(0,0,0,0.5)');
  const layers = [ [158, '#14532d', '#1d6a3c'], [112, '#8a6d2a', '#b08d3e'], [68, '#5b1a24', '#7d2434'] ];
  for (const [r, c1, c2] of layers){
    const g = ctx.createRadialGradient(x - r * 0.3, y - r * 0.35, r * 0.2, x, y, r);
    g.addColorStop(0, c2); g.addColorStop(1, c1);
    circle(x, y, r, g);
    ring(x, y, r, 'rgba(243,217,123,0.5)', 1.6);
  }
  // 盤面放射紋（顯示旋轉）
  ctx.save(); ctx.globalAlpha = 0.16; ctx.strokeStyle = '#fff'; ctx.lineWidth = 5;
  for (let li = 0; li < 3; li++){
    const rIn = [116, 72, 20][li], rOut = [154, 108, 64][li];
    const om = [0.55, -0.75, 1.0][li];
    for (let k = 0; k < 8; k++){
      const a = t * om + k * Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * rIn, y + Math.sin(a) * rIn);
      ctx.lineTo(x + Math.cos(a) * rOut, y + Math.sin(a) * rOut);
      ctx.stroke();
    }
  }
  ctx.restore();
  // 洞口
  for (let li = 0; li < 3; li++){
    const hole = HOLES[li];
    for (let k = 0; k < hole.count; k++){
      const a = hole.phase + env.time * hole.omega + k * 2 * Math.PI / hole.count;
      const hx = x + Math.cos(a) * hole.ring, hy = y + Math.sin(a) * hole.ring;
      circle(hx, hy, 10, '#0a0f0c');
      ring(hx, hy, 10, '#f3d97b', 2);
      circle(hx, hy, 4.5, '#1c2b21');
    }
  }
  // 隱藏撥片（掃動時現形；摸清後半透明可見）
  const cyc = env.time % 2.8;
  const sweeping = cyc < 0.4 && !S.flipperJam;
  if (sweeping || S.flipperSeen){
    ctx.save();
    ctx.globalAlpha = sweeping ? 0.95 : 0.3;
    for (const off of [0, Math.PI]){
      const a = env.time * 0.9 + off + (sweeping ? cyc * 2.2 : 0);
      const fx = x + Math.cos(a) * 52, fy = y + Math.sin(a) * 52;
      ctx.save(); ctx.translate(fx, fy); ctx.rotate(a + Math.PI / 2);
      ctx.fillStyle = '#e63946';
      ctx.beginPath(); ctx.roundRect(-16, -4, 32, 8, 4); ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
  // 中央紅色中獎洞
  const pulse = 1 + Math.sin(t * 5) * 0.08;
  ctx.save();
  ctx.shadowColor = '#e63946'; ctx.shadowBlur = 18;
  circle(x, y, 15 * pulse, '#7d1420');
  ctx.restore();
  circle(x, y, 11.5 * pulse, '#c1272d');
  ring(x, y, 15 * pulse, '#f3d97b', 2.4);
  ctx.fillStyle = '#ffe9a3'; ctx.font = '900 10px "Noto Sans TC",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('獎', x, y + 0.5);
}

/* ---------- 主迴圈 ---------- */
let heartCd = 0;
function frame(ts){
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let dt = Math.min(0.05, (ts - lastTs) / 1000); lastTs = ts;
  const t = ts / 1000;

  // 慢動作：有珠在內層接近中獎洞
  const danger = balls.some(b => b.state === 'disc' && Math.hypot(b.x - DISC.x, b.y - DISC.y) < 46);
  timeScale += ((danger ? 0.42 : 1) - timeScale) * Math.min(1, dt * 6);
  $('slowmoTag').classList.toggle('show', danger);
  if (danger){ heartCd -= dt; if (heartCd <= 0){ sfx.heart(); heartCd = 0.85; } }

  const sdt = dt * timeScale;
  env.time += sdt;
  env.tilt = (S.tiltUnlocked && Date.now() >= S.stratOffUntil) ? tiltVal / 100 : 0;

  // 連發
  fireCd -= dt;
  if ((firing || autoFire) && fireCd <= 0){ fire(); fireCd = 0.42; }

  // 物理子步進
  const steps = 3, h = sdt / steps;
  for (let s = 0; s < steps; s++){
    env.events.length = 0;
    for (const b of balls) stepBall(b, env, h);
    for (const e of env.events){
      if (e.type === 'pin'){ sfx.pin(e.v); if (sparks.length < 90) sparks.push({ x: e.x, y: e.y, vx: (Math.random() - 0.5) * 90, vy: -Math.random() * 70, life: 0.3 }); }
      else if (e.type === 'pass'){ S.passed++; sfx.pass(); toast('進圓盤了！'); vibrate(50); checkMilestones(); save(); }
      else if (e.type === 'hole'){ sfx.hole(e.layer); toast(e.layer === 1 ? '通過第一層！' : e.layer === 2 ? '通過第二層！' : '進入最內層！'); vibrate(70); }
      else if (e.type === 'bridge'){ toast('珠子從洞口邊滑過去了……'); }
      else if (e.type === 'flipper'){ sfx.flipper(); toast('撥片把珠子彈開了！'); shake = Math.max(shake, 4); }
      else if (e.type === 'win'){ onWin(); }
    }
  }
  // 結算離場的珠
  const before = balls.length;
  balls = balls.filter(b => {
    if (b.state === 'dead'){
      if (b.foul){ S.balls++; toast('力道不足，珠子退回'); }
      else { S.lost++; S.pool += BALL_PRICE; }
      return false;
    }
    if (b.state === 'win') return false;
    return true;
  });
  if (balls.length !== before){ refreshHUD(); save(); checkBankrupt(); }

  // 火花與洪流
  for (const sp of sparks){ sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.vy += 300 * dt; sp.life -= dt; }
  sparks = sparks.filter(sp => sp.life > 0);
  for (const f of flood){ f.x += f.vx * dt; f.y += f.vy * dt; f.vy += 900 * dt;
    if (f.y > 700){ f.y = 700; f.vy *= -0.45; f.vx *= 0.8; } }
  if (winAnim > 0){ winAnim -= dt * 0.25; if (winAnim <= 0) flood = []; }

  // 利息與警戒
  interestAcc += dt;
  if (interestAcc >= 1){
    if (S.debt > 0){ S.debt *= Math.pow(1.008, interestAcc / 60); refreshHUD(); }
    interestAcc = 0;
  }
  suspAcc += dt;
  if (suspAcc >= 1){
    suspAcc = 0;
    let d = -0.25; // 自然消退
    if (S.widened) d += 0.12;
    if (S.flipperJam) d += 0.3;
    if (Math.abs(tiltVal) > 82 && S.tiltUnlocked) d += 0.9;
    else if (Math.abs(tiltVal) > 60 && S.tiltUnlocked) d += 0.25;
    if (d !== 0) addSuspicion(d);
    if (S.suspicion < 40) S.warned55 = false;
  }
  // 撐釘指針
  if (gauge){
    gauge.pos += gauge.dir * gauge.speed * dt;
    if (gauge.pos > 1){ gauge.pos = 1; gauge.dir = -1; }
    if (gauge.pos < 0){ gauge.pos = 0; gauge.dir = 1; }
    const nd = $('needle'); if (nd) nd.style.left = (gauge.pos * 100) + '%';
  }

  draw(t);
}
refreshHUD();
if (!S.seenIntro){
  S.seenIntro = true; save();
  modal('地下賭場・沼澤', '你走進地下賭場，中央立著一台巨大的柏青哥，招牌只有一個字：「沼」。\n\n每顆鋼珠 ¥4,000，是普通機台的一千倍。歷來輸家留下的珠全部累積在珠倉，獎池已經 ¥7 億。\n\n只要珠子穿過釘林、通過三層圓盤、進入中央的紅色中獎洞——全部都是你的。\n\n你有 ¥800,000 和 50 顆珠。先買珠，或直接按住「發射」。\n力道約 63–70 最好。',
    [{ label: '坐下，開始', fn(){ audio(); } }]);
}
requestAnimationFrame(frame);
}
