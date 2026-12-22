// Portfolio's book, pure (no page, no host): the transactions (the option "holdings") as positions.
// Loaded before history.js, screen.js and main.js; the only global is PortfolioBook.
//
// A transaction is { symbol, source, side, qty, cost, fee, date, name, price }:
//   side "buy" (the default: a holding of an older version is a buy), "sell", "dividend" (cash:
//   qty × cost) or "bonus" (shares given: a buy at nothing).
//   cost: the price each of a buy or a sell, the cash each of a dividend, in the market's currency.
//   fee: the transaction's fee in all, in that currency.
//   price: an "other" holding's price now, typed in.
// The cost of what is held is the average cost: a sale takes its share of the cost out, and what
// it fetched above that (less its fee) is realized. A dividend is realized as it is paid. A buy
// without a cost counts at the price given for it then (`priceOf`), so it has no gain.
const PortfolioBook = (() => {
  "use strict";
  const SIDES = ["buy", "sell", "dividend", "bonus"];
  const symOf = (t) => String(t?.symbol || "").trim().toUpperCase().replace(/\.VN$/, "");
  const coinOf = (s) => (s.includes("-") ? s : `${s}-USD`);
  const keyOf = (t) => {
    const src = t?.source || "vn";
    return `${src}:${src === "crypto" ? coinOf(symOf(t)) : symOf(t)}`;
  };
  const sideOf = (t) => (SIDES.includes(t?.side) ? t.side : "buy");
  const num = (v) => (Number.isFinite(Number(v)) && v !== "" && v != null ? Number(v) : null);
  const dayOf = (t) => {
    const d = String(t?.date || "").trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
  };

  /**
   * The transactions that count, each with its place in the option (`at`), in the order they
   * happened: those without a date first (as listed), then by date (as listed on one day).
   */
  function txnsOf(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach((t, at) => {
      if (!t || !symOf(t) || !(num(t.qty) > 0)) return;
      out.push({ at, t, key: keyOf(t), side: sideOf(t), qty: num(t.qty), cost: num(t.cost), fee: num(t.fee) || 0, date: dayOf(t) });
    });
    return out.sort((a, b) => (a.date || "") < (b.date || "") ? -1 : (a.date || "") > (b.date || "") ? 1 : a.at - b.at);
  }

  /** A position's state before anything: nothing held, nothing realized. */
  const empty = () => ({ qty: 0, basis: 0, invested: 0, realized: 0, dividends: 0, fees: 0, missing: 0 });

  /**
   * One transaction applied to a position's state (in place). `price` is what one unit is worth
   * then, for a buy without a cost. Returns what it realized.
   */
  function apply(p, x, price) {
    const amount = (each) => x.qty * each;
    if (x.side === "buy" || x.side === "bonus") {
      const each = x.side === "bonus" ? 0 : x.cost ?? price;
      // Without a cost it counts at the price then, and has no gain to show.
      if (x.side === "buy" && x.cost == null) p.missing += x.qty;
      const cost = amount(each ?? 0) + x.fee;
      p.qty += x.qty;
      p.basis += cost;
      p.invested += cost;
      p.fees += x.fee;
      return 0;
    }
    if (x.side === "sell") {
      const q = Math.min(x.qty, p.qty);
      if (!(q > 0)) return 0;
      const avg = p.qty ? p.basis / p.qty : 0;
      const got = q * (x.cost ?? price ?? avg) - x.fee;
      const made = got - avg * q;
      p.basis -= avg * q;
      p.qty -= q;
      // All sold: what is left of it is the arithmetic's dust (by the size of the sale: of a
      // billion shares, more than of a fraction of a coin).
      if (p.qty < Math.max(1e-12, x.qty * 1e-12)) {
        p.qty = 0;
        p.basis = 0;
      }
      p.realized += made;
      p.fees += x.fee;
      return made;
    }
    // A cash dividend.
    const cash = amount(x.cost ?? 0) - x.fee;
    p.realized += cash;
    p.dividends += cash;
    p.fees += x.fee;
    return cash;
  }

  /**
   * The positions of a list of transactions, in the order each first appears: { key, symbol,
   * source, name, qty, basis, invested, realized, dividends, fees, missing, price (typed in),
   * txns }. `priceOf(key)` prices a buy without a cost; amounts are in the market's currency.
   */
  function positions(list, priceOf = () => null) {
    const txns = txnsOf(list);
    const by = new Map();
    const order = [];
    (Array.isArray(list) ? list : []).forEach((t) => {
      if (t && symOf(t) && !order.includes(keyOf(t))) order.push(keyOf(t));
    });
    for (const x of txns) {
      let p = by.get(x.key);
      if (!p) by.set(x.key, (p = { key: x.key, symbol: x.key.slice(x.key.indexOf(":") + 1), source: x.key.slice(0, x.key.indexOf(":")), name: "", price: null, txns: [], ...empty() }));
      apply(p, x, priceOf(x.key));
      p.txns.push(x);
      const name = String(x.t.name || "").trim();
      if (name && !p.name) p.name = name;
      // An "other" holding's price is the last one typed in.
      if (num(x.t.price) > 0) p.price = num(x.t.price);
    }
    return order.filter((k) => by.has(k)).map((k) => by.get(k));
  }

  /**
   * What was held of `item`'s symbol when it sells more than that (on its day, `list` being the
   * transactions with it among them); null when it sells no more than was held, or is no sale.
   * The book would sell only what there was, and say nothing.
   */
  function shortOf(list, item) {
    if (sideOf(item) !== "sell") return null;
    const key = keyOf(item);
    const upTo = txnsOf(list).filter((x) => x.key === key && (!item.date || !x.date || x.date <= item.date));
    const p = empty();
    let short = null;
    for (const x of upTo) {
      if (x.t === item && x.qty > p.qty + 1e-9) short = p.qty;
      apply(p, x, null);
    }
    return short;
  }

  return { SIDES, symOf, coinOf, keyOf, sideOf, txnsOf, empty, apply, positions, shortOf };
})();
