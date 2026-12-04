// Made-up readings for the sources Glyx itself provides (docs/sdk-kit.md §4), so a widget built on
// them can be seen in the dev server and run in mock-host tests: `aiUsage` (svc/ai_usage) and
// `keys` (svc/keys.rs), in the shapes of AiUsageSnapshot and KeysSnapshot (sdk/glyx-sdk.d.ts).
// Not real numbers: the same every load for the same hour, from a hash of the time, with a working
// day's shape (busier from 9 to 18, quieter at weekends). Pure: no DOM, no Node API.

const DAY = 86400;

/** A number in [0, 1) from `n`: the same every time for the same `n`. */
function noise(n) {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** Local time minus UTC in seconds, from `tzOffsetMinutes` as Date.getTimezoneOffset gives it. */
const localOf = (args) => -(Number(args?.tzOffsetMinutes) || 0) * 60;
/** The local midnight of `t` (epoch seconds), `back` days before. */
const midnightOf = (t, local, back = 0) => Math.floor((t + local) / DAY) * DAY - local - back * DAY;

/** How busy hour `h` of a weekday `wd` (0 Sunday) is, 0 to 1. */
function busy(h, wd) {
  const day = h >= 9 && h < 12 ? 1 : h >= 13 && h < 18 ? 0.9 : h >= 20 && h < 23 ? 0.45 : h >= 7 && h < 9 ? 0.3 : h === 12 ? 0.35 : 0.03;
  return day * (wd === 0 || wd === 6 ? 0.25 : 1);
}

/** The tokens of a day starting at `start`: input, output, cache write, cache read. */
function dayTokens(start, local, seed) {
  const wd = new Date((start + local) * 1000).getUTCDay();
  const r = noise(Math.floor(start / DAY) * 7 + seed);
  const scale = wd === 0 || wd === 6 ? 0.15 : 0.6 + r;
  if (r < 0.08) return { input: 0, output: 0, cacheWrite: 0, cacheRead: 0 };
  const input = Math.round(18000 * scale);
  const output = Math.round(210000 * scale * (0.7 + noise(start + seed) * 0.6));
  const cacheWrite = Math.round(1.4e6 * scale);
  return { input, output, cacheWrite, cacheRead: Math.round(cacheWrite * 14) };
}

function provider(id, now, local, seed, windows, plan) {
  const day = (start) => {
    const t = dayTokens(start, local, seed);
    return { start, inputTokens: t.input, outputTokens: t.output, cacheWriteTokens: t.cacheWrite, cacheReadTokens: t.cacheRead, freshTokens: t.input + t.output + t.cacheWrite };
  };
  const today = midnightOf(now, local);
  // Today so far: the share of the day passed.
  const part = Math.min(1, (now - today) / DAY + 0.15);
  const days = Array.from({ length: 35 }, (_, i) => day(today - (34 - i) * DAY));
  const last = days[34];
  for (const k of ["inputTokens", "outputTokens", "cacheWriteTokens", "cacheReadTokens", "freshTokens"]) last[k] = Math.round(last[k] * part);
  const { start, ...t } = last;
  return { id, available: true, plan, windows, today: t, days };
}

/** An AiUsageSnapshot of the providers `providers` (the plugin's `ai.usage` permission). */
export function aiUsageSample(args, providers, nowMs = Date.now()) {
  const now = Math.floor(nowMs / 1000);
  const local = localOf(args);
  const win = (kind, usedPct, resetsIn) => ({ kind, usedPct, resetsAt: now + resetsIn, source: "server", asOf: now - 40 });
  const out = [];
  if (providers.includes("claude")) out.push(provider("claude", now, local, 1, [win("5h", 42, 6120), win("7d", 63, 2 * DAY + 7 * 3600)], "Max"));
  if (providers.includes("codex")) out.push(provider("codex", now, local, 2, [win("5h", 18, 9000), win("7d", 34, 4 * DAY + 3 * 3600)], "plus"));
  return { generatedAt: now, providers: out, claudeAccount: "signedIn", claudeApiError: null, codexApiError: null, claudeCheckedAt: now - 40, codexCheckedAt: now - 40 };
}

/** A KeysSnapshot: quarters since `since`, days since `daysSince`, counting since some 400 days ago. */
export function keysSample(args, nowMs = Date.now()) {
  const now = Math.floor(nowMs / 1000);
  const local = localOf(args);
  const first = midnightOf(now, local, 400) + 9 * 3600;
  const quarter = (t) => {
    if (t < first || t > now) return 0;
    const d = new Date((t + local) * 1000);
    const b = busy(d.getUTCHours(), d.getUTCDay());
    const r = noise(Math.floor(t / 900));
    return r > b + 0.05 ? 0 : Math.round(b * 520 * (0.4 + r));
  };
  const slotsFrom = (since, f) => {
    const out = [];
    for (let t = Math.max(first, Math.floor(since / 900) * 900); t <= now; t += 900) {
      const n = f(quarter(t));
      if (n) out.push([t, n]);
    }
    return out;
  };
  const daysFrom = (since, f) => {
    if (since == null) return null;
    const out = [];
    for (let d = midnightOf(Math.max(since, first), local); d <= now; d += DAY) {
      let n = 0;
      // Every quarter of the day: as the host sums its counts.
      for (let t = d; t < d + DAY && t <= now; t += 900) n += f(quarter(t));
      if (n) out.push([d, n]);
    }
    return out;
  };
  const words = (n) => Math.round(n / 5.6);
  const keys = (n) => n;
  const minutes = Array.from({ length: 60 }, (_, i) => (i > 52 ? Math.round(noise(now / 60 - i) * 240) : 0));
  const since = Number(args?.since) || midnightOf(now, local, 1);
  const daysSince = args?.daysSince == null ? null : Number(args.daysSince);
  const slots = slotsFrom(since, keys);
  return {
    counting: true, error: null, since: first, slotSecs: 900,
    total: slots.reduce((a, [, n]) => a + n, 0), slots, days: daysFrom(daysSince, keys), minutes, lastMinute: minutes.slice(-1)[0],
    words: { total: slots.reduce((a, [, n]) => a + words(n), 0), since: first, slots: slotsFrom(since, words), days: daysFrom(daysSince, words), minutes: minutes.map(words), lastMinute: words(minutes.slice(-1)[0]) },
    now,
  };
}
