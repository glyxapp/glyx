// node --test test/shell/error-report.test.mjs
// The main window's uncaught errors (error-report.js): what goes to glyx.log, how often, and
// that the user hears of it once.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { errorReporter, errorLine, rejectionLine, MAX_LINES, watchErrors } from "../../src/error-report.js";

const reporter = () => {
  const rec = { logged: [], said: 0 };
  return { rec, report: errorReporter({ log: (t) => rec.logged.push(t), say: () => rec.said++ }) };
};

test("an error is logged and said once; the same line twice in a row is logged once", () => {
  const { rec, report } = reporter();
  report("error: a");
  report("error: a");
  report("error: b");
  report("error: a");
  assert.deepEqual(rec.logged, ["error: a", "error: b", "error: a"]);
  assert.equal(rec.said, 1);
});

test(`at most ${MAX_LINES} lines a session, each cut to 500 characters`, () => {
  const { rec, report } = reporter();
  for (let i = 0; i < MAX_LINES + 15; i++) report(`error: ${i}`);
  assert.equal(rec.logged.length, MAX_LINES);
  const long = reporter();
  long.report("x".repeat(2000));
  assert.equal(long.rec.logged[0].length, 500);
});

test("a refusal of the host's that nobody caught is logged, not said; an error after it still is", () => {
  const { rec, report } = reporter();
  report("rejected: too many openUrl calls", true);
  assert.deepEqual(rec, { logged: ["rejected: too many openUrl calls"], said: 0 });
  report("rejected: x is not a function");
  assert.equal(rec.said, 1);
  // watchErrors takes a rejection for the host's unless it is an Error.
  const heard = {};
  const before = { addEventListener: globalThis.addEventListener, document: globalThis.document };
  globalThis.addEventListener = (type, fn) => (heard[type] = fn);
  let said = 0;
  globalThis.document = { get body() { said++; throw new Error("no page in a test"); }, querySelector() { said++; throw new Error("no page in a test"); } };
  try {
    watchErrors(async () => {});
    heard.unhandledrejection({ reason: { code: "RATE_LIMITED", message: "too many" } });
    assert.equal(said, 0, "the toast was not asked for");
    heard.unhandledrejection({ reason: new TypeError("x is not a function") });
    assert.ok(said > 0, "the toast was asked for");
  } finally {
    Object.assign(globalThis, before);
  }
});

test("Chromium's ResizeObserver notice is neither logged nor said", () => {
  const { rec, report } = reporter();
  report("error: ResizeObserver loop completed with undelivered notifications.");
  report("error: ResizeObserver loop limit exceeded");
  assert.deepEqual(rec, { logged: [], said: 0 });
});

test("the lines name the message, and the file and line when the browser gives them", () => {
  assert.equal(errorLine({ message: "x is not a function", filename: "tauri://localhost/main.js", lineno: 12 }), "error: x is not a function (main.js:12)");
  assert.equal(errorLine({}), "error: Error");
  assert.equal(rejectionLine(new Error("no layout")), "rejected: no layout");
  assert.equal(rejectionLine("plain"), "rejected: plain");
});

test("watchErrors listens for both events and writes to glyx.log as the main window", async () => {
  const heard = {};
  const invoked = [];
  const before = { addEventListener: globalThis.addEventListener, document: globalThis.document };
  globalThis.addEventListener = (type, fn) => (heard[type] = fn);
  // No document: the toast cannot be drawn, which must not stop the line from being logged.
  globalThis.document = undefined;
  try {
    const report = watchErrors(async (cmd, args) => invoked.push([cmd, args]));
    heard.error({ message: "boom", filename: "x/main.js", lineno: 3 });
    heard.unhandledrejection({ reason: { message: "late" } });
    report(new Error("first load"));
    assert.deepEqual(invoked, [
      ["screen_log", { label: "main", message: "error: boom (main.js:3)" }],
      ["screen_log", { label: "main", message: "rejected: late" }],
      ["screen_log", { label: "main", message: "rejected: first load" }],
    ]);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("main.js catches its first load and the reload of glyx.yml", () => {
  // As LF, whatever the checkout wrote (core.autocrlf).
  const main = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.match(main, /const reportError = watchErrors\(invoke\);/);
  assert.match(main, /listen\("glyx:config", \(\) => load\(\)\.catch\(reportError\)\);/);
  assert.match(main, /\nload\(\)\n  \.then\([^\n]*\n  \.then\([^\n]*\n  \.catch\(reportError\);\n$/);
});
