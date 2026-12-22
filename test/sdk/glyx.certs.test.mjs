// node --test test/sdk/glyx.certs.test.mjs
// Domains and certificates (plugins/glyx.certs): a host from what is typed, its registered domain,
// which logged certificate covers it, the RDAP end date, a load, the reminders and the glance.
// Fixtures are Cert Spotter's, crt.sh's and the .org registry's real answers for glyx.org of
// 2026-11-27.
import test from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hostHelpers } from "../support/host-helpers.mjs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const CRT = read("fixtures/glyx.certs/crtsh.json");
const RDAP = read("fixtures/glyx.certs/rdap.json");
const SPOT = read("fixtures/glyx.certs/certspotter.json");
const manifest = JSON.parse(read("../../plugins/glyx.certs/manifest.json"));
const NOW = Date.UTC(2026, 10, 27, 12);

function load({ locale = "en" } = {}) {
  let def;
  const node = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, addEventListener() {}, append() {}, replaceChildren() {}, setAttribute() {} });
  const win = {
    URL, URLSearchParams, Intl, console,
    document: { getElementById: node, createElement: node, body: node() },
    host: {
      widget: (d) => ((def = d), {}),
      t: (s) => (typeof s === "string" ? s : s[locale] ?? s.en), locale: locale === "vi" ? "vi-VN" : "en-US", timeZone: "Asia/Ho_Chi_Minh",
    },
  };
  win.window = win;
  vm.createContext(hostHelpers(win));
  vm.runInContext(read("../../plugins/glyx.certs/main.js"), win);
  return { def, run: (code) => vm.runInContext(code, win) };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

test("certs: every RDAP server the widget may ask is in the manifest, and crt.sh", () => {
  const { run } = load();
  const hosts = new Set(Object.values(plain(run("RDAP"))).map((u) => new URL(u).host));
  for (const h of hosts) assert.ok(manifest.permissions.net.includes(h), h);
  assert.ok(manifest.permissions.net.includes("crt.sh"));
  assert.ok(manifest.permissions.net.includes("api.certspotter.com"));
  assert.equal(manifest.permissions.net.length, hosts.size + 2);
});

test("certs: a host from what is typed, and the domain it is registered under", () => {
  const { run } = load();
  const hostOf = run("hostOf");
  assert.equal(hostOf("https://Glyx.org/templates/"), "glyx.org");
  assert.equal(hostOf("api.example.com:8443"), "api.example.com");
  assert.equal(hostOf("example.com."), "example.com");
  for (const bad of ["", "localhost", "not a host", "-x.com", "http://"]) assert.equal(hostOf(bad), null, bad);
  const reg = run("registered");
  assert.equal(reg("api.glyx.org"), "glyx.org");
  assert.equal(reg("shop.example.co.uk"), "example.co.uk");
  assert.equal(reg("tin.example.com.vn"), "example.com.vn");
  assert.equal(run("rdapBase")("glyx.org"), "https://rdap.publicinterestregistry.org/rdap/");
  assert.equal(run("rdapBase")("example.io"), null);
});

test("certs: the logged certificate that covers the host, valid now, ending last; a wildcard covers one level", () => {
  const { run } = load();
  const pick = (h, now = NOW) => plain(run("pickCert")(JSON.parse(CRT), h, now));
  const c = pick("glyx.org");
  assert.equal(c.ends, Date.UTC(2027, 0, 5, 8, 34, 43));
  assert.equal(c.issuer, "SSL Corporation");
  assert.equal(pick("www.glyx.org").ends, c.ends);
  assert.equal(pick("a.b.glyx.org"), null);
  assert.equal(pick("other.org"), null);
  // Before they were issued, none.
  assert.equal(pick("glyx.org", Date.UTC(2026, 9, 1)), null);
  assert.equal(run("issuerOf")("C=US, O=Let's Encrypt, CN=YE1"), "Let's Encrypt");
  // Cert Spotter's shape: dns_names, its issuer's friendly name; a revoked one left out.
  const spot = JSON.parse(SPOT);
  assert.deepEqual(plain(run("pickCert")(spot, "www.glyx.org", NOW)), { ends: Date.UTC(2027, 0, 5, 8, 34, 43), issuer: "SSL.com" });
  assert.deepEqual(plain(run("pickCert")(spot.map((c) => ({ ...c, revoked: true })), "glyx.org", NOW)), null);
});

test("certs: the domain's end from RDAP", () => {
  const { run } = load();
  assert.equal(run("rdapExpiry")(JSON.parse(RDAP)), Date.parse("2027-10-07T08:34:40.059Z"));
  assert.equal(run("rdapExpiry")({ events: [] }), null);
});

test("certs: a load: Cert Spotter first, crt.sh one request at a time when it fails, a wildcard asked there for a subdomain, each domain asked once, last time's certificate when both are down", async () => {
  const { run } = load();
  const asked = [];
  let open = 0;
  let most = 0;
  let spotDown = false;
  let crtDown = false;
  let rdapDown = false;
  const fetch = async (url) => {
    asked.push(url);
    const u = new URL(url);
    if (u.host === "api.certspotter.com") {
      if (spotDown) return { status: 429, text: "" };
      return { status: 200, text: u.searchParams.get("domain").endsWith("glyx.org") ? SPOT : "[]" };
    }
    if (u.host === "crt.sh") {
      open++;
      most = Math.max(most, open);
      await new Promise((r) => setTimeout(r, 5));
      open--;
      if (crtDown) return { status: 502, text: "" };
      const q = u.searchParams.get("q");
      // crt.sh finds www.glyx.org only through *.glyx.org.
      return { status: 200, text: q === "glyx.org" || q === "*.glyx.org" ? CRT : "[]" };
    }
    if (url.includes("publicinterestregistry")) return rdapDown ? { status: 502, text: "" } : { status: 200, text: RDAP };
    return { status: 404, text: "" };
  };
  const config = { domains: ["glyx.org", "www.glyx.org", "glyx.org", "tool.io", "nope"] };
  const data = plain(await run("load")({ config, fetch, now: NOW }));
  assert.equal(data.rows.length, 4);
  assert.equal(data.rows[0].domainEnds, Date.parse("2027-10-07T08:34:40.059Z"));
  assert.equal(data.rows[1].cert.issuer, "SSL.com");
  assert.equal(asked.filter((u) => u.includes("rdap")).length, 1);
  assert.ok(!asked.some((u) => u.startsWith("https://crt.sh/")), "crt.sh is not asked while Cert Spotter answers");
  assert.equal(data.rows[2].certError, "No valid certificate in the logs");
  assert.equal(data.rows[3].error, "Not a domain");
  // Cert Spotter over its limit: crt.sh, one at a time, with the wildcard for www.
  spotDown = true;
  asked.length = 0;
  const viaCrt = plain(await run("load")({ config, fetch, now: NOW }));
  assert.equal(most, 1, "crt.sh is asked one request at a time");
  assert.equal(viaCrt.rows[1].cert.ends, Date.UTC(2027, 0, 5, 8, 34, 43));
  assert.ok(asked.some((u) => u.startsWith("https://crt.sh/") && new URL(u).searchParams.get("q") === "*.glyx.org"));
  // Both down: the certificates found last time stay; one never found says the logs did not answer.
  crtDown = true;
  const again = plain(await run("load")({ config, fetch, prev: data, now: NOW }));
  assert.equal(again.rows[0].cert.ends, data.rows[0].cert.ends);
  assert.equal(again.rows[0].certError, "");
  assert.equal(again.rows[2].certError, "The certificate logs did not answer");
  // The registry down too: the domain's end as last read stays, and its warning with it; with
  // nothing read before there is none to keep.
  rdapDown = true;
  const dark = plain(await run("load")({ config, fetch, prev: data, now: NOW }));
  assert.equal(dark.rows[0].domainEnds, data.rows[0].domainEnds);
  assert.equal(plain(await run("load")({ config, fetch, now: NOW })).rows[0].domainEnds, null);
});

test("certs: reminders at the start of the warning window, each end once", () => {
  const { run } = load();
  const data = { rows: [
    { name: "glyx.org", domain: "glyx.org", cert: { ends: Date.UTC(2027, 0, 5) }, domainEnds: Date.UTC(2027, 9, 7) },
    { name: "www.glyx.org", domain: "glyx.org", cert: { ends: Date.UTC(2027, 0, 5) }, domainEnds: Date.UTC(2027, 9, 7) },
    { name: "soon.com", domain: "soon.com", cert: { ends: NOW + 5 * 86400000 }, domainEnds: null },
  ] };
  const r = plain(run("reminders")(data, { warnDays: 21 }, NOW));
  assert.deepEqual(r.map((x) => x.key), ["TLS:glyx.org", "TLS:www.glyx.org", "Domain:glyx.org"]);
  assert.equal(r[0].at, Date.UTC(2027, 0, 5) - 21 * 86400000);
  assert.equal(r[0].title, "TLS of glyx.org runs out in 21 days");
});

test("certs: the glance: the soonest end, warned inside the window", () => {
  const { run } = load({ locale: "vi" });
  const now = Date.now();
  const g = plain(run("glanceOf")({ rows: [
    { name: "a.com", cert: { ends: now + 40 * 86400000 }, domainEnds: now + 300 * 86400000 },
    { name: "b.com", cert: { ends: now + 10.5 * 86400000 }, domainEnds: null },
  ] }, { warnDays: 21 }));
  assert.equal(g.text, "10");
  assert.equal(g.sub, "b.com\nSSL 10 ngày");
  assert.equal(g.level, "warn");
});
