// Pump.fun 6H paper sprint bot — second-wave breadth strategy.
// Idea: most launches die instantly; the survivors show a broad second wave of
// many distinct small buyers while the price is still close to launch. We only
// join that wave (never chase a vertical), size small against real reserves,
// take profit into strength, cut losers fast, and run tiny guardrail probes
// late so the 20-coin round-trip minimum is met even in a quiet window.
// Deterministic: no clock, no randomness, sorted candidate selection.

type AnyObj = Record<string, any>;

const LAMPORTS = 1_000_000_000n;

// --- strategy constants (v1) ---
const MIN_BUYERS = 40;          // distinct buyers before we join
const MAX_AGE_SLOTS = 75;      // second wave must still be young
const MAX_RUNUP = 1.7;          // price vs launch; above this we are chasing
const MIN_RUNUP = 1.08;         // some lift, not a dead flatline
const MIN_REAL_SOL = 6.0;       // real SOL reserve floor for main entries
const MIN_BUY_SHARE = 0.75;     // buy volume share of total volume
const STAKE_SOL = 0.12;         // main entry size
const TAKE_PROFIT = 1.18;       // take the pop before the dump
const STOP_LOSS = 0.94;         // cut at -6%
const TRAIL_ARM = 1.10;         // trailing stop arms at +10%
const TRAIL_GIVEBACK = 0.93;    // sell if value falls to 93% of peak
const MAX_HOLD_SLOTS = 80;
const PROBE_AFTER_SLOTS = 6000; // guardrail probes start here
const PROBE_SOL = 0.011;
const PROBE_HOLD_SLOTS = 15;
const TARGET_ROUND_TRIPS = 24;  // guardrail is 20; keep a buffer
const MAX_POSITIONS = 5;

interface MintInfo {
  createdSlot: number | null;
  firstSeenSlot: number;
  launchPrice: number;
  price: number;
  realSol: number;
  buyers: Set<string>;
  buyVol: number;
  sellVol: number;
  trades: number;
  lastTradeSlot: number;
  complete: boolean;
  virtualQuote: bigint;
  virtualToken: bigint;
}

interface HeldInfo {
  entrySlot: number;
  peakRatio: number;
  probe: boolean;
}

const mints = new Map<string, MintInfo>();
const held = new Map<string, HeldInfo>();
const everBought = new Set<string>();
const pendingBuy = new Set<string>();
const pendingSell = new Set<string>();
const soldMints = new Set<string>();
let firstSlot: number | null = null;
let orderSeq = 0;
let cashLamports = 10n * LAMPORTS;

function priceOf(vq: bigint, vt: bigint): number {
  if (vt === 0n) return 0;
  return Number(vq) / Number(vt);
}

function infoFor(mint: string, slot: number): MintInfo {
  let m = mints.get(mint);
  if (!m) {
    m = {
      createdSlot: null, firstSeenSlot: slot, launchPrice: 0, price: 0,
      realSol: 0, buyers: new Set(), buyVol: 0, sellVol: 0, trades: 0,
      lastTradeSlot: slot, complete: false, virtualQuote: 0n, virtualToken: 0n,
    };
    mints.set(mint, m);
  }
  return m;
}

function applyEvent(e: AnyObj, slot: number): void {
  const m = infoFor(e.mint, slot);
  if (e.event === 'CreateEvent') {
    m.createdSlot = e.slot;
    m.virtualQuote = BigInt(e.virtual_quote_reserves);
    m.virtualToken = BigInt(e.virtual_token_reserves);
    m.launchPrice = priceOf(m.virtualQuote, m.virtualToken);
    m.price = m.launchPrice;
    m.realSol = 0;
  } else if (e.event === 'TradeEvent') {
    m.virtualQuote = BigInt(e.virtual_quote_reserves);
    m.virtualToken = BigInt(e.virtual_token_reserves);
    m.price = priceOf(m.virtualQuote, m.virtualToken);
    if (m.launchPrice === 0) m.launchPrice = m.price;
    m.realSol = Number(BigInt(e.real_quote_reserves)) / 1e9;
    const sol = Number(BigInt(e.quote_amount ?? e.sol_amount ?? '0')) / 1e9;
    if (e.is_buy) { m.buyers.add(e.user); m.buyVol += sol; }
    else { m.sellVol += sol; }
    m.trades += 1;
    m.lastTradeSlot = e.slot;
  } else if (e.event === 'CompleteEvent') {
    m.complete = true;
  }
}

function applyMark(mk: AnyObj, slot: number): void {
  const m = infoFor(mk.mint, slot);
  if (mk.slot < m.lastTradeSlot && m.trades > 0) return;
  m.virtualQuote = BigInt(mk.virtual_quote_reserves);
  m.virtualToken = BigInt(mk.virtual_token_reserves);
  m.price = priceOf(m.virtualQuote, m.virtualToken);
  if (m.launchPrice === 0) m.launchPrice = m.price;
  m.realSol = Number(BigInt(mk.real_quote_reserves)) / 1e9;
}

function nextId(): string { orderSeq += 1; return `o${orderSeq}`; }

function decide(batch: AnyObj): AnyObj[] {
  const slot: number = batch.slot;
  if (firstSlot === null) firstSlot = slot;
  for (const f of batch.fills ?? []) {
    if (f.side === 'buy') pendingBuy.delete(f.mint);
    if (f.side === 'sell') {
      pendingSell.delete(f.mint);
      if (f.status === 'filled') soldMints.add(f.mint);
    }
  }
  cashLamports = BigInt(batch.account?.cash_lamports ?? cashLamports.toString());
  const positions: AnyObj[] = batch.account?.positions ?? [];
  const posByMint = new Map<string, AnyObj>();
  for (const p of positions) if (BigInt(p.token_amount) > 0n) posByMint.set(p.mint, p);
  for (const mint of [...held.keys()]) if (!posByMint.has(mint)) held.delete(mint);
  for (const mk of batch.marks ?? []) applyMark(mk, slot);
  for (const e of batch.events ?? []) applyEvent(e, slot);

  const orders: AnyObj[] = [];

  // --- exits first ---
  for (const [mint, pos] of posByMint) {
    const m = mints.get(mint);
    if (!m || m.complete || pendingSell.has(mint)) continue;
    let h = held.get(mint);
    if (!h) { h = { entrySlot: slot, peakRatio: 1, probe: false }; held.set(mint, h); }
    const tokens = BigInt(pos.token_amount);
    const cost = BigInt(pos.cost_lamports);
    if (cost === 0n || m.virtualToken === 0n) continue;
    // spot value with a haircut for curve impact + fees on the way out
    const value = Number(tokens * m.virtualQuote / m.virtualToken) * 0.975;
    const ratio = value / Number(cost);
    if (ratio > h.peakRatio) h.peakRatio = ratio;
    const age = slot - h.entrySlot;
    let sell = false;
    if (h.probe) {
      if (age >= PROBE_HOLD_SLOTS || ratio >= 1.12 || ratio <= 0.92) sell = true;
    } else {
      if (ratio >= TAKE_PROFIT) sell = true;
      else if (ratio <= STOP_LOSS) sell = true;
      else if (h.peakRatio >= TRAIL_ARM && ratio <= h.peakRatio * TRAIL_GIVEBACK) sell = true;
      else if (age >= MAX_HOLD_SLOTS) sell = true;
      else if (age >= 60 && ratio < 1.0 && slot - m.lastTradeSlot > 30) sell = true; // stalled
    }
    if (sell) {
      orders.push({ side: 'sell', client_id: nextId(), mint, token_amount: tokens.toString(), max_slippage_bps: 2000 });
      pendingSell.add(mint);
    }
  }

  // --- entries ---
  const committed = new Set<string>([...posByMint.keys(), ...pendingBuy]);
  let slotsFree = MAX_POSITIONS - committed.size;
  if (slotsFree > 0 && cashLamports > LAMPORTS / 2n) {
    interface Cand { mint: string; score: number; stake: bigint; probe: boolean }
    const cands: Cand[] = [];
    const elapsed = slot - (firstSlot ?? slot);
    const needProbes = elapsed > PROBE_AFTER_SLOTS &&
      soldMints.size + posByMint.size < TARGET_ROUND_TRIPS;
    for (const [mint, m] of mints) {
      if (m.complete || committed.has(mint) || everBought.has(mint)) continue;
      if (m.price === 0 || m.launchPrice === 0) continue;
      const age = slot - (m.createdSlot ?? m.firstSeenSlot);
      const runup = m.price / m.launchPrice;
      const totalVol = m.buyVol + m.sellVol;
      const buyShare = totalVol > 0 ? m.buyVol / totalVol : 0;
      const maxBuySol = m.realSol * 0.0095; // 95bps of real reserve, under the 100bps cap
      const mainOk = m.buyers.size >= MIN_BUYERS && age <= MAX_AGE_SLOTS &&
        runup <= MAX_RUNUP && runup >= MIN_RUNUP && m.realSol >= MIN_REAL_SOL &&
        buyShare >= MIN_BUY_SHARE && slot - m.lastTradeSlot <= 12;
      if (mainOk) {
        const stakeSol = Math.min(STAKE_SOL, maxBuySol);
        if (stakeSol >= 0.012) {
          const score = m.buyers.size + buyShare * 40 - Math.abs(runup - 1.4) * 10;
          cands.push({ mint, score, stake: BigInt(Math.floor(stakeSol * 1e9)), probe: false });
        }
      } else if (needProbes && m.realSol >= 1.5 && age <= 900 &&
        m.buyers.size >= 8 && runup <= 3.0 && slot - m.lastTradeSlot <= 20) {
        const stakeSol = Math.min(PROBE_SOL, maxBuySol);
        if (stakeSol >= 0.0105) {
          cands.push({ mint, score: m.buyers.size - 1000, stake: BigInt(Math.floor(stakeSol * 1e9)), probe: true });
        }
      }
    }
    cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
    for (const c of cands) {
      if (slotsFree <= 0 || orders.length >= 16) break;
      if (c.stake > cashLamports / 4n) continue;
      console.error(`BUY slot=${slot} probe=${c.probe} stake=${c.stake} score=${c.score.toFixed(1)}`);
      orders.push({ side: 'buy', client_id: nextId(), mint: c.mint, quote_lamports: c.stake.toString(), max_slippage_bps: 1000 });
      pendingBuy.add(c.mint);
      everBought.add(c.mint);
      held.set(c.mint, { entrySlot: slot, peakRatio: 1, probe: c.probe });
      slotsFree -= 1;
    }
  }
  return orders.slice(0, 16);
}

// --- wire loop: one JSON line in, one reply line out per batch ---
let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk: string) => {
  buffer += chunk;
  let idx: number;
  while ((idx = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line) as AnyObj;
    if (msg.type === 'batch') {
      const orders = decide(msg);
      process.stdout.write(JSON.stringify({ type: 'reply', seq: msg.seq, orders }) + '\n');
    } else if (msg.type === 'hello') {
      cashLamports = BigInt(msg.capital?.lamports ?? cashLamports.toString());
    } else if (msg.type === 'done') {
      process.exit(0);
    }
  }
});
