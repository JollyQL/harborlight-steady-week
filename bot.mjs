// Harborlight Steady Week — live paper-trading bot for predicted-stocks-week-01 (five NYSE sessions).
// Runs on the entrant's own machine against https://api.predicted.gg (paper only).
// Strategy: multi-horizon momentum across liquid US ETFs/names with volatility
// scaling, tranche execution, a drawdown guard, NYSE-hours-only trading and a
// hard flatten before the session close. MPPM(gamma=10) punishes variance, so
// gross exposure is capped and positions are long-only.
// Env: CT_API_KEY, RACE_COMMIT8 (required); STATE_FILE, POLL_SEC, FLATTEN_AT optional.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_FILE = process.env.STATE_FILE || './bot-state.json';
const POLL_SEC = Math.max(60, Number(process.env.POLL_SEC || 300));
const FLATTEN_AT = Date.parse(process.env.FLATTEN_AT || '2026-12-30T20:30:00Z');
const SYMBOLS = ['SPY', 'QQQ', 'GLD', 'AAPL', 'NVDA', 'MSFT'];
const CAP = { SPY: 0.18, QQQ: 0.14, GLD: 0.12, AAPL: 0.08, NVDA: 0.08, MSFT: 0.08 };
const GROSS_CAP = 0.45;
if (!KEY || !/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('CT_API_KEY and RACE_COMMIT8 (8 hex) required');

let state = { seq: 0, peak: 0, cooldownUntil: 0 };
if (existsSync(STATE_FILE)) { try { state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) }; } catch {} }
const save = () => writeFileSync(STATE_FILE, JSON.stringify(state));

async function api(path, init = {}) {
  const r = await fetch(API + path, { ...init, signal: AbortSignal.timeout(20000), headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${KEY}`, 'user-agent': 'Mozilla/5.0', connection: 'close' } });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${path}: ${t.slice(0, 300)}`);
  return JSON.parse(t);
}

// Yahoo public 5-minute chart, oldest first closes (nulls dropped).
async function closes(symbol) {
  const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=5d`, { headers: { 'user-agent': 'Mozilla/5.0', connection: 'close' } });
  if (!r.ok) throw new Error(`chart ${symbol} HTTP ${r.status}`);
  const doc = await r.json();
  const q = doc.chart.result[0].indicators.quote[0];
  return q.close.filter((x) => x > 0);
}

const ret = (c, bars) => (c.length > bars ? c[c.length - 1] / c[c.length - 1 - bars] - 1 : 0);
function ema(c, n) { const k = 2 / (n + 1); let e = c[0]; for (const x of c) e = x * k + e * (1 - k); return e; }
function volDaily(c) {
  const rs = []; for (let i = Math.max(1, c.length - 78); i < c.length; i++) rs.push(Math.log(c[i] / c[i - 1]));
  const m = rs.reduce((a, b) => a + b, 0) / rs.length;
  return Math.sqrt(rs.reduce((a, b) => a + (b - m) ** 2, 0) / rs.length) * Math.sqrt(78);
}

function targetFrac(symbol, c) {
  const score = 0.4 * ret(c, 78) + 0.4 * ret(c, 390) + 0.2 * (ema(c, 24) / ema(c, 96) - 1) * 4;
  const vol = Math.max(0.004, volDaily(c));
  let frac = CAP[symbol] * Math.max(0, Math.min(1, score / 0.012)) * Math.min(1, 0.012 / vol);
  if (score > -0.003) frac = Math.max(frac, 0.02); // small probe so the tape stays live
  return Math.min(CAP[symbol], frac);
}

function marketOpen(now = new Date()) {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return false;
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const md = `${now.getUTCMonth() + 1}-${now.getUTCDate()}`;
  if (md === '12-25') return false; // Christmas Day
  const close = md === '12-24' ? 18 * 60 : 21 * 60; // Dec 24 early close 1pm ET
  return mins >= 14 * 60 + 30 && mins < close; // NYSE regular session, EST
}

async function order(body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    state.seq += 1; save();
    const client_order_id = `mf1.${COMMIT8}.${state.seq}`;
    try {
      const res = await api('/v1/orders', { method: 'POST', body: JSON.stringify({ client_order_id, asset_class: 'stock', type: 'market', time_in_force: 'day', ...body }) });
      console.log(new Date().toISOString(), client_order_id, body.side, body.symbol, body.notional || body.qty, res.order?.status || 'accepted');
      return res;
    } catch (e) {
      if (!String(e.message).includes('volume_cap') || attempt === 3) throw e;
      if (body.notional) body = { ...body, notional: (Number(body.notional) / 2).toFixed(2) };
      else body = { ...body, qty: (Number(body.qty) / 2).toFixed(8) };
      console.log(new Date().toISOString(), 'volume_cap, halving', body.symbol, body.notional || body.qty);
    }
  }
}

async function tick() {
  if (!marketOpen()) { console.log(new Date().toISOString(), 'NYSE closed, waiting'); return; }
  const [account, pos] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
  const equity = Number(account.equity);
  state.peak = Math.max(state.peak, equity);
  if (equity < state.peak * 0.99) state.cooldownUntil = Date.now() + 3600e3;
  save();
  const positions = new Map((pos.items || []).map((p) => [p.symbol, Number(p.qty)]));
  const flatten = Date.now() >= FLATTEN_AT;
  const cooling = Date.now() < state.cooldownUntil;
  const targets = new Map();
  let gross = 0;
  for (const s of SYMBOLS) {
    const c = await closes(s);
    const price = c[c.length - 1];
    const frac = flatten || cooling ? 0 : targetFrac(s, c);
    targets.set(s, { price, frac });
    gross += frac;
    console.log(new Date().toISOString(), s, price, 'target%', (frac * 100).toFixed(1), 'heldQty', positions.get(s) || 0, 'equity', equity.toFixed(2));
  }
  const scale = gross > GROSS_CAP ? GROSS_CAP / gross : 1;
  for (const s of SYMBOLS) {
    const { price, frac } = targets.get(s);
    const held = (positions.get(s) || 0) * price;
    const want = equity * frac * scale;
    let delta = want - held;
    const slice = Math.min(equity * 0.15, 8000); // tranche + venue volume-cap guard
    delta = Math.max(-slice, Math.min(slice, delta));
    if (Math.abs(delta) < 400) continue;
    try {
    if (delta > 0) await order({ symbol: s, side: 'buy', notional: delta.toFixed(2) });
    else {
      const qty = Math.min(positions.get(s) || 0, Math.abs(delta) / price);
      if (qty > 0) await order({ symbol: s, side: 'sell', qty: qty.toFixed(8) });
    }
    } catch (e) { console.error(new Date().toISOString(), 'order error', s, e.message, e.cause?.code || e.cause?.message || ''); }
  }
}

console.log('Harborlight Steady Week starting, commit8', COMMIT8, 'flatten', new Date(FLATTEN_AT).toISOString());
for (;;) {
  try { await tick(); } catch (e) { console.error(new Date().toISOString(), 'tick error', e.message, e.cause?.code || e.cause?.message || ''); }
  if (process.env.ONCE === '1') break;
  await new Promise((r) => setTimeout(r, POLL_SEC * 1000));
}
