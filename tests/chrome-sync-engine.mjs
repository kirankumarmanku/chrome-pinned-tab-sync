// Two Chrome profiles sharing data through Chrome's own sync engine, using its
// built-in file-backed server instead of Google's. That server reads its file
// only at startup, so the profiles take turns, like a laptop and a desktop.
import { launch, page, temp, sleep, check, finish } from "./chrome.lib.mjs";
import { join } from "node:path";
import { readFileSync } from "node:fs";

const file = join(temp(), "sync.pb"), args = ["--enable-local-sync-backend", `--local-sync-backend-dir=${file}`];
const one = temp(), two = temp();
const use = async (profile, fn) => { const c = await launch(profile, args); try { await fn(c); await sleep(3500); } finally { await c.browser.close(); } };

await use(one, async (c) => {
  for (const n of "abc") await c.pin(page(n));
  await check("one: pins a, b, c", () => c.until("abc"));
  await sleep(6000);
});
await check("Chrome's sync engine stored them", () => { if (!readFileSync(file).includes("//b.localhost")) throw new Error("not in the sync file"); });
await use(two, async (c) => {
  await check("two: a new, empty profile receives a, b, c", () => c.until("abc"));
  await sleep(1000);
  await c.unpin("b"); await c.move("c", 0); await c.pin(page("d"));
  await check("two: unpins b, moves c first, adds d", () => c.until("cad"));
});
await use(one, async (c) => {
  await check("one: restarts and catches up", () => c.until("cad"));
  await sleep(1000);
  await c.close("d");
});
await use(two, async (c) => check("two: restarts and d is gone", () => c.until("ca")));
finish();
