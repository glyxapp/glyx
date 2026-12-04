// Home Assistant over its REST API (https://developers.home-assistant.io/docs/api/rest/), on the
// local network: the address is the widget's own option, so it is the only host the widget may
// call ($config.url), and net.lan lets it reach a private address or a .local name. The token is
// a secret: the page only holds its stand-in, which the host swaps for the token on the way out.
// Each entity is read with GET /api/states/<entity_id> (a large home's /api/states can run to
// megabytes); a tap on a light, switch, fan or toggle helper calls POST /api/services/<domain>/toggle.

// Domains whose entities a tap turns on or off, all with a `toggle` service.
const TOGGLES = new Set(["light", "switch", "fan", "input_boolean"]);
const MAX_ENTITIES = 30;

const STR = {
  on: { en: "On", vi: "Bật" },
  off: { en: "Off", vi: "Tắt" },
  open: { en: "Open", vi: "Mở" },
  closed: { en: "Closed", vi: "Đóng" },
  detected: { en: "Detected", vi: "Phát hiện" },
  clear: { en: "Clear", vi: "Không có" },
  wet: { en: "Wet", vi: "Ướt" },
  dry: { en: "Dry", vi: "Khô" },
  locked: { en: "Locked", vi: "Đã khoá" },
  unlocked: { en: "Unlocked", vi: "Đã mở khoá" },
  home: { en: "Home", vi: "Ở nhà" },
  not_home: { en: "Away", vi: "Vắng nhà" },
  playing: { en: "Playing", vi: "Đang phát" },
  paused: { en: "Paused", vi: "Tạm dừng" },
  idle: { en: "Idle", vi: "Chờ" },
  heat: { en: "Heat", vi: "Sưởi" },
  cool: { en: "Cool", vi: "Làm mát" },
  auto: { en: "Auto", vi: "Tự động" },
  unavailable: { en: "Unavailable", vi: "Không kết nối" },
  unknown: { en: "Unknown", vi: "Chưa rõ" },
  missing: { en: "Not found", vi: "Không tìm thấy" },
  nOn: { en: "{n} on", vi: "{n} đang bật" },
  allOff: { en: "all off", vi: "đều tắt" },
  toggle: { en: "Turn {name} on or off", vi: "Bật hoặc tắt {name}" },
  asOf: { en: "Home Assistant · {time}", vi: "Home Assistant · {time}" },
  setUrl: { en: "Set the address of your Home Assistant in the widget's settings", vi: "Đặt địa chỉ Home Assistant của bạn trong cài đặt widget" },
  setToken: { en: "Create a long-lived access token in your Home Assistant profile (Security tab) and paste it in the widget's settings", vi: "Tạo long-lived access token trong hồ sơ Home Assistant (thẻ Security) và dán vào cài đặt widget" },
  setEntities: { en: "Add the entity ids to show (e.g. light.living_room) in the widget's settings", vi: "Thêm entity id cần hiện (ví dụ light.living_room) trong cài đặt widget" },
  badToken: { en: "Home Assistant refused the token: check it in the widget's settings", vi: "Home Assistant từ chối token: kiểm tra lại trong cài đặt widget" },
  unreachable: { en: "Cannot reach Home Assistant at {url}", vi: "Không kết nối được Home Assistant tại {url}" },
  httpError: { en: "Home Assistant answered HTTP {status}", vi: "Home Assistant trả về HTTP {status}" },
  notFoundAll: { en: "None of the entities was found: check the entity ids and the address", vi: "Không tìm thấy thực thể nào: kiểm tra entity id và địa chỉ" },
  toggleFailed: { en: "Could not turn {name} on or off: {why}", vi: "Không bật/tắt được {name}: {why}" },
};
const T = host.strings(STR);
const el = host.el;

/** The address without a trailing slash or path, or null when it is not an http(s) URL. */
function baseOf(url) {
  try {
    const u = new URL(String(url || "").trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** The entity ids of the option, cleaned and each once: "domain.object_id", lower case. */
function entitiesOf(cfg) {
  const out = [];
  for (const raw of Array.isArray(cfg.entities) ? cfg.entities : []) {
    const id = String(raw || "").trim().toLowerCase();
    if (/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id) && !out.includes(id)) out.push(id);
  }
  return out.slice(0, MAX_ENTITIES);
}
const domainOf = (id) => id.split(".")[0];
const canToggle = (id) => TOGGLES.has(domainOf(id));
/** What is missing before anything can be read, as the key of its notice; null when nothing. */
const setupOf = (cfg) => (!baseOf(cfg.url) ? "setUrl" : !cfg.token ? "setToken" : !entitiesOf(cfg).length ? "setEntities" : null);

/** What the widget keeps of an entity's state object. */
function entityOf(id, s) {
  const a = (s && s.attributes) || {};
  return {
    id,
    name: String(a.friendly_name || id),
    state: String(s?.state ?? "unknown"),
    unit: a.unit_of_measurement ? String(a.unit_of_measurement) : "",
    deviceClass: a.device_class ? String(a.device_class) : "",
    // A light's brightness, 0–255; a climate's room temperature.
    brightness: Number.isFinite(a.brightness) ? a.brightness : null,
    current: Number.isFinite(a.current_temperature) ? a.current_temperature : null,
    changed: Date.parse(s?.last_changed || "") || null,
  };
}

/** A failed request as the widget says it: the token, the address, or what the host said. */
function failure(e, base) {
  if (e && e.code === "ABORTED") return e;
  if (e && e.badToken) return new Error(T("badToken"));
  if (e && e.http) return new Error(T("httpError", { status: e.http }));
  return Object.assign(new Error(`${T("unreachable", { url: base })}${e?.message ? ` (${e.message})` : ""}`), { code: e?.code });
}

/** One entity's state, `{ id, missing: true }` when Home Assistant has none of that id. */
async function readEntity(base, token, id, fetch) {
  const r = await fetch(`${base}/api/states/${encodeURIComponent(id)}`, { headers: { authorization: `Bearer ${token}`, accept: "application/json" }, cacheTtl: "0" });
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error("token"), { badToken: true });
  if (r.status === 404) return { id, missing: true };
  if (r.status >= 400) throw Object.assign(new Error("http"), { http: r.status });
  return entityOf(id, JSON.parse(r.text));
}

async function load({ config, fetch }) {
  const base = baseOf(config.url);
  const ids = entitiesOf(config);
  // When the reading started: a tap after it is newer than what it brings.
  const at = Date.now();
  let list;
  try {
    list = await Promise.all(ids.map((id) => readEntity(base, config.token, id, fetch)));
  } catch (e) {
    throw failure(e, base);
  }
  if (list.length && list.every((x) => x.missing)) throw new Error(T("notFoundAll"));
  return { base, at, entities: list };
}

const ON_OFF = {
  door: ["open", "closed"], window: ["open", "closed"], garage_door: ["open", "closed"], opening: ["open", "closed"],
  motion: ["detected", "clear"], occupancy: ["detected", "clear"], presence: ["detected", "clear"], moisture: ["wet", "dry"],
};
const decimals = (s) => (s.split(".")[1] || "").length;

/** An entity's state as shown, with its unit: "23,5 °C", "On · 60 %", "Open", "Unavailable". */
function valueOf(x) {
  if (x.missing) return T("missing");
  const s = x.state;
  if (/^-?\d+(\.\d+)?$/.test(s)) {
    const n = new Intl.NumberFormat(host.locale, { maximumFractionDigits: Math.min(2, decimals(s)) }).format(Number(s));
    return x.unit ? `${n} ${x.unit}` : n;
  }
  if (s === "on" || s === "off") {
    const pair = domainOf(x.id) === "binary_sensor" && ON_OFF[x.deviceClass];
    const word = T(pair ? pair[s === "on" ? 0 : 1] : s);
    if (s === "on" && x.brightness != null) return `${word} · ${Math.round((x.brightness / 255) * 100)} %`;
    return word;
  }
  const word = STR[s] ? T(s) : s.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  if (domainOf(x.id) === "climate" && x.current != null) {
    return `${new Intl.NumberFormat(host.locale, { maximumFractionDigits: 1 }).format(x.current)}° · ${word}`;
  }
  return x.unit && s !== "unavailable" && s !== "unknown" ? `${word} ${x.unit}` : word;
}

/** A small mark for an entity, by its domain and device class. */
function iconOf(x) {
  const d = domainOf(x.id);
  const byClass = { temperature: "🌡", humidity: "💧", power: "⚡", energy: "⚡", battery: "🔋", illuminance: "☀", door: "🚪", window: "🪟", motion: "🏃", occupancy: "🏠", moisture: "💧", smoke: "🔥", co2: "🫧", pm25: "🫧" };
  return byClass[x.deviceClass] || { light: "💡", switch: "🔌", fan: "🌀", input_boolean: "⏻", climate: "🌡", lock: "🔒", cover: "🪟", person: "👤", media_player: "📺", camera: "📷", sun: "☀", weather: "⛅", vacuum: "🧹" }[d] || "•";
}

const isOn = (x) => !x.missing && x.state === "on";
const dead = (x) => x.missing || x.state === "unavailable" || x.state === "unknown";

/**
 * The tray's and pills' line: the first entity's state, short enough for 4 characters ("23.5",
 * "Off"), its name and value, and how many lights and switches are on.
 */
function glanceOf(data, cfg) {
  const list = data?.entities || [];
  const lead = list[0];
  if (!lead) return null;
  let text;
  const n = Number(lead.state);
  if (!lead.missing && /^-?\d+(\.\d+)?$/.test(lead.state)) {
    text = new Intl.NumberFormat(host.locale, { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 1 }).format(n);
    if (/^°[CF]$/.test(lead.unit) && text.length < 4) text += "°";
  } else {
    text = valueOf({ ...lead, brightness: null }).slice(0, 4);
  }
  const toggles = list.filter((x) => canToggle(x.id) && !x.missing);
  const on = toggles.filter(isOn).length;
  return {
    emoji: iconOf(lead),
    text,
    sub: [`${lead.name} · ${valueOf(lead)}`, toggles.length ? (on ? T("nOn", { n: on }) : T("allOff")) : ""].filter(Boolean).join("\n"),
    level: dead(lead) ? "warn" : "ok",
    tooltip: list.slice(0, 4).map((x) => `${x.name}: ${valueOf(x)}`).join("\n"),
  };
}

// Toggles sent and not yet confirmed: id → { state, at, until }. Shown in place of what a load
// says until a load made after the tap shows that state, or `until` (10 s after the tap) passes:
// Zigbee and Hue lights often answer the toggle call with no state and report the new one a
// moment later, so the first load after a tap may still read the old one.
const pending = new Map();
const PENDING_MS = 10_000;
// The load that confirms a tap waits this long, for the device to report.
const CONFIRM_MS = 1500;

/** The entities as drawn: the last load's, with the taps since applied. */
function withPending(data, now = Date.now()) {
  const at = data?.at || 0;
  return (data?.entities || []).map((x) => {
    const p = pending.get(x.id);
    if (!p) return x;
    if (now > p.until || (at >= p.at && x.state === p.state)) {
      pending.delete(x.id);
      return x;
    }
    return { ...x, state: p.state };
  });
}

/** Marks a tap of `id` as showing `state` from now, and draws again once it would run out. */
function expect(id, state) {
  const at = Date.now();
  pending.set(id, { state, at, until: at + PENDING_MS });
  setTimeout(() => w.invalidate("toggle"), PENDING_MS + 100);
}

function draw(cfg, data) {
  const setup = setupOf(cfg);
  const notice = document.getElementById("notice");
  notice.hidden = !setup;
  notice.textContent = setup ? T(setup) : "";
  const list = setup ? [] : withPending(data);
  document.getElementById("rows").replaceChildren(
    ...list.map((x) => {
      const toggle = canToggle(x.id) && !dead(x);
      const li = el(toggle ? "button" : "div", ["ent", isOn(x) ? "on" : "", dead(x) ? "dead" : "", toggle ? "tg" : ""].filter(Boolean).join(" "));
      li.dataset.item = x.id;
      li.dataset.copy = x.id;
      if (data?.base) li.dataset.url = `${data.base}/history?entity_id=${encodeURIComponent(x.id)}`;
      li.append(
        el("span", "ic", iconOf(x)),
        el("span", "nm", x.missing ? x.id : x.name),
        el("span", "val", valueOf(x)),
        ...(toggle ? [el("span", "sw", el("i", ""))] : []),
      );
      li.title = [x.name, x.id, valueOf(x)].join(" · ");
      if (toggle) {
        li.type = "button";
        li.setAttribute("aria-pressed", String(isOn(x)));
        li.setAttribute("aria-label", T("toggle", { name: x.name }));
        li.addEventListener("click", () => toggleEntity(x));
      }
      return li;
    }),
  );
  const when = data?.at ? new Intl.DateTimeFormat(host.locale, { hour: "2-digit", minute: "2-digit", timeZone: host.timeZone }).format(data.at) : "–";
  document.getElementById("foot").textContent = T("asOf", { time: when });
}

/**
 * Turns an entity on or off: shown at once, then Home Assistant's own answer (the states that
 * changed), then a load to be sure. A refusal puts the row back and says why.
 */
async function toggleEntity(x) {
  const cfg = w.config || {};
  const base = baseOf(cfg.url);
  if (!base || !cfg.token) return;
  const was = x.state;
  expect(x.id, was === "on" ? "off" : "on");
  w.invalidate("toggle");
  try {
    const r = await host.fetch(`${base}/api/services/${domainOf(x.id)}/toggle`, {
      method: "POST",
      headers: { authorization: `Bearer ${cfg.token}`, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ entity_id: x.id }),
      cacheTtl: "0",
    });
    if (r.status === 401 || r.status === 403) throw new Error(T("badToken"));
    if (r.status >= 400) throw new Error(T("httpError", { status: r.status }));
    // The answer lists the states the call changed; the entity's new one is the truth now.
    let changed = [];
    try {
      changed = JSON.parse(r.text);
    } catch {}
    const mine = Array.isArray(changed) && changed.find((s) => s && s.entity_id === x.id);
    if (mine && (mine.state === "on" || mine.state === "off")) expect(x.id, mine.state);
  } catch (e) {
    pending.delete(x.id);
    w.invalidate("toggle");
    host.toast(T("toggleFailed", { name: x.name, why: e.message })).catch(() => {});
    return;
  }
  w.invalidate("toggle");
  setTimeout(() => w.refresh({ fresh: true }).catch(() => {}), CONFIRM_MS);
}

const w = host.widget({
  // The address and the entities decide what is read; the token's fingerprint is the SDK's (a
  // new one loads again). Not shared: another widget's token may see other entities.
  source: {
    key: (c) => (setupOf(c) ? null : [baseOf(c.url), entitiesOf(c)]),
    load,
    keep: "1h",
    shared: false,
  },
  render({ data, config }) {
    draw(config, data);
  },
  glance: ({ data, config }) => (setupOf(config) ? null : glanceOf(data, config)),
});
