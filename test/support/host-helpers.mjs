// host.strings and host.el for the fake hosts of the widgets' tests, in one place. A page's
// `const T = host.strings(STR)` and `const el = host.el` then run in a test as they do in Glyx:
// the two functions are taken from sdk/glyx-sdk.js as they are written there (not written again
// here), over the fake's own `host.t` and the page's own document.
//
//   const win = { document, host: { t: (s) => s.en, ... } };
//   hostHelpers(win);
import { readFileSync } from "node:fs";

const SDK = readFileSync(new URL("../../sdk/glyx-sdk.js", import.meta.url), "utf8");
const EL = SDK.match(/\n  function el\(tag, className, \.\.\.children\) \{[\s\S]*?\n  \}\r?\n/)?.[0];
const STRINGS = SDK.match(/\n    strings: (\(table\) => .+),\r?\n/)?.[1];
if (!EL || !STRINGS) throw new Error("test/support/host-helpers.mjs: function el and host's strings were not found in sdk/glyx-sdk.js");

/**
 * Gives `page.host` the SDK's strings and el, and returns `page` (a fake page's globals:
 * { host, document }). The document is read when an element is made, so it may be set later.
 */
export function hostHelpers(page) {
  const document = { createElement: (tag) => page.document.createElement(tag) };
  const { host } = page;
  Object.assign(host, new Function("host", "document", `${EL}; return { el, strings: ${STRINGS} };`)(host, document));
  return page;
}
