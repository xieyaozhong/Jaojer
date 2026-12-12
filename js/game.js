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
    // 防卡死：以位移監測靜止平衡（釘子凹口/風車/導軌交界）。
    // 只看瞬時速度不可靠——重力與碰撞修正會讓卡住的珠速度抖動超過閾值。
    if (!b.anchor) b.anchor = { x: b.x, y: b.y, t: env.time };
    if (env.time - b.anchor.t > 1.2){
      const moved = Math.hypot(b.x - b.anchor.x, b.y - b.anchor.y);
      if (moved < 7){
        b.stuckCount = (b.stuckCount || 0) + 1;
        if (b.stuckCount >= 4){
          // 多次輕推仍脫困不了：回收結算（計入獎池，不無聲消失）
          b.state = 'drain'; b.fromDisc = false; b.drainAge = 0; b.vx = 0; b.vy = 60;
          env.events.push({ type: 'recycle', x: b.x, y: b.y });
          return;
        }
        // 輕推脫困：朝外側下方（不給進中央入口的便宜），並短暫穿過釘子避免再被凹口架住
        b.vx = (b.x < DISC.x ? -1 : 1) * (110 + b.stuckCount * 45);
        b.vy = 190;
        b.ghost = 0.32;
        env.events.push({ type: 'unstick', x: b.x, y: b.y });
      } else b.stuckCount = 0;
      b.anchor = { x: b.x, y: b.y, t: env.time };
    }
    b.vy += GRAV * dt;
    b.vx += -env.tilt * 46 * dt;           // 傾斜機台也影響釘林
    b.vx *= (1 - 0.06 * dt); b.vy *= (1 - 0.02 * dt);
    b.x += b.vx * dt; b.y += b.vy * dt;
    if (b.x < 24 + b.r){ b.x = 24 + b.r; b.vx = Math.abs(b.vx) * 0.5; }
    if (b.x > 360 - b.r && b.y > 120){ b.x = 360 - b.r; b.vx = -Math.abs(b.vx) * 0.5; }
    if (b.y < 66 + b.r){ b.y = 66 + b.r; b.vy = Math.abs(b.vy) * 0.4; }
    if (b.ghost > 0) b.ghost -= dt;
    else {
    for (const p of env.pins){
      if (Math.abs(p.y - b.y) > 16 || Math.abs(p.x - b.x) > 16) continue;
      collideCircle(b, p.x, p.y, p.r, 0.42, rng, env);
    }
    for (const wm of WINDMILLS){
      // 風車只以軸心導流、葉片掃過時給切向推力；葉片本體不做碰撞，避免珠被夾在葉片與釘子間
      collideCircle(b, wm.x, wm.y, 9, 0.5, rng, env);
      for (let k = 0; k < 4; k++){
        const a = env.time * 1.6 + k * Math.PI / 2 + (wm.x > 200 ? 0.8 : 0);
        const tx = wm.x + Math.cos(a) * 24, ty = wm.y + Math.sin(a) * 24;
        if (Math.hypot(b.x - tx, b.y - ty) < 13){ b.vx += -Math.sin(a) * 34 * dt * 10; b.vy += (Math.cos(a) * 34 + 30) * dt * 10; }
      }
    }
    for (const s of SLOPES) collideSegment(b, s, 0.25);
    } // ghost 期間跳過釘/風車/斜面碰撞
    const dx = b.x - DISC.x, dy = b.y - DISC.y;
    if (b.y > 344 && Math.abs(b.x - DISC.x) < 30 && dx * dx + dy * dy < 162 * 162){
      b.state = 'disc'; b.passed = true; b.discAge = 0; b.layer = 0;
      env.events.push({ type: 'pass', x: b.x, y: b.y });
    } else if (b.y > 352 && (b.x < 46 || b.x > 338)){
      // 斜面外端排水口：珠滾向兩側即落入回收（舊版卡在斜面與牆的角落）
      b.state = 'drain'; b.fromDisc = false; b.drainAge = 0; b.vx *= 0.3;
    } else if (b.y > 690){
      b.state = 'dead';
    }
    return;
  }

  if (b.state === 'drain'){
    b.drainAge = (b.drainAge || 0) + dt;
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
          env.events.push({ type: 'hole', layer: li + 1, x: b.x, y: b.y, hx, hy, ball: b });
          return;
        }
      }
    }
    // 中央紅色中獎洞
    if (r < 15){
      const sp = Math.hypot(b.vx, b.vy);
      if (sp < 31){ b.state = 'win'; env.events.push({ type: 'win', x: b.x, y: b.y, ball: b }); return; }
      b.x = DISC.x + nux * 15; b.y = DISC.y + nuy * 15;
      const vn = b.vx * nux + b.vy * nuy;
      if (vn < 0){ b.vx -= 1.6 * vn * nux; b.vy -= 1.6 * vn * nuy; }
    }
    if (r > 166 || b.discAge > 12){
      b.state = 'drain'; b.fromDisc = true; b.drainAge = 0; b.vx = nux * 60; b.vy = Math.abs(nuy) * 40;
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
let balls = [], sparks = [], flood = [], sinkAnims = [];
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
  document.querySelectorAll('#deckBtns button[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === curTab));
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
      <p>操作：拖曳右下角發射旋鈕調力道（約 63–70 最好），按住中央粉紅按鈕或旋鈕連發。錢不夠可以買珠或向地下錢莊借，但利息會一直滾。</p>`;
  } else if (curTab === 'reset'){
    p.innerHTML = `<h3>重新開始</h3><p>清掉存檔，回到剛走進地下賭場的那一晚（獎池回到 ${fmt(POOL_START)}）。</p>
      <div class="row"><button id="resetBtn">確定重開<small>無法復原</small></button></div>`;
    $('resetBtn').onclick = () => {
      S = freshState(); S.seenIntro = true;
      env = createEnv({}); balls = []; tiltVal = 0; $('tilt').value = 0; $('tiltVal').textContent = '0'; staticDirty = true;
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
  env = createEnv({ widened: false, tilt: env.tilt, flipperJam: false }); staticDirty = true;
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
        env.pins = buildPins(true); env.widened = true; staticDirty = true;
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
$('tilt').addEventListener('input', e => {
  tiltVal = +e.target.value; $('tiltVal').textContent = tiltVal;
  env.tilt = Date.now() < S.stratOffUntil ? 0 : tiltVal / 100;
});
$('muteBtn').onclick = () => {
  S.muted = !S.muted; if (master) master.gain.value = S.muted ? 0 : 0.5;
  save(); refreshHUD();
};
document.querySelectorAll('#deckBtns button[data-tab]').forEach(b => b.onclick = () => setTab(b.dataset.tab));
window.addEventListener('keydown', e => {
  if (e.code === 'Space'){ e.preventDefault(); if (!e.repeat){ audio(); firing = true; fireCd = 0; } }
  if (e.code === 'ArrowLeft'){ power = Math.max(0, power - 1); }
  if (e.code === 'ArrowRight'){ power = Math.min(100, power + 1); }
});
window.addEventListener('keyup', e => { if (e.code === 'Space') firing = false; });

/* ---------- 結算 ---------- */
function onWin(){
  S.wins++; winAnim = 1; shake = 14; sfx.win(); vibrate([120, 60, 200]);
  for (let i = 0; i < 130; i++)
    flood.push({ x: 60 + Math.random() * 360, y: 620 + Math.random() * 40,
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

/* ---------- 繪圖：真實柏青哥機櫃（物理座標不變，映射進拱形玻璃窗） ---------- */
const CW = 480, CH = 900;               // 機櫃邏輯尺寸
const PS = 0.8, POX = 86, POY = 124;    // 物理 420x720 -> 窗內映射（圓盤置中 x=240）
const px = x => POX + x * PS, py = y => POY + y * PS;
const KNOB = { x: 392, y: 774, r: 46 };
const TRAY = { x: 34, y: 722, w: 168, h: 84 };
let staticDirty = true, staticLayer = null;
const LED_POS = (() => {
  const pts = [];
  for (let i = 0; i <= 44; i++){ const a = Math.PI - i / 44 * Math.PI; pts.push([240 + Math.cos(a) * 206, 244 - Math.sin(a) * 206]); }
  for (let y = 262; y <= 688; y += 19){ pts.push([34, y]); pts.push([446, y]); }
  for (let i = 1; i < 8; i++){ const t = i / 8; pts.push([34 + t * 120, 700 + Math.sin(t * 1.4) * 10]); pts.push([446 - t * 120, 700 + Math.sin(t * 1.4) * 10]); }
  return pts;
})();
function glowSprite(color){
  const c = document.createElement('canvas'); c.width = c.height = 56;
  const g = c.getContext('2d');
  const rg = g.createRadialGradient(28, 28, 1, 28, 28, 28);
  rg.addColorStop(0, '#ffffff'); rg.addColorStop(0.22, color); rg.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = rg; g.fillRect(0, 0, 56, 56);
  return c;
}
const SPR = { purple: null, magenta: null, red: null, gold: null, cyan: null };
function rr(c, x, y, w, h, r){
  c.beginPath();
  c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
}
function windowPath(c){
  c.beginPath();
  c.moveTo(56, 700); c.lineTo(56, 244);
  c.arc(240, 244, 184, Math.PI, 0);
  c.lineTo(424, 700);
  c.quadraticCurveTo(240, 728, 56, 700);
  c.closePath();
}
function circle2(c, x, y, r, fill){ c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.fillStyle = fill; c.fill(); }
function ring2(c, x, y, r, color, lw){ c.beginPath(); c.arc(x, y, r, 0, 6.2832); c.strokeStyle = color; c.lineWidth = lw; c.stroke(); }

/* 對稱沼澤圖騰：火焰羽翼、水紋、蛙眼、蘆葦（原創程序化） */
function drawTotem(c){
  const cx = 240;
  const base = c.createRadialGradient(cx, 330, 60, cx, 430, 420);
  base.addColorStop(0, '#173a9e'); base.addColorStop(0.55, '#0b1e6e'); base.addColorStop(1, '#050d38');
  c.fillStyle = base; c.fillRect(40, 40, 400, 680);
  // 中央漩渦水紋
  for (let i = 0; i < 7; i++){
    c.beginPath(); c.arc(cx, 250, 26 + i * 17, Math.PI * 0.15, Math.PI * 1.25);
    c.strokeStyle = `rgba(80,200,255,${0.34 - i * 0.04})`; c.lineWidth = 5 - i * 0.4; c.stroke();
  }
  for (const s of [-1, 1]){
    c.save(); c.translate(cx, 0); c.scale(s, 1);
    // 大火焰羽翼（桃紅->紅）
    const flame = (y0, len, wid, colA, colB) => {
      const g = c.createLinearGradient(0, y0, len, y0 - 90);
      g.addColorStop(0, colA); g.addColorStop(1, colB);
      c.fillStyle = g; c.beginPath();
      c.moveTo(6, y0);
      c.bezierCurveTo(len * 0.45, y0 - wid, len * 0.8, y0 - wid * 0.7, len, y0 - wid * 1.5);
      c.bezierCurveTo(len * 0.72, y0 - wid * 0.25, len * 0.4, y0 + wid * 0.35, 6, y0 + wid * 0.55);
      c.closePath(); c.fill();
      c.strokeStyle = 'rgba(255,215,120,0.65)'; c.lineWidth = 1.6; c.stroke();
    };
    flame(300, 168, 62, '#ff2e88', '#c4003a');
    flame(392, 176, 54, '#ff5e3a', '#d40055');
    flame(478, 158, 46, '#e6007e', '#7a0030');
    flame(238, 128, 40, '#ff7ab8', '#e6004d');
    // 白色羽翼片
    const wing = (y0, len, wid) => {
      const g = c.createLinearGradient(0, y0, len, y0 - 60);
      g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#b9d4ff');
      c.fillStyle = g; c.beginPath();
      c.moveTo(14, y0);
      c.bezierCurveTo(len * 0.5, y0 - wid, len * 0.85, y0 - wid * 0.8, len, y0 - wid * 1.35);
      c.bezierCurveTo(len * 0.7, y0 - wid * 0.1, len * 0.35, y0 + wid * 0.4, 14, y0 + wid * 0.45);
      c.closePath(); c.fill();
      c.strokeStyle = 'rgba(20,40,120,0.55)'; c.lineWidth = 1.4; c.stroke();
    };
    wing(330, 138, 40); wing(428, 146, 36); wing(520, 126, 32);
    c.strokeStyle = 'rgba(120,10,60,0.45)'; c.lineWidth = 1.6;
    for (const [fy, fl] of [[292,150],[384,158],[470,142],[232,112]]){
      for (let i = 1; i <= 4; i++){
        c.beginPath(); c.moveTo(18 + i * 8, fy + 8);
        c.quadraticCurveTo(fl * 0.55, fy - 26 - i * 3, fl - i * 13, fy - 52 + i * 7); c.stroke();
      }
    }
    // 蛙眼圖騰
    circle2(c, 104, 212, 25, '#f4f8ff'); ring2(c, 104, 212, 25, '#ffd76a', 3);
    circle2(c, 104, 212, 14, '#ff2e88'); circle2(c, 104, 212, 6, '#2a0a3a');
    c.save(); c.translate(104, 212); c.fillStyle = '#fff';
    for (let k = 0; k < 8; k++){ c.rotate(Math.PI / 4); c.beginPath(); c.moveTo(0, -20); c.lineTo(3.4, -13); c.lineTo(-3.4, -13); c.closePath(); c.fill(); }
    c.restore();
    // 蘆葦
    c.strokeStyle = 'rgba(90,230,170,0.75)'; c.lineWidth = 3; c.lineCap = 'round';
    for (let i = 0; i < 4; i++){
      const bx = 150 + i * 13;
      c.beginPath(); c.moveTo(bx, 690); c.quadraticCurveTo(bx - 8, 600, bx + (i - 1.5) * 9, 528 - i * 16); c.stroke();
      circle2(c, bx + (i - 1.5) * 9, 522 - i * 16, 4.5, '#c98a4a');
    }
    // 金色捲草紋
    c.strokeStyle = 'rgba(255,215,120,0.8)'; c.lineWidth = 2.4;
    c.beginPath(); c.arc(66, 452, 17, Math.PI * 0.4, Math.PI * 2.1); c.stroke();
    c.beginPath(); c.arc(84, 586, 13, Math.PI * 1.1, Math.PI * 2.8); c.stroke();
    c.restore();
  }
  // 底部水波
  for (let i = 0; i < 4; i++){
    c.beginPath();
    for (let x = 56; x <= 424; x += 8){
      const y = 668 + i * 11 + Math.sin(x / 34 + i * 1.7) * 4;
      x === 56 ? c.moveTo(x, y) : c.lineTo(x, y);
    }
    c.strokeStyle = `rgba(90,210,255,${0.5 - i * 0.1})`; c.lineWidth = 3; c.stroke();
  }
  // 星點
  const rng = mulberry32(777);
  for (let i = 0; i < 130; i++){
    const x = 62 + rng() * 356, y = 90 + rng() * 590;
    circle2(c, x, y, rng() * 1.8 + 0.5, rng() > 0.5 ? 'rgba(255,255,255,0.75)' : 'rgba(140,220,255,0.7)');
  }
}

function buildStatic(){
  staticLayer = document.createElement('canvas');
  staticLayer.width = 960; staticLayer.height = 1800;
  const c = staticLayer.getContext('2d');
  c.setTransform(2, 0, 0, 2, 0, 0);
  // ---- 亮面黑機櫃 ----
  const cab = c.createLinearGradient(0, 0, CW, 0);
  cab.addColorStop(0, '#2a2a30'); cab.addColorStop(0.14, '#050506'); cab.addColorStop(0.5, '#17171c');
  cab.addColorStop(0.86, '#050506'); cab.addColorStop(1, '#2e2e34');
  rr(c, 2, 2, CW - 4, CH - 4, 34); c.fillStyle = cab; c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.22)'; c.lineWidth = 1.6; c.stroke();
  // 櫃身曲面反光
  for (const [x, w, a] of [[16, 26, 0.16], [CW - 42, 26, 0.16], [58, 10, 0.07], [CW - 68, 10, 0.07]]){
    const g = c.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, `rgba(255,255,255,${a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(x, 30, w, CH - 70);
  }
  c.strokeStyle = 'rgba(255,46,136,0.35)'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(7, 120); c.lineTo(7, CH - 60); c.stroke();
  c.beginPath(); c.moveTo(CW - 7, 120); c.lineTo(CW - 7, CH - 60); c.stroke();
  // 拱形框（紫黑厚框＋金線）
  c.save();
  c.beginPath(); c.moveTo(38, 706); c.lineTo(38, 244); c.arc(240, 244, 202, Math.PI, 0); c.lineTo(442, 706);
  c.quadraticCurveTo(240, 738, 38, 706); c.closePath();
  const frame = c.createLinearGradient(0, 30, 0, 730);
  frame.addColorStop(0, '#3d1450'); frame.addColorStop(0.4, '#12041c'); frame.addColorStop(1, '#2a0a38');
  c.fillStyle = frame; c.fill();
  c.strokeStyle = 'rgba(255,120,230,0.5)'; c.lineWidth = 2; c.stroke();
  c.restore();
  // ---- 盤面窗內 ----
  c.save(); windowPath(c); c.clip();
  drawTotem(c);
  // 發射軌道（右側鍍鉻槽）
  const railX = px(366), railW = 36 * PS;
  const rg = c.createLinearGradient(railX, 0, railX + railW, 0);
  rg.addColorStop(0, '#5a6068'); rg.addColorStop(0.3, '#e8edf2'); rg.addColorStop(0.55, '#7c848e'); rg.addColorStop(1, '#3c4148');
  rr(c, railX, py(78), railW, 516 * PS, 12); c.fillStyle = rg; c.fill();
  rr(c, railX + 6, py(86), railW - 12, 500 * PS, 9); c.fillStyle = '#101318'; c.fill();
  c.save(); c.translate(railX + railW / 2 + 1, py(420)); c.rotate(Math.PI / 2);
  c.font = '700 10px "Noto Sans TC",sans-serif'; c.fillStyle = 'rgba(200,215,230,0.65)';
  c.textAlign = 'center'; c.fillText('發 射 軌 道', 0, 0); c.restore();
  // 釘林底紋光暈
  const fg = c.createRadialGradient(240, 330, 30, 240, 360, 300);
  fg.addColorStop(0, 'rgba(120,190,255,0.20)'); fg.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = fg; c.fillRect(56, 130, 368, 470);
  // 釘子（金屬小點）
  for (const p of env.pins){
    const x = px(p.x), y = py(p.y), r = p.r * PS;
    circle2(c, x, y + 1.4, r + 0.7, 'rgba(0,0,0,0.55)');
    const pg = c.createRadialGradient(x - r * 0.4, y - r * 0.4, 0.4, x, y, r + 0.6);
    if (p.kind === 'chevron'){ pg.addColorStop(0, '#ffe2b0'); pg.addColorStop(1, '#a8742c'); }
    else { pg.addColorStop(0, '#ffffff'); pg.addColorStop(0.55, '#c7d2dc'); pg.addColorStop(1, '#5c6874'); }
    circle2(c, x, y, r + 0.6, pg);
  }
  // 斜面導板（金色鍍鉻）
  c.lineCap = 'round';
  for (const s of SLOPES){
    c.strokeStyle = 'rgba(0,0,0,0.5)'; c.lineWidth = 6;
    c.beginPath(); c.moveTo(px(s.x1), py(s.y1) + 2.5); c.lineTo(px(s.x2), py(s.y2) + 2.5); c.stroke();
    const sg = c.createLinearGradient(px(s.x1), py(s.y1), px(s.x2), py(s.y2));
    sg.addColorStop(0, '#8a6d2a'); sg.addColorStop(0.5, '#ffe9a3'); sg.addColorStop(1, '#8a6d2a');
    c.strokeStyle = sg; c.lineWidth = 4;
    c.beginPath(); c.moveTo(px(s.x1), py(s.y1)); c.lineTo(px(s.x2), py(s.y2)); c.stroke();
  }
  // 中央入口
  c.fillStyle = '#ffe9a3';
  c.beginPath(); c.moveTo(px(178), py(338)); c.lineTo(px(206), py(338)); c.lineTo(px(192), py(352)); c.closePath(); c.fill();
  c.restore();
  // 窗框內金線
  windowPath(c); c.strokeStyle = 'rgba(255,215,120,0.75)'; c.lineWidth = 2; c.stroke();
  // ---- 頂部銀色裝飾件＋沼 emblem ----
  const dome = c.createLinearGradient(150, 0, 330, 64);
  dome.addColorStop(0, '#6a7078'); dome.addColorStop(0.35, '#f2f5f8'); dome.addColorStop(0.6, '#9aa2ac'); dome.addColorStop(1, '#4c525a');
  c.beginPath(); c.ellipse(240, 38, 92, 32, 0, Math.PI, 0); c.closePath(); c.fillStyle = dome; c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.5)'; c.lineWidth = 1.4; c.stroke();
  c.beginPath(); c.ellipse(240, 38, 92, 10, 0, 0, Math.PI); c.fillStyle = '#2c3036'; c.fill();
  c.save();
  c.font = '900 34px "Noto Serif TC","PingFang TC",serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.shadowColor = 'rgba(255,46,136,0.9)'; c.shadowBlur = 10; c.fillStyle = '#8a0048';
  c.fillText('沼', 240, 33);
  c.restore();
  for (const sx of [52, CW - 52]){ circle2(c, sx, 40, 5, '#8a929c'); circle2(c, sx - 1.6, 38.4, 1.8, '#fff'); }
  // ---- LCD 螢幕底（文字動態繪製） ----
  rr(c, 110, 64, 260, 54, 10);
  const lcd = c.createLinearGradient(0, 64, 0, 118);
  lcd.addColorStop(0, '#dff2ff'); lcd.addColorStop(0.5, '#8fd0ff'); lcd.addColorStop(1, '#4a9fe8');
  c.fillStyle = lcd; c.fill();
  c.strokeStyle = '#c8d4de'; c.lineWidth = 3; c.stroke();
  c.save(); rr(c, 110, 64, 260, 54, 10); c.clip();
  c.fillStyle = 'rgba(10,40,90,0.13)';
  for (let y = 66; y < 118; y += 3) c.fillRect(110, y, 260, 1);
  const sheen = c.createLinearGradient(104, 64, 300, 118);
  sheen.addColorStop(0, 'rgba(255,255,255,0.5)'); sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
  c.fillStyle = sheen; c.fillRect(110, 64, 260, 54);
  c.restore();
  // ---- 操作台 ----
  const deck = c.createLinearGradient(0, 700, 0, CH);
  deck.addColorStop(0, '#26262e'); deck.addColorStop(0.18, '#0a0a0e'); deck.addColorStop(1, '#000000');
  c.beginPath(); c.moveTo(10, 716); c.quadraticCurveTo(240, 688, CW - 10, 716);
  c.lineTo(CW - 10, CH - 14); c.quadraticCurveTo(240, CH + 6, 10, CH - 14); c.closePath();
  c.fillStyle = deck; c.fill();
  c.strokeStyle = 'rgba(255,80,200,0.55)'; c.lineWidth = 2.4;
  c.beginPath(); c.moveTo(14, 714); c.quadraticCurveTo(240, 686, CW - 14, 714); c.stroke();
  // 托盤凹槽
  rr(c, TRAY.x, TRAY.y, TRAY.w, TRAY.h, 16);
  const tg = c.createLinearGradient(0, TRAY.y, 0, TRAY.y + TRAY.h);
  tg.addColorStop(0, '#000'); tg.addColorStop(0.25, '#1c1c22'); tg.addColorStop(1, '#050506');
  c.fillStyle = tg; c.fill();
  c.strokeStyle = 'rgba(255,255,255,0.28)'; c.lineWidth = 1.6; c.stroke();
  c.font = '700 10px "Noto Sans TC",sans-serif'; c.fillStyle = 'rgba(220,230,240,0.6)'; c.textAlign = 'center';
  c.fillText('出 珠 托 盤', TRAY.x + TRAY.w / 2, TRAY.y + TRAY.h + 14);
  // 中央粉紅按鈕底座（DOM 按鈕疊在上面）
  circle2(c, 240, 752, 44, '#141418'); ring2(c, 240, 752, 44, 'rgba(255,80,200,0.65)', 2.4);
  // 旋鈕底座與刻度
  circle2(c, KNOB.x, KNOB.y, KNOB.r + 12, '#101014');
  ring2(c, KNOB.x, KNOB.y, KNOB.r + 12, 'rgba(255,255,255,0.25)', 1.6);
  c.font = '700 10px "Noto Sans TC",sans-serif'; c.fillStyle = 'rgba(220,230,240,0.65)';
  c.fillText('發 射 旋 鈕', KNOB.x, KNOB.y + KNOB.r + 17);
  // 喇叭孔與品牌
  c.fillStyle = 'rgba(255,255,255,0.14)';
  for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) circle2(c, 44 + i * 11, 852 + j * 11, 2.6, 'rgba(255,255,255,0.14)');

  staticDirty = false;
}

function drawLCD(){
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0a3a7a';
  ctx.font = '700 9.5px "Noto Sans TC",sans-serif';
  ctx.fillText('累 積 獎 池 JACKPOT ・ 一 珠 ¥4,000', 240, 73.5);
  ctx.font = '900 25px "Arial Narrow",Arial,sans-serif';
  ctx.fillStyle = '#062a5e';
  ctx.shadowColor = 'rgba(255,255,255,0.8)'; ctx.shadowBlur = 6;
  ctx.fillText(fmt(S.pool), 240, 93);
  ctx.shadowBlur = 0;
  ctx.font = '700 10.5px "Noto Sans TC",sans-serif'; ctx.fillStyle = '#0a3a7a';
  ctx.fillText(`現金 ${fmt(S.cash)}　鋼珠 ${S.balls}　借款 ${fmt(S.debt)}　警戒 ${Math.round(S.suspicion)}%`, 240, 110.5);
  ctx.restore();
}
function drawLEDs(t, danger){
  if (!SPR.purple){
    SPR.purple = glowSprite('rgba(168,60,255,0.95)');
    SPR.magenta = glowSprite('rgba(255,30,160,0.95)');
    SPR.red = glowSprite('rgba(255,40,40,0.98)');
    SPR.gold = glowSprite('rgba(255,190,40,0.98)');
    SPR.cyan = glowSprite('rgba(40,220,255,0.95)');
  }
  const speed = danger ? 14 : 5;
  LED_POS.forEach(([x, y], i) => {
    let spr, size;
    if (winAnim > 0){ spr = [SPR.magenta, SPR.gold, SPR.cyan, SPR.purple][(i + Math.floor(t * 18)) % 4]; size = 40; }
    else if (danger){ spr = (i + Math.floor(t * speed)) % 2 ? SPR.red : SPR.magenta; size = 34; }
    else {
      const chase = (i - Math.floor(t * speed)) % 6 === 0;
      spr = i % 2 ? SPR.magenta : SPR.purple;
      size = chase ? 36 : 21;
    }
    ctx.globalAlpha = size > 24 ? 0.95 : 0.55;
    ctx.drawImage(spr, x - size / 2, y - size / 2, size, size);
    circle2(ctx, x, y, 2.6, '#fff');
  });
  ctx.globalAlpha = 1;
}
function drawWindmills(t){
  for (const wm of WINDMILLS){
    const x = px(wm.x), y = py(wm.y);
    ctx.save(); ctx.translate(x, y); ctx.rotate(t * 1.6 + (wm.x > 200 ? 0.8 : 0));
    for (let k = 0; k < 4; k++){
      ctx.rotate(Math.PI / 2);
      const g = ctx.createLinearGradient(0, 0, 22, 0);
      g.addColorStop(0, '#8a6d2a'); g.addColorStop(1, '#ffe9a3');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.ellipse(12, 0, 12, 4.6, 0.5, 0, 6.2832); ctx.fill();
      ctx.strokeStyle = 'rgba(90,60,10,0.6)'; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.restore();
    circle2(ctx, x, y, 6.5, '#5c1a24'); ring2(ctx, x, y, 6.5, '#ffd76a', 1.8);
    circle2(ctx, x - 2, y - 2, 2, '#ff8fb0');
  }
}
/* 三層圓盤是橫置的：斜俯視水平轉盤平台，物理座標做橢圓透視映射 */
const PLAT = { cx: 234, cy: 578, sx: 0.67, sy: 0.247 };  // 盤面橢圓約 212x78（原 326x120 的 65%，小巧精密）；層距拉開：內層高21/中層高10.5
function platTilt(){ return (0.49 - (env ? env.tilt : 0)) * 0.085; } // 作弊傾斜；玩家雙重傾斜即時抵銷
function smooth01(a, b, x){ const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); }
function layerH(r){ return 21 * (1 - smooth01(56, 68, r)) + 10.5 * smooth01(56, 68, r) * (1 - smooth01(100, 112, r)); } // 層間距拉開：21/10.5/0
function discMap(x, y){
  const dx = x - DISC.x, dy = y - DISC.y, r = Math.hypot(dx, dy);
  let X = PLAT.cx + dx * PLAT.sx, Y = PLAT.cy + dy * PLAT.sy - layerH(r);
  const a = platTilt(), ox = PLAT.cx, oy = PLAT.cy - 10.5;
  const ca = Math.cos(a), sa = Math.sin(a), rx = X - ox, ry = Y - oy;
  X = ox + rx * ca - ry * sa; Y = oy + rx * sa + ry * ca;
  const depth = Math.max(0, Math.min(1, dy / 160 * 0.5 + 0.5)); // 0=遠 1=近
  return { x: X, y: Y, r, depth, scale: 0.8 + depth * 0.34 };
}
function ellipse2(c, x, y, rx, ry, fill){
  c.beginPath(); c.ellipse(x, y, rx, ry, 0, 0, 6.2832); c.fillStyle = fill; c.fill();
}
function drawChute(){
  // 中央入口到盤面後緣的透明導槽，珠子由此落到橫置盤面
  const g = ctx.createLinearGradient(208, 408, 262, 540);
  g.addColorStop(0, 'rgba(170,225,255,0.30)'); g.addColorStop(1, 'rgba(170,225,255,0.10)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(220, 406); ctx.lineTo(260, 406); ctx.lineTo(264, 540); ctx.lineTo(204, 540); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(225,242,255,0.95)'; ctx.lineWidth = 3; ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(220, 406); ctx.lineTo(204, 540); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(260, 406); ctx.lineTo(264, 540); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,215,120,0.5)'; ctx.lineWidth = 1.4;
  ctx.beginPath(); ctx.moveTo(234, 412); ctx.lineTo(228, 534); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(248, 412); ctx.lineTo(250, 534); ctx.stroke();
}
function drawDisc(t){
  drawChute();
  // 平台基座（盤面下方支柱，接到珠倉）
  const ped = ctx.createLinearGradient(0, 596, 0, 668);
  ped.addColorStop(0, '#23232c'); ped.addColorStop(0.25, '#0c0c12'); ped.addColorStop(1, '#000');
  ctx.fillStyle = ped;
  ctx.beginPath(); ctx.moveTo(168, 606); ctx.lineTo(300, 606); ctx.lineTo(314, 668); ctx.lineTo(154, 668); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,120,0.35)'; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.fillStyle = 'rgba(255,80,200,0.5)'; ctx.fillRect(176, 640, 116, 3);
  // 平台在盤面上的投影
  ellipse2(ctx, PLAT.cx, PLAT.cy + 46, 112, 14, 'rgba(0,0,0,0.5)');

  ctx.save();
  ctx.translate(PLAT.cx, PLAT.cy - 10.5); ctx.rotate(platTilt()); ctx.translate(-PLAT.cx, -(PLAT.cy - 10.5));
  const layers = [
    { r: 158, h: 0,    thick: 8, c1: '#0a4a2a', c2: '#22a35c', om: 0.55, ring: 120, li: 0 },
    { r: 106, h: 10.5, thick: 8, c1: '#7a520e', c2: '#e8b84a', om: -0.75, ring: 76, li: 1 },
    { r: 62,  h: 21,   thick: 7, c1: '#5e0f1c', c2: '#c12742', om: 1.0, ring: 30, li: 2 },
  ];
  for (const L of layers){
    const cy = PLAT.cy - L.h, Rx = L.r * PLAT.sx, Ry = L.r * PLAT.sy;
    // 盤面厚度側邊（前緣可見的立面）
    const side = ctx.createLinearGradient(0, cy, 0, cy + Ry + L.thick);
    side.addColorStop(0, L.c2); side.addColorStop(0.35, L.c1); side.addColorStop(1, '#0a0a0e');
    ellipse2(ctx, PLAT.cx, cy + L.thick, Rx, Ry, side);
    ctx.beginPath(); ctx.ellipse(PLAT.cx, cy + L.thick, Rx, Ry, 0, Math.PI * 0.08, Math.PI * 0.92);
    ctx.strokeStyle = 'rgba(255,215,120,0.55)'; ctx.lineWidth = 2; ctx.stroke();
    // 盤面（水平面，斜俯視橢圓）
    const g = ctx.createRadialGradient(PLAT.cx - Rx * 0.3, cy - Ry * 0.7, Rx * 0.12, PLAT.cx, cy, Rx);
    g.addColorStop(0, L.c2); g.addColorStop(0.72, L.c1); g.addColorStop(1, L.c1);
    ellipse2(ctx, PLAT.cx, cy, Rx, Ry, g);
    // 旋轉拉絲弧（沿橢圓軌跡，近處快遠處慢的透視感）
    ctx.save(); ctx.globalAlpha = 0.20; ctx.strokeStyle = '#fff'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    for (let k = 0; k < 8; k++){
      const a = t * L.om + k * Math.PI / 4;
      ctx.beginPath(); ctx.ellipse(PLAT.cx, cy, Rx * 0.88, Ry * 0.88, 0, a, a + 0.55); ctx.stroke();
    }
    ctx.restore();
    // 徑向刻度
    ctx.save(); ctx.globalAlpha = 0.28; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.4;
    for (let k = 0; k < 12; k++){
      const a = t * L.om + k * Math.PI / 6;
      ctx.beginPath();
      ctx.moveTo(PLAT.cx + Math.cos(a) * Rx * 0.8, cy + Math.sin(a) * Ry * 0.8);
      ctx.lineTo(PLAT.cx + Math.cos(a) * Rx * 0.97, cy + Math.sin(a) * Ry * 0.97);
      ctx.stroke();
    }
    ctx.restore();
    // 後緣陰影 / 前緣高光（水平面的光影）
    ctx.beginPath(); ctx.ellipse(PLAT.cx, cy, Rx - 1, Ry - 1, 0, Math.PI * 1.05, Math.PI * 1.95);
    ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(PLAT.cx, cy, Rx - 1, Ry - 1, 0, Math.PI * 0.12, Math.PI * 0.88);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)'; ctx.lineWidth = 2.6; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(PLAT.cx, cy, Rx, Ry, 0, 0, 6.2832);
    ctx.strokeStyle = 'rgba(255,215,120,0.7)'; ctx.lineWidth = 1.8; ctx.stroke();
    // 本層洞口（橢圓洞，大小隨深度）
    const hole = HOLES[L.li];
    for (let k = 0; k < hole.count; k++){
      const a = hole.phase + env.time * hole.omega + k * 2 * Math.PI / hole.count;
      const hx = PLAT.cx + Math.cos(a) * hole.ring * PLAT.sx;
      const hy = cy + Math.sin(a) * hole.ring * PLAT.sy;
      const ds = 0.78 + (Math.sin(a) * 0.5 + 0.5) * 0.4;
      const hrx = 7.6 * ds, hry = hrx * 0.44;
      ellipse2(ctx, hx, hy, hrx, hry, '#04060a');
      const hg = ctx.createLinearGradient(hx, hy - hry, hx, hy + hry);
      hg.addColorStop(0, 'rgba(0,0,0,0.85)'); hg.addColorStop(0.55, 'rgba(0,0,0,0)'); hg.addColorStop(1, 'rgba(140,190,235,0.4)');
      ellipse2(ctx, hx, hy, hrx, hry, hg);
      ctx.beginPath(); ctx.ellipse(hx, hy, hrx, hry, 0, Math.PI * 0.1, Math.PI * 0.9);
      ctx.strokeStyle = 'rgba(255,233,163,0.95)'; ctx.lineWidth = 2.2; ctx.stroke();
      ctx.beginPath(); ctx.ellipse(hx, hy, hrx, hry, 0, Math.PI * 1.08, Math.PI * 1.92);
      ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.lineWidth = 2; ctx.stroke();
    }
  }
  // 隱藏撥片：盤面上方橫掃的撥桿（中央軸柱＋雙臂）
  const cyc = env.time % 2.8;
  const sweeping = cyc < 0.4 && !S.flipperJam;
  if (sweeping || S.flipperSeen){
    const hubX = PLAT.cx, hubY = PLAT.cy - 21;
    ctx.save(); ctx.globalAlpha = sweeping ? 0.97 : 0.4;
    for (const off of [0, Math.PI]){
      const a = env.time * 0.9 + off + (sweeping ? cyc * 2.4 : 0);
      const fx = PLAT.cx + Math.cos(a) * 52 * PLAT.sx;
      const fy = hubY + Math.sin(a) * 52 * PLAT.sy;
      const ds = 0.78 + (Math.sin(a) * 0.5 + 0.5) * 0.4;
      // 盤面上的影子
      ellipse2(ctx, fx, fy + 8, 12 * ds, 3.4 * ds, 'rgba(0,0,0,0.42)');
      // 橫臂（由中央軸柱伸出，懸在盤面上方）
      ctx.strokeStyle = '#14161c'; ctx.lineWidth = 7; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(hubX, hubY - 13); ctx.lineTo(fx, fy - 6); ctx.stroke();
      ctx.strokeStyle = 'rgba(235,242,250,0.95)'; ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(hubX, hubY - 14.4); ctx.lineTo(fx, fy - 7.4); ctx.stroke();
      // 撥片本體（橫置小板，沿切線方向）
      ctx.save(); ctx.translate(fx, fy - 5);
      ctx.rotate(Math.atan2(Math.cos(a) * PLAT.sy, -Math.sin(a) * PLAT.sx));
      const fg2 = ctx.createLinearGradient(0, -5, 0, 5);
      fg2.addColorStop(0, '#ff7a88'); fg2.addColorStop(0.5, '#e63946'); fg2.addColorStop(1, '#7d1420');
      ctx.fillStyle = fg2;
      ctx.beginPath(); ctx.roundRect(-12 * ds, -3.8, 24 * ds, 7.6, 3.4); ctx.fill();
      ctx.strokeStyle = 'rgba(255,220,225,0.8)'; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.restore();
    }
    // 中央軸柱
    const post = ctx.createLinearGradient(hubX - 6, 0, hubX + 6, 0);
    post.addColorStop(0, '#565e68'); post.addColorStop(0.4, '#f2f5f8'); post.addColorStop(1, '#3c4148');
    ctx.fillStyle = post; ctx.fillRect(hubX - 4, hubY - 15, 8, 15);
    circle2(ctx, hubX, hubY - 15, 6.5, '#2c3036'); ring2(ctx, hubX, hubY - 15, 6.5, '#ffd76a', 1.8);
    if (S.flipperJam){
      ctx.fillStyle = '#ffd76a'; ctx.font = '900 9px "Noto Sans TC",sans-serif';
      ctx.textAlign = 'center'; ctx.fillText('卡', hubX, hubY - 24);
    }
    ctx.restore();
  }
  // 中央紅色中獎洞（盤面中心，橢圓寶石洞）
  const cyC = PLAT.cy - 21, pulse = 1 + Math.sin(t * 5) * 0.08;
  ctx.save(); ctx.shadowColor = '#ff2040'; ctx.shadowBlur = 24;
  ellipse2(ctx, PLAT.cx, cyC, 13.5 * pulse, 7.2 * pulse, '#7d1420');
  ctx.restore();
  const jewel = ctx.createRadialGradient(PLAT.cx - 4, cyC - 2, 1, PLAT.cx, cyC, 13);
  jewel.addColorStop(0, '#ffb3ba'); jewel.addColorStop(0.45, '#e63946'); jewel.addColorStop(1, '#5e0a14');
  ellipse2(ctx, PLAT.cx, cyC, 11.5 * pulse, 6 * pulse, jewel);
  ctx.beginPath(); ctx.ellipse(PLAT.cx, cyC, 13.5 * pulse, 7.2 * pulse, 0, 0, 6.2832);
  ctx.strokeStyle = '#ffd76a'; ctx.lineWidth = 2.4; ctx.stroke();
  ctx.fillStyle = '#fff2c8'; ctx.font = '900 9px "Noto Sans TC",sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('獎', PLAT.cx, cyC + 0.5);
  ctx.restore();
  drawReservoir();
}
function drawReservoir(){
  // 珠倉刻度（每格一億）
  const ry = py(672), rh = 36 * PS;
  rr(ctx, px(18), ry, 342 * PS, rh, 5);
  ctx.fillStyle = 'rgba(5,8,14,0.85)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,215,120,0.6)'; ctx.lineWidth = 1.4; ctx.stroke();
  const cells = Math.min(10, S.pool / 100000000);
  for (let i = 0; i < 10; i++){
    const bx = px(24 + i * 33.4), bw = 28 * PS;
    ctx.fillStyle = i < Math.floor(cells) ? 'rgba(232,184,74,0.9)' : 'rgba(232,184,74,0.14)';
    ctx.fillRect(bx, ry + 4, bw, 11);
    if (i < Math.floor(cells)) for (let j = 0; j < 6; j++) circle2(ctx, bx + 4 + (j % 3) * 7.5, ry + 7.5 + Math.floor(j / 3) * 6, 2.4, '#eef4fa');
    ctx.fillStyle = 'rgba(220,232,245,0.85)'; ctx.font = '7.5px "Noto Sans TC",sans-serif'; ctx.textAlign = 'center';
    ctx.fillText((i + 1) + '億', bx + bw / 2, ry + rh - 4.5);
  }
}
function drawDiscBalls(){
  // 進洞沉入動畫
  sinkAnims = sinkAnims.filter(sa => env.time - sa.t0 < 0.42);
  for (const sa of sinkAnims){
    const k = (env.time - sa.t0) / 0.42, m = discMap(sa.x, sa.y);
    const r = 4.6 * m.scale;
    ellipse2(ctx, m.x, m.y, r * 1.5 * (1 - k * 0.4), r * 0.62 * (1 - k * 0.4), sa.win ? 'rgba(255,60,80,0.55)' : 'rgba(0,0,0,0.55)');
    ctx.save(); ctx.globalAlpha = 1 - k;
    drawBallAt(m.x, m.y - r * 0.72 + k * r * 1.15, r * (1 - k * 0.35));
    ctx.restore();
  }
  // 盤面上的珠：依深度排序（遠先近後），大小/影子隨深度
  const onDisc = balls.filter(b => b.state === 'disc' || (b.state === 'drain' && b.fromDisc));
  onDisc.sort((a, b) => discMap(a.x, a.y).y - discMap(b.x, b.y).y);
  for (const b of onDisc){
    const m = discMap(b.x, b.y);
    let r = 4.6 * m.scale, alpha = 1, lift = 0;
    if (b.state === 'disc'){
      // 從釘林落到盤面：落下＋彈跳
      if (b.discAge < 0.5){ const k = b.discAge / 0.5; lift = 72 * (1 - k) * (1 - k); }
      else if (b.discAge < 1.5) lift = 9 * Math.exp(-(b.discAge - 0.5) * 5) * Math.abs(Math.sin((b.discAge - 0.5) * 16));
      // 通過洞口後在下一層浮現
      if (b.holeAt != null){
        const k = Math.min(1, (env.time - b.holeAt) / 0.3);
        r *= 0.45 + 0.55 * k; alpha = 0.25 + 0.75 * k; lift -= (1 - k) * 7;
      }
    } else {
      // 從盤面邊緣掉下去
      lift = -Math.min(88, (b.drainAge || 0) * (b.drainAge || 0) * 300);
      alpha = Math.max(0, 1 - Math.max(0, (b.drainAge || 0) - 0.45) * 2.4);
    }
    ellipse2(ctx, m.x, m.y + r * 0.32, r * 1.08, r * 0.4, `rgba(0,0,0,${0.42 * alpha})`);
    ctx.save(); ctx.globalAlpha = alpha;
    drawBallAt(m.x, m.y - r * 0.72 - lift, r);
    ctx.restore();
  }
}
function drawBallAt(x, y, r){
  circle2(ctx, x, y + 1.6, r, 'rgba(0,0,0,0.45)');
  const g = ctx.createRadialGradient(x - r * 0.4, y - r * 0.45, r * 0.12, x, y, r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.4, '#d7e2ec'); g.addColorStop(0.8, '#7c8a98'); g.addColorStop(1, '#3c4652');
  circle2(ctx, x, y, r, g);
  circle2(ctx, x - r * 0.38, y - r * 0.42, r * 0.2, 'rgba(255,255,255,0.95)');
}
function drawTrayAndKnob(t){
  // 托盤鋼珠（隨持有珠數）
  const show = Math.min(66, S.balls + (winAnim > 0 ? 40 : 0));
  const rng = mulberry32(4242);
  const pos = [];
  for (let i = 0; i < 66; i++) pos.push([TRAY.x + 15 + rng() * (TRAY.w - 30), TRAY.y + 15 + rng() * (TRAY.h - 34)]);
  pos.sort((a, b) => a[1] - b[1]);
  for (let i = 0; i < show; i++) drawBallAt(pos[i][0], pos[i][1], 6.4);
  if (S.balls > 66){
    ctx.font = '900 13px Arial,sans-serif'; ctx.fillStyle = '#ffe9a3'; ctx.textAlign = 'center';
    ctx.shadowColor = '#000'; ctx.shadowBlur = 5;
    ctx.fillText('× ' + S.balls, TRAY.x + TRAY.w / 2, TRAY.y + 18);
    ctx.shadowBlur = 0;
  }
  // 粉紅按鈕光暈（DOM 按鈕之下）
  const glow = 0.55 + Math.sin(t * 4) * 0.2 + (firing ? 0.35 : 0);
  ctx.save(); ctx.globalAlpha = glow;
  if (!SPR.magenta) SPR.magenta = glowSprite('rgba(255,30,160,0.95)');
  ctx.drawImage(SPR.magenta, 240 - 58, 752 - 58, 116, 116);
  ctx.restore();
  // 發射旋鈕（銀環＋發光圈＋力道刻度）
  const ang = (-135 + power / 100 * 270) * Math.PI / 180;
  for (let i = 0; i <= 20; i++){
    const a = (-135 + i * 13.5) * Math.PI / 180;
    const on = i / 20 * 100 <= power;
    const sweet = i * 5 >= 60 && i * 5 <= 75;
    circle2(ctx, KNOB.x + Math.sin(a) * (KNOB.r + 8), KNOB.y - Math.cos(a) * (KNOB.r + 8), on ? 3 : 2,
      on ? (sweet ? '#3dff8a' : '#ff5ee0') : 'rgba(255,255,255,0.22)');
  }
  const kg = ctx.createRadialGradient(KNOB.x - 16, KNOB.y - 18, 6, KNOB.x, KNOB.y, KNOB.r);
  kg.addColorStop(0, '#f4f7fa'); kg.addColorStop(0.45, '#9aa4ae'); kg.addColorStop(0.75, '#565e68'); kg.addColorStop(1, '#d7dee6');
  circle2(ctx, KNOB.x, KNOB.y, KNOB.r, kg);
  const ig = ctx.createRadialGradient(KNOB.x - 10, KNOB.y - 12, 4, KNOB.x, KNOB.y, KNOB.r - 11);
  ig.addColorStop(0, '#3a3f47'); ig.addColorStop(1, '#0c0e12');
  circle2(ctx, KNOB.x, KNOB.y, KNOB.r - 11, ig);
  ctx.save(); ctx.globalAlpha = 0.8 + Math.sin(t * 5) * 0.2;
  ring2(ctx, KNOB.x, KNOB.y, KNOB.r - 5, firing ? '#3dff8a' : '#7ee8ff', 3);
  ctx.restore();
  // 指針
  ctx.save(); ctx.translate(KNOB.x, KNOB.y); ctx.rotate(ang);
  ctx.fillStyle = '#ff2e88';
  ctx.beginPath(); ctx.moveTo(-4.5, -KNOB.r + 16); ctx.lineTo(4.5, -KNOB.r + 16); ctx.lineTo(0, -KNOB.r + 4); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = '900 19px Arial,sans-serif'; ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(String(power), KNOB.x, KNOB.y - 3);
  ctx.font = '700 9px "Noto Sans TC",sans-serif'; ctx.fillStyle = 'rgba(200,220,240,0.75)';
  ctx.fillText('力 道', KNOB.x, KNOB.y + 14);
}
function draw(t){
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  if (staticDirty || !staticLayer) buildStatic();
  const danger = balls.some(b => b.state === 'disc' && Math.hypot(b.x - DISC.x, b.y - DISC.y) < 46);
  ctx.save();
  if (shake > 0){ ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); shake *= 0.88; if (shake < 0.3) shake = 0; }
  ctx.drawImage(staticLayer, 0, 0, CW, CH);
  drawLCD();
  // 窗內動態層
  ctx.save(); windowPath(ctx); ctx.clip();
  drawWindmills(t);
  for (const b of balls) if (b.state === 'rail') drawBallAt(px(b.x), py(b.y), b.r * PS + 0.8);
  drawDisc(t);
  for (const sp of sparks){ ctx.globalAlpha = Math.max(0, sp.life * 3); circle2(ctx, px(sp.x), py(sp.y), 1.7, '#ffe9a3'); }
  ctx.globalAlpha = 1;
  for (const b of balls) if (b.state !== 'disc' && b.state !== 'rail' && !(b.state === 'drain' && b.fromDisc)) drawBallAt(px(b.x), py(b.y), b.r * PS + 0.8);
  drawDiscBalls();
  ctx.restore();
  // 玻璃反光
  ctx.save(); windowPath(ctx); ctx.clip();
  const gl = ctx.createLinearGradient(80, 60, 430, 700);
  gl.addColorStop(0, 'rgba(255,255,255,0.20)'); gl.addColorStop(0.28, 'rgba(255,255,255,0.03)');
  gl.addColorStop(0.46, 'rgba(255,255,255,0.13)'); gl.addColorStop(0.62, 'rgba(255,255,255,0)');
  ctx.fillStyle = gl; ctx.fillRect(40, 40, 400, 690);
  ctx.beginPath(); ctx.arc(240, 244, 176, Math.PI * 1.08, Math.PI * 1.62);
  ctx.strokeStyle = 'rgba(255,255,255,0.4)'; ctx.lineWidth = 5; ctx.stroke();
  ctx.restore();
  drawLEDs(t, danger);
  drawTrayAndKnob(t);
  // 中獎洪流珠（落在操作台/托盤）
  for (const f of flood) drawBallAt(f.x, f.y, f.r);
  ctx.restore();
  if (timeScale < 0.9){
    const v = ctx.createRadialGradient(234, 568, 80, 234, 568, 460);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(24,0,10,0.55)');
    ctx.fillStyle = v; ctx.fillRect(0, 0, CW, CH);
  }
}
/* 旋鈕互動：拖曳旋轉調力道，按住不動連發 */
(function knobInput(){
  let drag = null;
  const toLocal = e => {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width * CW, y: (e.clientY - r.top) / r.height * CH };
  };
  canvas.addEventListener('pointerdown', e => {
    const p = toLocal(e);
    if (Math.hypot(p.x - KNOB.x, p.y - KNOB.y) < KNOB.r + 18){
      e.preventDefault(); audio();
      drag = { t0: performance.now(), moved: 0, lastY: p.y };
      canvas.setPointerCapture(e.pointerId);
    }
  });
  canvas.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = toLocal(e);
    const dx = p.x - KNOB.x, dy = p.y - KNOB.y;
    if (Math.hypot(dx, dy) > 14){
      let deg = Math.atan2(dx, -dy) * 180 / Math.PI; // 0=正上，順時針為正
      deg = Math.max(-135, Math.min(135, deg));
      const np = Math.round((deg + 135) / 270 * 100);
      if (Math.abs(np - power) > 0){ drag.moved += Math.abs(np - power); power = np; }
    }
    if (drag.moved > 2) firing = false;
  });
  const holdCheck = setInterval(() => {
    if (drag && drag.moved <= 2 && performance.now() - drag.t0 > 280 && !firing){ firing = true; fireCd = 0; }
  }, 60);
  const end = () => { if (drag){ drag = null; firing = false; } };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
})();
window.__J = { state: () => S, balls: () => balls, fire, demo(){
  const spots = [[120,180],[210,150],[300,210],[170,300],[250,280],[192,430],[150,500],[240,470],[192,540],[205,495]];
  for (const [x, y] of spots){ const b = newBall(66, Math.random); b.x = x; b.y = y; b.state = y > 400 ? 'disc' : 'forest'; b.vx = 40; b.vy = 60; balls.push(b); }
} };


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
      else if (e.type === 'hole'){ sfx.hole(e.layer); if (e.ball) e.ball.holeAt = env.time; sinkAnims.push({ x: e.hx, y: e.hy, t0: env.time }); toast(e.layer === 1 ? '通過第一層！' : e.layer === 2 ? '通過第二層！' : '進入最內層！'); vibrate(70); }
      else if (e.type === 'bridge'){ toast('珠子從洞口邊滑過去了……'); }
      else if (e.type === 'flipper'){ sfx.flipper(); toast('撥片把珠子彈開了！'); shake = Math.max(shake, 4); }
      else if (e.type === 'win'){ sinkAnims.push({ x: DISC.x, y: DISC.y, t0: env.time, win: true }); onWin(); }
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
    if (f.y > 806){ f.y = 806; f.vy *= -0.45; f.vx *= 0.8; } if (f.x < 26){ f.x = 26; f.vx *= -0.6; } if (f.x > 454){ f.x = 454; f.vx *= -0.6; } }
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
  modal('地下賭場・沼澤', '你走進地下賭場，中央立著一台巨大的柏青哥，招牌只有一個字：「沼」。\n\n每顆鋼珠 ¥4,000，是普通機台的一千倍。歷來輸家留下的珠全部累積在珠倉，獎池已經 ¥7 億。\n\n只要珠子穿過釘林、通過三層圓盤、進入中央的紅色中獎洞——全部都是你的。\n\n你有 ¥800,000 和 50 顆珠。先買珠，或拖曳右下旋鈕調力道、按住中央粉紅按鈕發射。\n力道約 63–70 最好。',
    [{ label: '坐下，開始', fn(){ audio(); } }]);
}
requestAnimationFrame(frame);
}
