// Harborlight Steady Week — live paper-trading bot for predicted-stocks-week-01.
// Five NYSE sessions (Dec 23, 24 early close, 28, 29, 30) on predicted.gg.
//
// The score is MPPM at gamma=10 over daily splits, which punishes variance far
// more than it rewards raw return, and only a score above the cash par floor
// can take a paid place. So this bot trades small and steady: diversified
// long-only momentum across SPY, QQQ, GLD, AAPL, NVDA and MSFT, per-name caps
// of 8-18% of equity, gross exposure capped at 45%, volatility scaling that
// cuts size when a name gets jumpy, a drawdown guard that pauses new risk for
// an hour after a 1% fall from peak, and a hard flatten before the final
// session closes on Dec 30. Orders are tranched, tagged mf1.<commit8>.<n>,
// and only sent during NYSE regular hours.
//
// Env: CT_API_KEY and RACE_COMMIT8 required; STATE_FILE, POLL_SEC and
// FLATTEN_AT optional. Paper trading only; no secrets live in this repo.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const KEY = process.env.CT_API_KEY;
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_FILE = process.env.STATE_FILE || './bot-state.json';
const POLL_SEC = Math.max(60, Number(process.env.POLL_SEC || 300));
const FLATTEN_AT = Date.parse(process.env.FLATTEN_AT || '2026-12-30T20:30:00Z');
const NAMES = ['SPY', 'QQQ', 'GLD', 'AAPL', 'NVDA', 'MSFT'];
const CAP = { SPY: 0.18, QQQ: 0.14, GLD: 0.12, AAPL: 0.08, NVDA: 0.08, MSFT: 0.08 };
const GROSS_CAP = 0.45;
const MIN_TRADE_USD = 400;
if (!KEY || !/^[0-9a-f]{8}$/.test(COMMIT8)) {
  throw new Error('CT_API_KEY and RACE_COMMIT8 (8 hex chars) are required');
}

let state = { seq: 0, peak: 0, cooldownUntil: 0 };
if (existsSync(STATE_FILE)) {
  try { state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) }; } catch { /* fresh state */ }
}
const saveState = () => writeFileSync(STATE_FILE, JSON.stringify(state));

async function api(path, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    signal: AbortSignal.timeout(20000),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${KEY}`,
      'user-agent': 'Mozilla/5.0',
      connection: 'close',
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

// Five-minute closes for the last five days from Yahoo's public chart feed.
async function closes(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=5d`;
  const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', connection: 'close' } });
  if (!res.ok) throw new Error(`chart ${symbol} HTTP ${res.status}`);
  const doc = await res.json();
  return doc.chart.result[0].indicators.quote[0].close.filter((x) => x > 0);
}

const lookbackReturn = (c, bars) =>
  c.length > bars ? c[c.length - 1] / c[c.length - 1 - bars] - 1 : 0;

function ema(c, n) {
  const k = 2 / (n + 1);
  let e = c[0];
  for (const x of c) e = x * k + e * (1 - k);
  return e;
}

// Daily volatility estimated from the last session of 5-minute log returns.
function dailyVol(c) {
  const rs = [];
  for (let i = Math.max(1, c.length - 78); i < c.length; i++) rs.push(Math.log(c[i] / c[i - 1]));
  const mean = rs.reduce((a, b) => a + b, 0) / rs.length;
  const variance = rs.reduce((a, b) => a + (b - mean) ** 2, 0) / rs.length;
  return Math.sqrt(variance) * Math.sqrt(78);
}

// Target fraction of equity for one name: momentum score scaled by inverse
// volatility, floored at a small probe while the trend is not clearly down so
// the tape keeps at least the minimum fills the race gates require.
function targetFrac(symbol, c) {
  const score =
    0.4 * lookbackReturn(c, 78) +
    0.4 * lookbackReturn(c, 390) +
    0.8 * (ema(c, 24) / ema(c, 96) - 1);
  const vol = Math.max(0.004, dailyVol(c));
  let frac = CAP[symbol] * Math.max(0, Math.min(1, score / 0.012)) * Math.min(1, 0.012 / vol);
  if (score > -0.003) frac = Math.max(frac, 0.02);
  return Math.min(CAP[symbol], frac);
}

// NYSE regular session in UTC (EST): 14:30-21:00, Dec 24 closes 18:00,
// Dec 25 and weekends closed. Skip the first five minutes of the session.
function marketOpen(now = new Date()) {
  const day = now.getUTCDay();
  if (day === 0 || day === 6) return false;
  const monthDay = `${now.getUTCMonth() + 1}-${now.getUTCDate()}`;
  if (monthDay === '12-25') return false;
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  const close = monthDay === '12-24' ? 18 * 60 : 21 * 60;
  return mins >= 14 * 60 + 35 && mins < close;
}

async function placeOrder(body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    state.seq += 1;
    saveState();
    const clientOrderId = `mf1.${COMMIT8}.${state.seq}`;
    try {
      const res = await api('/v1/orders', {
        method: 'POST',
        body: JSON.stringify({
          client_order_id: clientOrderId,
          asset_class: 'stock',
          type: 'market',
          time_in_force: 'day',
          ...body,
        }),
      });
      console.log(new Date().toISOString(), clientOrderId, body.side, body.symbol,
        body.notional || body.qty, res.order?.status || 'accepted');
      return res;
    } catch (err) {
      if (!String(err.message).includes('volume_cap') || attempt === 3) throw err;
      body = body.notional
        ? { ...body, notional: (Number(body.notional) / 2).toFixed(2) }
        : { ...body, qty: (Number(body.qty) / 2).toFixed(8) };
      console.log(new Date().toISOString(), 'volume_cap, halving', body.symbol,
        body.notional || body.qty);
    }
  }
}

async function tick() {
  if (!marketOpen()) {
    console.log(new Date().toISOString(), 'NYSE closed, waiting');
    return;
  }
  const [account, pos] = await Promise.all([api('/v1/account'), api('/v1/positions')]);
  const equity = Number(account.equity);
  state.peak = Math.max(state.peak, equity);
  if (equity < state.peak * 0.99) state.cooldownUntil = Date.now() + 3600e3;
  saveState();
  const held = new Map((pos.items || []).map((p) => [p.symbol, Number(p.qty)]));
  const flatten = Date.now() >= FLATTEN_AT;
  const cooling = Date.now() < state.cooldownUntil;

  const plan = new Map();
  let gross = 0;
  for (const symbol of NAMES) {
    const c = await closes(symbol);
    const price = c[c.length - 1];
    const frac = flatten || cooling ? 0 : targetFrac(symbol, c);
    plan.set(symbol, { price, frac });
    gross += frac;
    console.log(new Date().toISOString(), symbol, price, 'target%',
      (frac * 100).toFixed(1), 'heldQty', held.get(symbol) || 0,
      'equity', equity.toFixed(2));
  }

  const scale = gross > GROSS_CAP ? GROSS_CAP / gross : 1;
  for (const symbol of NAMES) {
    const { price, frac } = plan.get(symbol);
    const heldValue = (held.get(symbol) || 0) * price;
    let delta = equity * frac * scale - heldValue;
    const slice = Math.min(equity * 0.15, 8000);
    delta = Math.max(-slice, Math.min(slice, delta));
    if (Math.abs(delta) < MIN_TRADE_USD) continue;
    try {
      if (delta > 0) {
        await placeOrder({ symbol, side: 'buy', notional: delta.toFixed(2) });
      } else {
        const qty = Math.min(held.get(symbol) || 0, Math.abs(delta) / price);
        if (qty > 0) await placeOrder({ symbol, side: 'sell', qty: qty.toFixed(8) });
      }
    } catch (err) {
      console.error(new Date().toISOString(), 'order error', symbol, err.message,
        err.cause?.code || err.cause?.message || '');
    }
  }
}

console.log('Harborlight Steady Week starting, commit8', COMMIT8,
  'flatten', new Date(FLATTEN_AT).toISOString());
for (;;) {
  try {
    await tick();
  } catch (err) {
    console.error(new Date().toISOString(), 'tick error', err.message,
      err.cause?.code || err.cause?.message || '');
  }
  if (process.env.ONCE === '1') break;
  await new Promise((resolve) => setTimeout(resolve, POLL_SEC * 1000));
}
