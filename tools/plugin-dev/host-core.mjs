// The host as a plugin page meets it, for building and testing a plugin without Glyx
// (docs/sdk-kit.md §4): it answers the SDK's calls (config, fetch, storage, state, tables,
// sources, toasts…) the way the shell and the host do, in memory. The real SDK runs against it:
// tools/plugin-dev/server.mjs puts it in a page next to the plugin's iframe, and mock-host.mjs
// runs a plugin in Node for its tests. Pure: no DOM, no Node API.
//
// Its rules for states and tables are the SDK's own (mergePatch, mapPatch, applyOps and the
// table section of sdk/glyx-sdk.js), taken from its source, so what is refused here is what Glyx
// refuses.

/** Takes from the SDK's source the functions the host's rules share with it. */
export function sdkRules(sdkSource) {
  const src = String(sdkSource).replace(/\r\n/g, "\n");
  const fn = (name) => {
    const m = src.match(new RegExp(`\\n  function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n  \\}\\n`));
    if (!m) throw new Error(`host-core: function ${name} not found in glyx-sdk.js`);
    return m[0];
  };
  const start = src.indexOf("  // ---- Tables (docs/data-tables.md)");
  const end = src.indexOf("  let rowSeq = 0;");
  if (start < 0 || end < 0) throw new Error("host-core: the tables section was not found in glyx-sdk.js");
  const body = [
    "const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));",
    "const isObject = (v) => v !== null && typeof v === \"object\" && !Array.isArray(v);",
    fn("mergePatch"), fn("mapPatch"), fn("applyOps"),
    src.slice(start, end),
    "return { mergePatch, mapPatch, applyOps, tablePut, tableQuery, tableRows, rowProblem };",
  ].join("\n");
  return new Function(body)();
}

import { aiUsageSample, keysSample } from "./samples.mjs";
import { fakeGit } from "./fake-git.mjs";

const copy = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const fail =(code, message) => Object.assign(new Error(message), { code });

/**
 * A host for one widget of `manifest`. `o`:
 * - `sdk`: the SDK's source (for its rules);
 * - `config`: the widget's options as glyx.yml would have them (defaults filled in from the manifest);
 * - `fetch(url, init)`: the network, giving { status, text, headers } (the dev server's proxy);
 * - `store`: { states, storage, cache } to start from, and kept in (a page saves it to localStorage);
 * - `send(event)`: an event to the page ({ event, data });
 * - `log(kind, what)`: what the page asked that only a person would see (a toast, a notification).
 * `answer(method, args)` resolves what Glyx would answer, or rejects as it would.
 */
export function devHost(manifest, o = {}) {
  const rules = sdkRules(o.sdk);
  const log = o.log || (() => {});
  const send = o.send || (() => {});
  const store = o.store || {};
  store.states ??= {};
  store.storage ??= {};
  store.cache ??= {};
  const sources = new Map();
  let lease = 0;
  const schema = manifest.config || {};
  const defaults = Object.fromEntries(Object.entries(schema).filter(([, s]) => s.default !== undefined).map(([k, s]) => [k, copy(s.default)]));
  let config = Object.assign({}, defaults, copy(o.config || {}));
  const decls = manifest.state || {};
  const permissions = manifest.permissions || {};
  const needLan = (scope) => {
    const lan = permissions.lan || [];
    if (!lan.length || (scope && !lan.includes(scope))) throw fail("PERMISSION_DENIED", `lan scope "${scope || "any"}" not declared`);
  };
  // LAPTOP-HOA is a Glyx computer (pairs, then messages); the others are LocalSend devices (text).
  const lanPaired = new Set();
  const lanPeers = () => [
    { id: "a1b2c3d4e5f60718", name: "Pixel 8 của An", model: "Pixel 8", kind: "mobile", glyx: false, paired: false, online: true, chat: "text", seen: Date.now() - 4000 },
    { id: "0f1e2d3c4b5a6978", name: "LAPTOP-HOA", model: "Glyx", kind: "desktop", glyx: true, paired: lanPaired.has("0f1e2d3c4b5a6978"), online: true, chat: lanPaired.has("0f1e2d3c4b5a6978") ? "messages" : "pair", seen: Date.now() - 60000 },
    { id: "99887766554433aa", name: "iPad", model: "iPad", kind: "mobile", glyx: false, paired: false, online: false, chat: "text", seen: Date.now() - 600000 },
  ];
  const lanInbox = [];
  let lanShare = null;
  const lanLog = [];
  let lanSeq = 0;
  // Others may send here: "open" unless the dev host is told otherwise (o.lanReceive); its user
  // answers lan.askReceive with While the app is open.
  let lanReceive = o.lanReceive || "open";
  // The revocable permissions the dev host's user turned off (none) and asked back (permissions.request).
  const REVOCABLE = { lan: () => permissions.lan || [], "net.lan": () => (permissions["net.lan"] ? ["*"] : []), clipboard: () => (permissions.clipboard ? ["*"] : []), media: () => (permissions.media ? ["*"] : []), keys: () => (permissions.keys ? ["*"] : []), commands: () => permissions.commands || [] };
  const lanEvent = (e) => lanLog.push(e);
  const lanTransfers = [
    { id: "t0", dir: "in", peer: "a1b2c3d4e5f60718", peerName: "Pixel 8 của An", state: "done", error: null, at: Date.now() - 3600000, size: 3_145_728, done: 3_145_728, files: [{ name: "IMG_2041.jpg", size: 3_145_728, done: 3_145_728, fileId: "r0" }] },
  ];
  // Unref'd: under Node (mock-host.mjs) a transfer still going keeps no test open.
  const later = (fn, ms) => setTimeout(fn, ms).unref?.();
  const lanStep = (t) => {
    later(() => { t.state = "sending"; lanEvent({ kind: "transfer", id: t.id }); }, 1500);
    for (let i = 1; i <= 5; i++) later(() => { if (t.state !== "sending") return; t.done = t.files[0].done = Math.round(t.size * i / 5); if (i === 5) t.state = "done"; lanEvent({ kind: "transfer", id: t.id }); }, 1500 + i * 600);
  };
  const needStorage = () => {
    if (!permissions.storage) throw fail("PERMISSION_DENIED", 'the "storage" permission is missing');
  };

  function decl(args) {
    const name = String(args?.name ?? "");
    const d = decls[name];
    if (!d) throw fail("UNDECLARED", `state "${name}" is not declared in manifest.json`);
    if (d.kind !== "cache" || d.scope === "plugin") needStorage();
    const key = args.key == null ? d.key || name : String(args.key);
    return { name, d, key, table: d.shape === "table" ? d.fields || {} : null, shape: d.shape === "table" ? "map" : d.shape || "value" };
  }
  const rec = (t) => (store.states[t.key] ??= { value: null, rev: 0, epoch: "dev", v: 1 });
  const loaded = (t) => {
    const r = rec(t);
    // A state each computer keeps its own of ("sync": "device"): the other computers' copies, as
    // a store to start from gives them (`devices`: [{ id, name, value }], docs/sync.md §11.2).
    const devices = t.d.sync === "device" ? { me: { id: "here", name: "THIS-PC" }, others: copy(r.devices || []) } : undefined;
    return { name: t.name, key: t.key, storageKey: t.key, shape: t.shape, version: t.d.version || 1, fields: t.table, value: copy(r.value), v: r.v, rev: r.rev, epoch: r.epoch, held: null, stamped: [], ...(devices ? { devices } : {}) };
  };
  /** A write applied: the revision goes up, and every page hears it (this one too, as in Glyx). */
  function write(t, next, frame) {
    const r = rec(t);
    // What is the user's is never cut, as in Glyx (svc/storage/write.rs): past `max` a write is
    // refused, unless it shrinks.
    const count = (v) => (Array.isArray(v) ? v.length : v && typeof v === "object" ? Object.keys(v).length : 0);
    if (t.d.kind === "user" && t.d.max && count(next) > t.d.max && count(next) > count(r.value)) {
      throw fail("QUOTA_EXCEEDED", `state "${t.name}" holds at most ${t.d.max} items`);
    }
    r.value = copy(next);
    r.rev++;
    send({ event: "state", data: { plugin: manifest.id, scope: t.d.scope, instance: o.instance || "dev-1", frame, name: t.name, key: t.key, rev: r.rev, epoch: r.epoch, v: r.v, value: copy(r.value) } });
    o.saved?.(store);
    return { rev: r.rev, epoch: r.epoch, value: copy(r.value) };
  }
  const tableOnly = (t, method) => {
    if (t.table && (method === "state.patch" || method === "state.ops")) throw fail("BAD_ARGS", `state "${t.name}" is a table: it is written with db.put and db.remove`);
  };
  const checkTable = (t, value) => {
    if (!t.table || value == null) return;
    for (const [id, row] of Object.entries(value)) {
      const why = rules.rowProblem(t.table, row || {});
      if (why) throw fail("BAD_ARGS", `row "${id}".${why}`);
    }
  };

  function sourceKey(args) {
    return JSON.stringify([args?.source ?? null, args?.key ?? null, args?.part ?? null]);
  }

  /** A reading of a source Glyx provides, made up (samples.mjs), as the permission allows. */
  function provided(from, args) {
    if (from === "keys") {
      if (!permissions.keys) throw fail("PERMISSION_DENIED", 'the "keys" permission is missing');
      return keysSample(args, o.now?.());
    }
    const providers = permissions["ai.usage"] || [];
    if (!providers.length) throw fail("PERMISSION_DENIED", 'the "ai.usage" permission is missing');
    return aiUsageSample(args, providers, o.now?.());
  }

  const answers = {
    config: () => copy(config),
    "config.secrets": () => ({}),
    "config.patch": (a) => {
      for (const [k, v] of Object.entries(a?.patch || {})) {
        if (schema[k]?.quick !== true) throw fail("PERMISSION_DENIED", `option "${k}" cannot be changed from the widget (it is not "quick")`);
        if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).some((x) => x.startsWith("$"))) {
          const list = Array.isArray(config[k]) ? config[k].slice() : [];
          if ("$append" in v) list.push(copy(v.$append));
          else if (Number.isInteger(v.$removeAt) && v.$removeAt < list.length) list.splice(v.$removeAt, 1);
          else throw fail("CONFLICT", "the list has no item there now");
          config[k] = list;
        } else config[k] = copy(v);
      }
      o.configSaved?.(config);
      // Glyx loads the page's options again: the page hears it.
      queueMicrotask(() => send({ event: "refresh", data: "config" }));
      return copy(a.patch);
    },
    fetch: async (a) => {
      const host = (() => {
        try {
          return new URL(a.url).host;
        } catch {
          throw fail("BAD_ARGS", "invalid URL");
        }
      })();
      const net = permissions.net || [];
      if (!net.includes("*") && !net.includes(host)) throw fail("PERMISSION_DENIED", `"${host}" is not in permissions.net`);
      if (!o.fetch) throw fail("OFFLINE", "no network here");
      return o.fetch(a.url, a);
    },
    "storage.get": (a) => (needStorage(), copy(store.storage[String(a.key)] ?? null)),
    "storage.set": (a) => (needStorage(), (store.storage[String(a.key)] = copy(a.value)), o.saved?.(store), null),
    "storage.delete": (a) => (needStorage(), delete store.storage[String(a.key)], o.saved?.(store), null),
    "state.load": (a) => (a.names || []).map((n) => loaded(decl(n))),
    "state.get": (a) => loaded(decl(a)),
    "state.set": (a, f) => {
      const t = decl(a);
      checkTable(t, a.value);
      return write(t, a.value, f);
    },
    "state.patch": (a, f) => {
      const t = decl(a);
      tableOnly(t, "state.patch");
      const now = rec(t).value ?? copy(a.default) ?? null;
      return write(t, t.shape === "map" ? rules.mapPatch(now, a.patch) : rules.mergePatch(now, a.patch), f);
    },
    "state.ops": (a, f) => {
      const t = decl(a);
      tableOnly(t, "state.ops");
      return write(t, rules.applyOps(rec(t).value ?? copy(a.default) ?? [], a.ops || [], t.shape), f);
    },
    "state.cas": (a, f) => {
      const t = decl(a);
      if (a.rev !== rec(t).rev) throw fail("CONFLICT", "the state changed since it was read");
      checkTable(t, a.value);
      return write(t, a.value, f);
    },
    "state.delete": (a, f) => write(decl(a), null, f),
    "state.dates": () => ({}),
    "state.keys": () => null,
    "state.legacy": (a) => copy(store.storage[String(a.key)] ?? null),
    "state.merge": (a) => loaded(decl(a)),
    // One computer, which syncs with no other.
    device: () => ({ id: null, name: "This computer" }),
    "sync.status": () => ({ state: "off", last: null, waiting: false }),
    "db.put": (a, f) => {
      const t = decl(a);
      if (!t.table) throw fail("BAD_ARGS", `state "${t.name}" is not a table`);
      const { next, ids } = rules.tablePut(t.table, rec(t).value, a.rows || [], a.mode || "upsert");
      const w = write(t, Object.assign({}, rec(t).value || {}, next), f);
      return Object.assign(w, { ids });
    },
    "db.remove": (a, f) => {
      const t = decl(a);
      if (!t.table) throw fail("BAD_ARGS", `state "${t.name}" is not a table`);
      const value = Object.assign({}, rec(t).value || {});
      for (const id of a.ids || []) delete value[id];
      return write(t, value, f);
    },
    "db.get": (a) => {
      const t = decl(a);
      const r = (rec(t).value || {})[a.id];
      return r ? Object.assign({ id: String(a.id) }, copy(r)) : null;
    },
    "db.query": (a) => {
      const t = decl(a);
      if (!t.table) throw fail("BAD_ARGS", `state "${t.name}" is not a table`);
      const out = rules.tableQuery(t.table, rules.tableRows(rec(t).value), a);
      return Object.assign(out, { rev: rec(t).rev, epoch: rec(t).epoch });
    },
    // One page here: it loads every key it claims, and what it put is what the next peek finds.
    "source.peek": (a) => {
      const s = sources.get(sourceKey(a));
      return { data: copy(s?.data ?? null), at: s?.at ?? null, error: s?.error ?? null, every: null, next: null };
    },
    // The sources Glyx provides answer made-up readings (samples.mjs), with the permission they need.
    "source.claim": (a) => (a.from === "aiUsage" || a.from === "keys" ? { decision: "host", data: provided(a.from, a.args), at: Date.now() } : { decision: "run", lease: ++lease }),
    aiUsage: (a) => provided("aiUsage", a),
    keys: (a) => provided("keys", a),
    "source.put": (a) => {
      const at = Date.now();
      sources.set(sourceKey(a), { data: copy(a.data), at, error: null });
      return { at };
    },
    "source.fail": (a) => (sources.set(sourceKey(a), Object.assign({}, sources.get(sourceKey(a)), { error: a.error || null })), null),
    "source.leave": () => null,
    "cache.get": (a) => copy(store.cache[String(a.key)] ?? null),
    "cache.set": (a) => ((store.cache[String(a.key)] = { value: copy(a.value), at: Date.now() }), null),
    toast: (a) => (log("toast", a.text), false),
    confirm: (a) => (o.confirm ? o.confirm(a.text) : true),
    notify: (a) => {
      if (!permissions.notify) throw fail("PERMISSION_DENIED", 'the "notify" permission is missing');
      log("notify", [a.title, a.body].filter(Boolean).join(" — "));
      return null;
    },
    "clipboard.write": (a) => {
      if (!permissions.clipboard) throw fail("PERMISSION_DENIED", 'the "clipboard" permission is missing');
      log("clipboard", `${String(a.text).length} characters`);
      return null;
    },
    "alarm.set": (a) => (log("alarm", `${a.name} at ${new Date(a.at).toISOString()}`), null),
    "alarm.cancel": () => true,
    "label.set": (a) => (log("label", JSON.stringify(a)), null),
    "label.clear": () => null,
    openUrl: (a) => (log("openUrl", a.url), null),
    log: (a) => (log("log", (a.args || []).join(" ")), null),
    "card.add": () => ({ added: false }),
    // Glyx's own Claude mode (src-tauri/src/svc/ai_usage/claude_auth.rs): where the key is, in the
    // dev store here; nothing of Claude Code's or Windows' is touched.
    "claudeAuth.status": () => claudeAuth(),
    "claudeAuth.set": (a) => {
      const c = claudeAuth();
      const key = a?.key ? `…${a.key.slice(-4)}` : c.saved || c.places.settings || c.places.user;
      if (a?.mode === "api" && !key) throw fail("BAD_ARGS", "No API key yet: paste one first.");
      store.claude = a?.mode === "api" ? { settings: a.place === "user" ? null : key, user: a.place === "user" ? key : null, saved: key } : { settings: null, user: null, saved: c.saved || key || null };
      log("claudeAuth", `${a?.mode} ${a?.place || ""}`);
      return claudeAuth();
    },
    "claudeAuth.saveKey": (a) => {
      const c = store.claude || {};
      const key = `…${a.key.slice(-4)}`;
      store.claude = { settings: c.settings && key, user: c.user && key, saved: key };
      return claudeAuth();
    },
    "claudeAuth.forgetKey": () => ((store.claude = { ...(store.claude || {}), saved: null }), claudeAuth()),
    // Glyx's own Claude Code and Mic & camera widgets (svc/ai_usage/claude_hooks.rs, svc/capture.rs): made up.
    "claudeSessions.status": () => ({ on: store.hooks !== false, sessions: [["shop", "permission", 40], ["glyx", "working", 260], ["notes", "done", 900]].map(([project, state, ago]) => ({ id: project, project, state, at: Math.floor(Date.now() / 1000) - ago })) }),
    "claudeSessions.setup": (a) => ((store.hooks = a?.on === true), { on: store.hooks, changed: true }),
    "capture.status": () => store.capture ?? { microphone: ["Zoom"], camera: [] },
    // Glyx's own Network app (src-tauri/src/svc/netwatch): a made-up week here, the same each
    // run, with an evening slowdown abroad and three outages; netinfo.setup turns it on and off.
    // The system as a snapshot (src-tauri/src/svc/system.rs): a few made-up figures, the network moving a little.
    system: () => {
      if (!permissions.system) throw fail("PERMISSION_DENIED", "system permission not declared");
      const wave = (Date.now() / 2000) % 6;
      return { cpu: 12, ram: 41, net: { iface: "Ethernet", ip: "192.168.1.42", rx: Math.round(2_600_000 + wave * 180_000), tx: Math.round(310_000 + wave * 20_000), rxTotal: 61e9, txTotal: 7e9 } };
    },
    // Send on the LAN (src-tauri/src/svc/lan_drop, docs/lan-drop.md §6): three made-up devices,
    // a file sent that arrives in a few seconds, one received; scopes as permissions.lan says.
    "lan.status": () => (needLan(), { running: true, receiving: lanReceive !== "off", receive: lanReceive, network: "private", name: "DEV-PC", error: null, scopes: permissions.lan }),
    "lan.askReceive": () => (needLan(), lanReceive === "off" && log("lan", "asked to receive (the dev host says: while the app is open)"), lanReceive === "off" && (lanReceive = "open"), { receive: lanReceive }),
    "lan.stopReceiving": () => (needLan(), (lanReceive = "off"), { receive: "off" }),
    // Settings › Permissions: everything declared is on here; one not declared is UNDECLARED, as in Glyx.
    "permissions.list": () => Object.entries(REVOCABLE).flatMap(([perm, of]) => of().map((scope) => ({ perm, scope, granted: true, label: `${perm} ${scope}` }))),
    "permissions.request": (a) => {
      const of = REVOCABLE[a?.perm];
      const scope = a?.scope ?? "*";
      if (of ? !of().includes(scope) : !permissions[a?.perm]) throw fail("UNDECLARED", `"${a?.perm}" ${scope} is not in manifest.json: a version that declares it asks for it when installed`);
      return { granted: true };
    },
    "lan.peers": () => (needLan("peers"), lanPeers()),
    "lan.rescan": () => (needLan("peers"), log("lan", "searched the network again"), true),
    "lan.pickAndSend": (a) => {
      needLan("files");
      const p = lanPeers().find((x) => x.id === a?.peer);
      if (!p) throw fail("NOT_FOUND", "that device is not around any more");
      const t = { id: `t${++lanSeq}`, dir: "out", peer: p.id, peerName: p.name, state: "asking", error: null, at: Date.now(), size: 2_400_000, done: 0, files: [{ name: "report.pdf", size: 2_400_000, done: 0, fileId: null }] };
      lanTransfers.unshift(t);
      log("lan", `send report.pdf to ${p.name} (the picker: report.pdf)`);
      lanStep(t);
      return { transferId: t.id };
    },
    "lan.transfers": () => (needLan("files"), structuredClone(lanTransfers)),
    "lan.cancel": (a) => {
      needLan("files");
      const t = lanTransfers.find((x) => x.id === a?.id);
      if (!t) throw fail("NOT_FOUND", "no such transfer");
      t.state = "cancelled";
      lanEvent({ kind: "transfer", id: t.id });
      return true;
    },
    "lan.pair": async (a) => {
      needLan("messages");
      const p = lanPeers().find((x) => x.id === a?.peer);
      if (!p) throw fail("NOT_FOUND", "that device is not around any more");
      if (!p.glyx) throw fail("CONFLICT", "only two Glyx computers pair");
      log("lan", `paired with ${p.name} (the dev host says the codes matched)`);
      lanPaired.add(p.id);
      lanEvent({ kind: "peers" });
      return { paired: true };
    },
    "lan.unpair": (a) => (needLan("messages"), lanEvent({ kind: "peers" }), lanPaired.delete(String(a?.peer))),
    "lan.send": (a) => {
      needLan("messages");
      const p = lanPeers().find((x) => x.id === a?.peer);
      if (!p) throw fail("NOT_FOUND", "that device is not around any more");
      if (p.chat === "pair") throw fail("CONFLICT", "pair with that computer first");
      const id = `m${++lanSeq}`;
      log("lan", `message to ${p.name}: ${JSON.stringify(a?.data)}`);
      // The other side answers a moment later, so the page has something coming in.
      later(() => {
        lanInbox.push({ id: `r${id}`, from: p.id, data: { text: `Đã nhận: ${a?.data?.text ?? ""}` }, at: Date.now() });
        lanEvent({ kind: "message" });
      }, 1200);
      return { id, state: p.online ? "delivered" : "queued" };
    },
    "lan.inbox": () => (needLan("messages"), lanInbox.splice(0)),
    // Share by link: two made-up files, as if picked; downloads are counted by "lan.devDownload".
    "lan.share": () => {
      needLan("files");
      log("lan", "shared 2 files by link");
      lanShare = { url: "http://192.168.1.20:53318/", link: "http://192.168.1.20:53318/?pin=482913", pin: "482913", until: Date.now() + 900000, ended: null, files: [{ name: "Báo cáo Q4.pdf", size: 2_400_000, downloads: 0 }, { name: "ảnh.jpg", size: 830_000, downloads: 1 }] };
      return structuredClone(lanShare);
    },
    "lan.shareStatus": () => (needLan("files"), lanShare && structuredClone(lanShare)),
    "lan.stage": (a) => (needLan("files"), { ref: `s${++lanSeq}`, name: a?.name }),
    "lan.stageChunk": (a) => (needLan("files"), { written: a?.offset + atob(a?.data || "").length }),
    "lan.sendStaged": (a) => {
      needLan("files");
      log("lan", `send ${a?.refs?.length} dropped files (the dev host says the user agreed)`);
      return { transferId: `d${++lanSeq}` };
    },
    "lan.shareStop": () => (needLan("files"), lanShare && !lanShare.ended ? ((lanShare.ended = "stopped"), true) : false),
    "lan.open": (a) => (needLan("files"), log("lan", `${a?.reveal ? "show" : "open"} ${a?.fileId}`), true),
    // The picture received from the phone (r0): a 1×1 PNG; any other file is no picture.
    "lan.preview": (a) => (needLan("files"), a?.fileId === "r0" ? { type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } : null),
    "lan.wait": async (a) => {
      needLan();
      if (a?.after == null) return { seq: lanLog.length, events: [] };
      for (let i = 0; i < 50 && lanLog.length <= a.after; i++) await new Promise((r) => later(r, 200));
      return { seq: lanLog.length, events: lanLog.slice(a.after) };
    },
    "netinfo.status": () => (needNetinfo(), netStatus()),
    "netinfo.history": (a) => {
      needNetinfo();
      const now = Date.now();
      const edge = now - Math.min(30, Math.max(1, a?.days ?? 7)) * 86400000;
      const w = netWeek(now);
      return { now, events: w.events.filter((o) => (o.to ?? now) >= edge), hours: w.hours.filter((h) => h.h + 3600000 > edge) };
    },
    "netinfo.ports": (a) => {
      needNetinfo();
      const all = netPorts();
      const shown = all.filter((p) => a?.devOnly === false || !p.system);
      return { ports: shown, hidden: a?.devOnly === false ? 0 : all.length - shown.length, ip: "192.168.1.42" };
    },
    "netinfo.kill": (a) => {
      needNetinfo();
      const p = netPorts().find((x) => x.pid === a?.pid);
      if (!p) throw fail("PERMISSION_DENIED", "no process with that id holds a port now");
      if (p.system) throw fail("PERMISSION_DENIED", `${p.process} is part of Windows`);
      (store.netKilled ??= []).push(p.pid);
      log("netinfo", `stopped ${p.process} (${p.pid})`);
      return true;
    },
    "netinfo.devices": (a) => {
      needNetinfo();
      if (a?.scan) log("netinfo", "swept 192.168.1.0/24");
      // With `names`, the names the router's DNS gives (the host looks each up).
      const devices = [
        { ip: "192.168.1.1", mac: "50:C7:BF:11:22:33", role: "router", vendor: "TP-Link", name: null },
        { ip: "192.168.1.20", mac: "00:11:32:AA:BB:CC", role: null, vendor: "Synology", name: a?.names ? "nas" : null },
        { ip: "192.168.1.31", mac: "8C:79:F5:01:02:03", role: null, vendor: "Samsung", name: a?.names ? "Galaxy-S24" : null },
        { ip: "192.168.1.42", mac: "", role: "self", vendor: null, name: null },
      ];
      if (a?.scan || store.netScanned) (store.netScanned = true), devices.push({ ip: "192.168.1.77", mac: "DA:A1:19:44:55:66", role: null, vendor: null, name: null });
      return { devices, ip: "192.168.1.42", router: "192.168.1.1", scanned: !!a?.scan };
    },
    // The speed test: made-up numbers that come in over 3 s (the host's takes about 15).
    "netinfo.speedtest": (a) => {
      needNetinfo();
      const now = Date.now();
      if (a?.start && !(store.netTest && now - store.netTest < 3000)) (store.netTest = now), log("netinfo", "speed test started");
      const t = store.netTest ? now - store.netTest : null;
      if (t == null) return { running: false, phase: "", at: 0, ping: null, jitter: null, down: null, up: null, bytes: 0, place: null, error: null };
      const phase = t < 600 ? "ping" : t < 1800 ? "down" : t < 3000 ? "up" : "done";
      return {
        running: phase !== "done", phase, at: store.netTest, ping: t >= 600 ? 9.4 : null, jitter: t >= 600 ? 1.2 : null,
        down: t >= 900 ? 94.2 : null, up: t >= 2100 ? 41.8 : null, bytes: phase === "done" ? 152_000_000 : 0, place: "SIN", error: null,
      };
    },
    // The app's tools (svc/netwatch/tools.rs): the adapter as Windows has it, the address the
    // Internet sees, and emptying the DNS cache, here made up and logged.
    "netinfo.tool": (a) => {
      needNetinfo();
      if (a?.do === "adapter") {
        return {
          name: "Wi-Fi", description: "Intel(R) Wi-Fi 6 AX201 160MHz", mac: "3C-58-C2-0A-1B-2C", ipv4: ["192.168.1.42"], mask: "255.255.255.0", prefix: 24,
          ipv6: ["2402:800:6371:a1b2::1f"], gateway: ["192.168.1.1"], dns: ["192.168.1.1", "1.1.1.1"], dhcp: true, suffix: null,
        };
      }
      if (a?.do === "public") return { ip: "113.161.24.87", isp: "Viettel Group", city: "Hanoi", country: "VN" };
      if (a?.do === "flushdns") return log("netinfo", "flushed the DNS cache"), true;
      // An address typed: "nowhere.invalid" has none; 192.168.1.77 (a phone) ignores pings.
      const h = String(a?.host || "");
      if (["ping", "trace", "lookup", "port"].includes(a?.do)) {
        if (!/^[A-Za-z0-9._:-]{1,253}$/.test(h)) throw fail("BAD_ARGS", "host: a name or an address");
        if (h.endsWith(".invalid")) throw fail("NOT_FOUND", `${h} has no address in DNS`);
        log("netinfo", `${a.do} ${h}${a.port ? `:${a.port}` : ""}`);
      }
      const ip = /^[\d.]+$/.test(h) ? h : "111.65.250.2";
      if (a?.do === "ping") {
        const times = h === "192.168.1.77" ? [null, null, null, null] : [31, 30, 33, 30];
        const got = times.filter((t) => t != null);
        return { host: h, ip, times, sent: 4, got: got.length, min: got.length ? Math.min(...got) : null, max: got.length ? Math.max(...got) : null, mean: got.length ? got.reduce((x, y) => x + y) / got.length : null };
      }
      if (a?.do === "trace") {
        const hops = [["192.168.1.1", 1, null], ["100.64.0.1", 4, null], [null], ["27.68.229.1", 6, "static.vnpt.vn"], ["103.22.203.1", 31, null], [ip, 30, null]];
        return { host: h, ip, reached: true, hops: hops.map(([x, ms, name], i) => ({ ttl: i + 1, ip: x ?? null, ms: ms ?? null, name: name ?? null })) };
      }
      if (a?.do === "lookup") return { host: h, ips: [ip, "2401:5f80:2000::2"], ms: 7 };
      if (a?.do === "port") return { host: h, ip, port: a.port, open: a.port === 443 || a.port === 80, ms: a.port === 443 || a.port === 80 ? 69 : null };
      if (a?.do === "services") {
        const svc = { "192.168.1.1": [{ port: 80, kind: "web" }, { port: 443, kind: "https" }], "192.168.1.20": [{ port: 22, kind: "ssh" }, { port: 445, kind: "smb" }, { port: 5000, kind: "web" }] };
        return svc[a.ip] || [];
      }
      if (a?.do === "dnsbench") {
        return {
          names: ["google.com", "facebook.com", "youtube.com", "vnexpress.net"],
          servers: [
            { ip: "203.113.131.1", name: "Viettel", mine: false, ms: 6, answered: 4, asked: 4 },
            { ip: "1.1.1.1", name: "Cloudflare", mine: false, ms: 12, answered: 4, asked: 4 },
            { ip: "8.8.8.8", name: "Google", mine: false, ms: 38, answered: 4, asked: 4 },
            { ip: "192.168.1.1", name: "", mine: true, ms: 41, answered: 4, asked: 4 },
            { ip: "9.9.9.9", name: "Quad9", mine: false, ms: null, answered: 0, asked: 4 },
          ],
        };
      }
      throw fail("BAD_ARGS", "do: adapter, public, flushdns, ping, trace, lookup, port, services or dnsbench");
    },
    "netinfo.setup": (a) => {
      needNetinfo();
      if (typeof a?.record !== "boolean") throw fail("BAD_ARGS", "record: true or false");
      store.netRecord = a.record;
      log("netinfo", a.record ? "recording outages" : "not recording outages");
      return netStatus();
    },
    // Glyx's own Authenticator (src-tauri/src/svc/otp.rs): here the accounts are in the dev
    // store (the page's localStorage, so test keys only) and the codes are made with WebCrypto.
    // QR codes are not read here: otp.scan finds none.
    "otp.codes": async () => {
      needOtp();
      const unix = Math.floor(Date.now() / 1000);
      return { now: Date.now(), accounts: await Promise.all(otpList().map((a) => otpView(a, unix, otpShown(a)))), lock: lockStatus() };
    },
    "otp.add": async (a) => {
      needOtp();
      if (lock.on && !lockOpen()) hello();
      const drafts = a.link ? [otpLink(String(a.link))] : [otpDraft(a)];
      const added = [];
      const duplicates = [];
      for (const d of drafts) {
        if (otpList().some((x) => x.secret === d.secret)) duplicates.push({ issuer: d.issuer, label: d.label });
        else {
          const acct = Object.assign({ id: Math.random().toString(36).slice(2, 14) }, d);
          otpList().push(acct);
          added.push(acct);
        }
      }
      const unix = Math.floor(Date.now() / 1000);
      return { added: await Promise.all(added.map((x) => otpView(x, unix, false))), duplicates };
    },
    "otp.rename": async (a) => {
      needOtp();
      const x = otpList().find((y) => y.id === a.id);
      if (!x) throw fail("BAD_ARGS", "no such account");
      if (!String(a.issuer || "").trim() && !String(a.label || "").trim()) throw fail("BAD_ARGS", "give the account a name");
      Object.assign(x, { issuer: String(a.issuer || ""), label: String(a.label || "") });
      return null;
    },
    // An app's locks (svc/lock), apart: the app's (unlock, lock, setup { on }) and items one by
    // one (guard, reveal), opened with Windows Hello or Glyx's PIN (`with`). Here either always
    // says yes, and says so in the log; Glyx asks the PIN in a dialog of its own, not here.
    "lock.status": () => (needLock(), lockStatus()),
    "lock.unlock": () => {
      needLock();
      if (lock.on) hello(), (lock.until = lock.auto ? Date.now() + lock.auto * 60000 : Infinity);
      return lockStatus();
    },
    "lock.reveal": (a) => {
      needLock();
      if (!lock.items.includes(a.item)) throw fail("PERMISSION_DENIED", "this item has no lock of its own");
      hello();
      lock.passes[a.item] = Date.now() + lock.pass * 1000;
      return lockStatus();
    },
    "lock.guard": (a) => {
      needLock();
      hello();
      lock.items = lock.items.filter((i) => i !== a.item).concat(a.on ? [String(a.item)] : []);
      delete lock.passes[a.item];
      return lockStatus();
    },
    "lock.lock": () => (needLock(), (lock.until = 0), (lock.passes = {}), lockStatus()),
    "lock.setup": (a) => {
      needLock();
      if (a.autoLock != null) lock.auto = Number(a.autoLock);
      if (a.passSeconds != null) lock.pass = Number(a.passSeconds);
      if (a.pin === "set") log("PIN", "set (dev host: Glyx asks it in its own dialog)"), (lock.ways.pin = true);
      if (a.pin === "remove") hello(a), (lock.ways.pin = false);
      if (a.hello != null) hello(a), (lock.ways.hello = !!a.hello);
      if (a.on != null && !!a.on !== lock.on) {
        hello();
        lock.on = !!a.on;
        lock.until = lock.on ? Date.now() + lock.auto * 60000 : 0;
      }
      return lockStatus();
    },
    "otp.remove": (a) => {
      needOtp();
      const i = otpList().findIndex((y) => y.id === a.id);
      if (i >= 0) otpList().splice(i, 1);
      lock.items = lock.items.filter((x) => x !== a.id);
      return i >= 0;
    },
    "otp.reorder": (a) => {
      needOtp();
      const list = otpList();
      const next = (a.ids || []).map((id) => list.find((y) => y.id === id)).filter(Boolean);
      for (const y of list) if (!next.includes(y)) next.push(y);
      list.splice(0, list.length, ...next);
      return null;
    },
    "otp.scan": (a) => {
      needOtp();
      log("otp.scan", a.from === "image" ? `a picture ${a.w}×${a.h}` : "the screen");
      return { added: [], duplicates: [], found: 0, skipped: 0, picture: a.from !== "clipboard", reason: null };
    },
  };
  // git.* (the Git app): two made-up repositories in memory (fake-git.mjs).
  const needGit = () => {
    if (!permissions.git) throw fail("PERMISSION_DENIED", "git permission not declared");
  };
  Object.assign(answers, fakeGit({ store, fail, log, saved: () => o.saved?.(store), now: () => Date.now(), allowed: needGit }));

  const lock = { on: false, auto: 5, pass: 30, until: 0, passes: {}, items: [], ways: { hello: false, pin: false } };
  const lockOpen = () => lock.on && Date.now() < lock.until;
  const lockStatus = () => ({ available: true, on: lock.on, unlocked: lockOpen(), until: lockOpen() && lock.until !== Infinity ? lock.until : null, autoLock: lock.auto, passSeconds: lock.pass, items: [...lock.items], ways: { ...lock.ways }, way: lock.ways.hello || !lock.ways.pin ? "hello" : "pin", pinWait: null, revealed: Object.fromEntries(Object.entries(lock.passes).filter(([, t]) => t > Date.now())) });
  // The first lock with no way set up makes Windows Hello one, as Glyx does.
  const hello = (a = {}) => (log(a.with === "pin" ? "PIN" : "Windows Hello", "asked, and said yes (dev host)"), lock.ways.pin || (lock.ways.hello = true));
  // Its own lock wants its reveal; else the app's lock, open or off.
  const otpShown = (a) => (lock.items.includes(a.id) ? (lock.passes[a.id] || 0) > Date.now() : !lock.on || lockOpen());
  function needLock() {
    if (!permissions.lock) throw fail("PERMISSION_DENIED", "lock permission not declared");
  }

  function claudeAuth() {
    const c = store.claude || { settings: null, user: null, saved: null };
    const active = c.settings ? "settings" : c.user ? "user" : null;
    return { mode: active ? "api" : "subscription", active, places: { settings: c.settings, user: c.user, machine: null }, helper: false, saved: c.saved, account: "signedIn", plan: "Max", settingsFile: "C:/Users/you/.claude/settings.json" };
  }
  function needNetinfo() {
    if (!permissions.netinfo) throw fail("PERMISSION_DENIED", "netinfo permission not declared");
  }
  // A week of hours (dom ~8 ms, abroad ~46 ms, slower in the evening and on one bad day abroad)
  // and three outages, from fixed numbers so a test sees the same each run.
  function netWeek(now) {
    const H = 3600000;
    const top = now - (now % H);
    const hours = [];
    for (let i = 7 * 24 - 1; i >= 0; i--) {
      const h = top - i * H;
      const hr = new Date(h).getHours();
      const evening = hr >= 19 && hr <= 22 ? 1 : 0;
      const bad = i >= 4 * 24 && i < 5 * 24;
      const dom = 7 + evening * 4 + (i % 3);
      const intl = (bad ? 190 : 41 + evening * 25) + (i % 5);
      const n = i === 0 ? Math.max(1, new Date(now).getMinutes()) : 60;
      hours.push({ h, gw: [n, 0, 1, 0], dom: [n, 0, dom, dom - 2], intl: [n, i % 17 === 0 ? 1 : 0, intl, intl - 4] });
    }
    const at = (daysAgo, hr, min) => { const d = new Date(top - daysAgo * 86400000); d.setHours(hr, min, 0, 0); return d.getTime(); };
    const events = [
      { from: at(6, 14, 12), to: at(6, 14, 15), level: "local" },
      { from: at(3, 21, 40), to: at(3, 21, 49), level: "isp" },
      { from: at(1, 8, 6), to: at(1, 8, 8), level: "intl" },
    ].filter((o) => o.to < now);
    return { hours, events };
  }
  function netPorts() {
    const t = Date.now() - 3 * 3600000;
    return [
      { port: 3000, addr: "127.0.0.1", pid: 18244, process: "node.exe", path: "C:\\nodejs\\node.exe", cmd: '"node" "D:\\code\\shop\\node_modules\\vite\\bin\\vite.js"', cwd: "D:\\code\\shop", since: t, lan: false, system: false },
      { port: 5432, addr: "127.0.0.1", pid: 4410, process: "postgres.exe", path: "C:\\pg\\postgres.exe", cmd: '"C:\\pg\\postgres.exe" -D "C:\\pg\\data"', cwd: "C:\\pg\\data", since: t, lan: false, system: false },
      { port: 8080, addr: "0.0.0.0", pid: 7702, process: "java.exe", path: "C:\\jdk\\java.exe", cmd: "java -jar target\\api-0.0.1-SNAPSHOT.jar", cwd: "D:\\code\\api", since: t, lan: true, system: false },
      { port: 135, addr: "0.0.0.0", pid: 1100, process: "svchost.exe", path: "C:\\Windows\\System32\\svchost.exe", cmd: "", cwd: "", since: t, lan: true, system: true },
    ].filter((p) => !(store.netKilled || []).includes(p.pid));
  }
  function netStatus() {
    const now = Date.now();
    const on = store.netRecord !== false;
    const w = netWeek(now);
    const week = w.events.filter((o) => o.to >= now - 7 * 86400000);
    return {
      record: on, running: on, now, at: now - 20000, every: 60000, metered: false, saver: false, online: true,
      gateway: { ip: "192.168.1.1", ms: 1 }, domestic: { name: "Viettel", ip: "203.113.131.1", ms: 8 }, abroad: { name: "Singapore", ms: 46 },
      level: null, outage: null, week: { count: week.length, ms: week.reduce((t, o) => t + o.to - o.from, 0) }, split: true, ip: "192.168.1.42",
      // The last 30 minutes, a reading a minute: the country ~8 ms, abroad ~46 ms, one lost abroad.
      recent: Array.from({ length: 30 }, (_, i) => [now - (29 - i) * 60000, 1, 7 + (i % 4), i === 12 ? null : 42 + ((i * 7) % 11)]),
      link: { kind: "wifi", name: "Wi-Fi", down: 866, up: 866, ssid: "Nha Minh 5G", signal: 78, band: "5" },
      cost: { since: now - 5 * 3600000, reads: on ? 60 : 0, netHour: on ? 28920 : 0, cpuHour: on ? 180 : 0, diskDay: on ? 6912 : 0, file: 51200 },
    };
  }

  function needOtp() {
    if (!permissions.otp) throw fail("PERMISSION_DENIED", "otp permission not declared");
  }
  const otpList = () => (store.otp ??= []);
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  function b32(s) {
    let bits = "";
    for (const c of String(s).toUpperCase().replace(/[\s=-]/g, "")) {
      const v = B32.indexOf(c);
      if (v < 0) throw fail("BAD_ARGS", "the secret is not base32 (letters A to Z and digits 2 to 7)");
      bits += v.toString(2).padStart(5, "0");
    }
    const out = new Uint8Array(Math.floor(bits.length / 8));
    for (let i = 0; i < out.length; i++) out[i] = parseInt(bits.slice(i * 8, i * 8 + 8), 2);
    if (out.length < 5) throw fail("BAD_ARGS", "the secret is too short");
    return out;
  }
  function otpDraft(a) {
    const secret = String(a.secret || "").toUpperCase().replace(/[\s=-]/g, "");
    b32(secret);
    const algo = String(a.algo || "SHA1").toUpperCase().replace("-", "");
    if (!["SHA1", "SHA256", "SHA512"].includes(algo)) throw fail("BAD_ARGS", `the algorithm ${algo} is not supported`);
    const digits = Number(a.digits || 6);
    if (![6, 7, 8].includes(digits)) throw fail("BAD_ARGS", "codes of 6, 7 or 8 digits only");
    const period = Number(a.period || 30);
    if (!(period >= 1 && period <= 300)) throw fail("BAD_ARGS", "the period is 1 to 300 seconds");
    if (!String(a.issuer || "").trim() && !String(a.label || "").trim()) throw fail("BAD_ARGS", "give the account a name");
    return { issuer: String(a.issuer || "").trim(), label: String(a.label || "").trim(), secret, algo, digits, period };
  }
  function otpLink(text) {
    const m = /^otpauth:\/\/totp\/([^?]*)\??(.*)$/i.exec(text.trim());
    if (!m) throw fail("BAD_ARGS", /^otpauth-migration:/i.test(text) ? "Google Authenticator's export is read in Glyx, not in the dev host" : "not an otpauth://totp/ link");
    const q = new URLSearchParams(m[2]);
    const name = decodeURIComponent(m[1]);
    const [pre, label] = name.includes(":") ? name.split(/:(.*)/s) : ["", name];
    return otpDraft({ issuer: q.get("issuer") || pre, label, secret: q.get("secret"), algo: q.get("algorithm"), digits: q.get("digits"), period: q.get("period") });
  }
  async function otpCode(a, unix) {
    const msg = new Uint8Array(8);
    new DataView(msg.buffer).setBigUint64(0, BigInt(Math.floor(unix / a.period)));
    const hash = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" }[a.algo];
    const key = await crypto.subtle.importKey("raw", b32(a.secret), { name: "HMAC", hash }, false, ["sign"]);
    const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
    const o = h[h.length - 1] & 15;
    const bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
    return String(bin % 10 ** a.digits).padStart(a.digits, "0");
  }
  async function otpView(a, unix, shown) {
    return {
      id: a.id, issuer: a.issuer, label: a.label, digits: a.digits, period: a.period, algo: a.algo, guard: lock.items.includes(a.id), locked: !shown,
      code: shown ? await otpCode(a, unix) : null, next: shown ? await otpCode(a, unix + a.period) : null, until: (Math.floor(unix / a.period) + 1) * a.period,
    };
  }

  return {
    get config() {
      return copy(config);
    },
    store,
    /** What Glyx answers to a call of the page (`frame`: which page called). */
    async answer(method, args, frame = "card:1") {
      const fn = answers[method];
      if (!fn) throw fail("UNSUPPORTED", `${method}: not here in the dev host (it is in Glyx)`);
      return fn(args || {}, frame);
    },
  };
}

/** The context Glyx gives a page first (src/frame-session.js baseContext), for the mode and size given. */
export function contextFor({ mode = "card", locale = "en-US", timeZone = "Asia/Ho_Chi_Minh", cols = 6, rows = 8, px = null, surface = null, apiVersion = 3, route = null } = {}) {
  return { variant: null, fixed: false, cols, rows, px, inset: null, locale, timeZone, mode, instance: "dev-1", frame: mode === "panel" ? "screen:1" : "card:1", runner: true, visible: true, apiVersion, surface, route: mode === "panel" ? route || { name: "main", params: {} } : null };
}
