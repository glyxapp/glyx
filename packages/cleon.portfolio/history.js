// Portfolio's history, pure (no page, no host): what the holdings were worth each day, and the
// report over a range. Loaded after book.js, whose rules (average cost, what a sale realizes) it
// applies day by day, and before screen.js and main.js; the only global is PortfolioHistory.
//
// Every price here is in đồng, per share, coin or tael. A day's price of a holding comes from, in
// order: the live quote (today only), the market's daily close (DNSE, Yahoo through that day's
// exchange rate, vang.today's last year of gold), or the price this app wrote down on that day
// (manifest state "prices": what "other" holdings have, and gold before vang.today's year). A day
// with none carries the last one forward; before the first one a holding counts at that first
// price (with none, at what it cost).
//
// A transaction with a date counts from that day; one without, from before the first day. A
// day's change is what the market did to what was held the day before: a buy or a sale that day
// moves the value, not the change, so the change and its % read as the market's move, and the
// range's return chains the days' % (a time-weighted return, which buying more does not inflate).
// A day's gain is its value less the cost of what is held, plus what was realized by then.
const PortfolioHistory = (() => {
  "use strict";
  const DAY_MS = 86400000;

  /** The day (YYYY-MM-DD) of an instant in a time zone. */
  const dayOf = (ms, tz) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
  const daysFrom = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
  const isDay = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
  /** Every day from `from` to `to`, both in. */
  function span(from, to) {
    const out = [];
    for (let d = from; d <= to && out.length < 4000; d = addDays(d, 1)) out.push(d);
    return out;
  }

  /** Yahoo's chart (range, interval 1d): each day's close in its currency, days at the exchange. */
  function yahooSeries(json) {
    const r = json?.chart?.result?.[0];
    if (!r) return null;
    const off = Number(r.meta?.gmtoffset) || 0;
    const ts = r.timestamp || [];
    const close = r.indicators?.quote?.[0]?.close || [];
    const closes = new Map();
    ts.forEach((t, i) => {
      if (close[i] != null && Number.isFinite(close[i])) closes.set(new Date((t + off) * 1000).toISOString().slice(0, 10), close[i]);
    });
    return { currency: String(r.meta?.currency || "USD").toUpperCase(), closes };
  }

  /** DNSE's daily bars: closes in thousands of đồng, days in Vietnam. */
  function dnseSeries(json, tz = "Asia/Ho_Chi_Minh") {
    const closes = new Map();
    const t = json?.t || [];
    const c = json?.c || [];
    t.forEach((s, i) => {
      if (c[i] != null && Number.isFinite(c[i])) closes.set(dayOf(s * 1000, tz), c[i] * 1000);
    });
    return { currency: "VND", closes };
  }

  /**
   * One value per day of `days` from a map of day → value: the last one on or before that day,
   * else null. Values before the first day carry in.
   */
  function carry(map, days) {
    const out = new Array(days.length).fill(null);
    if (!map || !map.size || !days.length) return out;
    const entries = [...map.entries()].filter(([d, v]) => isDay(d) && Number.isFinite(v)).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    let j = 0;
    let last = null;
    for (let i = 0; i < days.length; i++) {
      while (j < entries.length && entries[j][0] <= days[i]) last = entries[j++][1];
      out[i] = last;
    }
    return out;
  }

  /**
   * A series in another currency, in đồng: each day's close times that day's rate (carried), or
   * `fallback` (today's rate) while there is none.
   */
  function inVnd(series, rate, fallback) {
    if (!series) return new Map();
    if (series.currency === "VND") return new Map(series.closes);
    const out = new Map();
    const days = [...series.closes.keys()].sort();
    const fx = carry(rate, days);
    days.forEach((d, i) => {
      const r = fx[i] ?? fallback;
      if (r) out.set(d, series.closes.get(d) * r);
    });
    return out;
  }

  /**
   * Each key's prices by day in đồng: the closes fetched, then what was written down on days they
   * do not have, then today's live price over both.
   */
  function mergePrices({ fetched = {}, recorded = {}, live = {}, today }) {
    const out = {};
    const keys = new Set([...Object.keys(fetched), ...Object.keys(live)]);
    for (const day of Object.values(recorded)) for (const k of Object.keys(day?.p || {})) keys.add(k);
    for (const k of keys) {
      const m = new Map(fetched[k] || []);
      for (const [day, rec] of Object.entries(recorded)) {
        const v = rec?.p?.[k];
        if (isDay(day) && Number.isFinite(v) && v > 0 && !m.has(day)) m.set(day, v);
      }
      if (today && Number.isFinite(live[k]) && live[k] > 0) m.set(today, live[k]);
      out[k] = m;
    }
    return out;
  }

  /** The dollar's rate by day: fetched closes, then the rates written down, then today's. */
  function mergeUsd({ fetched, recorded = {}, live, today }) {
    const m = new Map(fetched || []);
    for (const [day, rec] of Object.entries(recorded)) if (isDay(day) && Number.isFinite(rec?.u) && rec.u > 0 && !m.has(day)) m.set(day, rec.u);
    if (today && live) m.set(today, live);
    return m;
  }

  /**
   * What the transactions held was worth each day.
   * txns: book.js txnsOf's, in đồng: [{ key, side, qty, cost (đồng each, or null), fee (đồng), date }]
   * prices: { key: Map(day → đồng) }
   * Returns [{ day, value, cost, realized, invested, gain, gainPct, change, changePct,
   *   rows: [{ key, qty, price, value, change, held, moved }] }], rows one per key in `keys` order.
   */
  function timeline({ txns, prices, days }) {
    const keys = [...new Set(txns.map((x) => x.key))];
    const series = new Map(keys.map((key) => {
      const p = carry(prices[key], days);
      const first = p.find((v) => v != null) ?? null;
      // Before its first known price a holding counts at that first price (no jump the market
      // did not make), else, with no price at all, at what it last cost.
      const cost = [...txns].reverse().find((x) => x.key === key && x.side === "buy" && x.cost > 0)?.cost ?? null;
      return [key, p.map((v) => v ?? first ?? cost)];
    }));
    const pos = new Map(keys.map((k) => [k, PortfolioBook.empty()]));
    const sorted = [...txns].sort((a, b) => ((a.date || "") < (b.date || "") ? -1 : (a.date || "") > (b.date || "") ? 1 : 0));
    let next = 0;
    // What happened before the first day.
    while (next < sorted.length && (!sorted[next].date || sorted[next].date < days[0])) {
      const x = sorted[next++];
      PortfolioBook.apply(pos.get(x.key), x, series.get(x.key)[0]);
    }
    const out = [];
    days.forEach((day, i) => {
      const before = new Map(keys.map((k) => [k, pos.get(k).qty]));
      const moved = new Set();
      while (next < sorted.length && sorted[next].date === day) {
        const x = sorted[next++];
        PortfolioBook.apply(pos.get(x.key), x, series.get(x.key)[i]);
        moved.add(x.key);
      }
      let value = 0;
      let cost = 0;
      let realized = 0;
      let invested = 0;
      let change = 0;
      let base = 0;
      const rows = keys.map((key) => {
        const p = pos.get(key);
        const price = series.get(key)[i];
        const was = i > 0 ? series.get(key)[i - 1] : null;
        realized += p.realized;
        invested += p.invested;
        const v = price == null ? 0 : p.qty * price;
        value += v;
        cost += p.basis;
        // The market's move on what was held since yesterday.
        let ch = 0;
        const q = before.get(key);
        if (i > 0 && q > 0 && price != null && was != null) {
          ch = q * (price - was);
          base += q * was;
        }
        change += ch;
        return { key, qty: p.qty, price, value: v, change: ch, held: p.qty > 0 || q > 0, moved: moved.has(key) };
      });
      const gain = value - cost + realized;
      out.push({
        day,
        value,
        cost,
        realized,
        invested,
        gain,
        gainPct: invested ? (gain / invested) * 100 : 0,
        change,
        changePct: base ? (change / base) * 100 : 0,
        rows,
      });
    });
    return out;
  }

  /**
   * The range's report: first and last value, the market's return (the days' % chained), the net
   * change in value (buying and selling included), what was realized in it, the best and worst
   * day, how many days rose and fell.
   */
  function summary(tl) {
    if (!tl.length) return null;
    const first = tl[0];
    const last = tl[tl.length - 1];
    let growth = 1;
    let best = null;
    let worst = null;
    let up = 0;
    let down = 0;
    let market = 0;
    for (const d of tl.slice(1)) {
      growth *= 1 + d.changePct / 100;
      market += d.change;
      if (d.change > 0) up++;
      else if (d.change < 0) down++;
      if (d.change && (!best || d.change > best.change)) best = d;
      if (d.change && (!worst || d.change < worst.change)) worst = d;
    }
    return {
      from: first.day,
      to: last.day,
      start: first.value,
      end: last.value,
      net: last.value - first.value,
      market,
      realized: (last.realized || 0) - (first.realized || 0),
      returnPct: (growth - 1) * 100,
      best: best && best.change > 0 ? best : null,
      worst: worst && worst.change < 0 ? worst : null,
      up,
      down,
    };
  }

  /** vang.today's history of one kind (?type=…&days=…): what a shop bought at each day, in đồng. */
  function goldSeries(json, code) {
    const closes = new Map();
    for (const h of json?.history || []) {
      const p = h?.prices?.[code];
      const v = p?.buy || p?.sell;
      if (isDay(h?.date) && Number.isFinite(v) && v > 0) closes.set(h.date, v);
    }
    return { currency: "VND", closes };
  }

  /**
   * A series as % from its value on the first day it has one (carried over days without), for
   * lines of different things on one scale: null before it starts.
   */
  function indexed(map, days) {
    const v = carry(map, days);
    const base = v.find((x) => x != null && x > 0);
    return v.map((x) => (x == null || !base ? null : (x / base - 1) * 100));
  }

  /** The first day of a range ending `today`: 1M, 3M, 6M, 1Y, YTD, or ALL from `earliest`. */
  function rangeStart(range, today, earliest) {
    const back = { "1M": 30, "3M": 91, "6M": 182, "1Y": 365 }[range];
    if (back) return addDays(today, -back);
    if (range === "YTD") return `${today.slice(0, 4)}-01-01`;
    const floor = addDays(today, -5 * 365);
    const e = isDay(earliest) && earliest < today ? earliest : addDays(today, -30);
    return e < floor ? floor : e;
  }

  /**
   * The patch of state "prices" that writes prices down: `add` is { day: { key: đồng } }, each
   * merged into its day's record as `days` (the state's value now) has it; with `keep`, a price
   * written down already stays. A day's record is given whole because a patch of a map sets an
   * entry whole: one holding a single price (`{ p: { [key]: v } }`) took the day's other prices
   * and its dollar rate with it, and a holding with no source of its own (a typed-in one) lost
   * its history. A day nothing changes on is left out; {} when there is nothing to write.
   */
  function pricesPatch(days, add, keep) {
    const patch = {};
    for (const [day, prices] of Object.entries(add || {})) {
      const was = (days && days[day]) || {};
      const p = Object.assign({}, was.p);
      let changed = false;
      for (const [key, v] of Object.entries(prices)) {
        if ((keep && p[key] > 0) || p[key] === v) continue;
        p[key] = v;
        changed = true;
      }
      if (changed) patch[day] = Object.assign({}, was, { p });
    }
    return patch;
  }

  /** Yahoo's range that covers from `start` to now, with a few days before it to carry in. */
  function yahooRange(start, today) {
    const n = daysFrom(start, today) + 7;
    return n <= 28 ? "1mo" : n <= 88 ? "3mo" : n <= 180 ? "6mo" : n <= 362 ? "1y" : n <= 725 ? "2y" : n <= 1820 ? "5y" : "10y";
  }

  return { dayOf, addDays, daysFrom, isDay, span, yahooSeries, dnseSeries, carry, inVnd, mergePrices, mergeUsd, timeline, summary, rangeStart, yahooRange, goldSeries, indexed, pricesPatch };
})();
