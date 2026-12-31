// Two real Chromes open at the same time. Only the trip between them is
// simulated: this script copies storage.sync changes across, as Google would.
import { launch, page, temp, sleep, check, finish, ext } from "./chrome.lib.mjs";

const [one, two] = await Promise.all([launch(temp()), launch(temp())]);
let stop = false;
const snap = (c) => c.run(() => chrome.storage.sync.get(null));
const relay = (async () => {
  let base = {};
  while (!stop) {
    for (const [from, to] of [[one, two], [two, one]]) {
      const now = await snap(from), set = {}, del = [];
      for (const k of new Set([...Object.keys(now), ...Object.keys(base)])) {
        if (JSON.stringify(now[k]) === JSON.stringify(base[k])) continue;
        k in now ? (set[k] = now[k]) : del.push(k);
      }
      if (Object.keys(set).length || del.length) await to.run(async (s, d) => { await chrome.storage.sync.set(s); await chrome.storage.sync.remove(d); }, set, del);
      base = { ...base, ...set }; for (const k of del) delete base[k];
    }
    await sleep(300);
  }
})();
const both = async (want) => { await Promise.all([one.until(want), two.until(want)]); await sleep(1500); await Promise.all([one.until(want, 500), two.until(want, 500)]); };

await sleep(5500);
for (const n of "abc") await one.pin(page(n));
await check("pinning on one opens on two", () => both("abc"));
await two.unpin("b"); await check("unpinning on two closes on one", () => both("ac"));
await one.move("c", 0); await check("reordering on one", () => both("ca"));
await two.move("c", 1); await check("reordering on two", () => both("ac"));
await one.close("a"); await check("closing on one", () => both("c"));
await Promise.all([one.pin(page("d")), two.pin(page("d")), two.pin(page("e"))]);
await check("both pin the same page at once: one copy", async () => { await sleep(3000); const p = await one.pins(); if ([...p].sort().join("") !== "cde") throw new Error(p); await both(p); });

const order = await one.pins();
await check("closing a whole window keeps its pins", async () => {
  const w = await one.run(async () => { const old = (await chrome.windows.getAll())[0].id; await chrome.windows.create({}); await chrome.windows.remove(old); return old; });
  await sleep(1500); if (await two.pins() !== order) throw new Error("two lost pins: " + await two.pins());
  await both(order);
});
await check("removing a window's only tab leaves the window open", async () => {
  await two.run(async () => { for (const t of await chrome.tabs.query({ pinned: false })) await chrome.tabs.remove(t.id); });
  for (const n of order) await one.close(n);
  await both("");
  if (!(await two.run(async () => (await chrome.windows.getAll()).length))) throw new Error("window closed");
});
await one.pin(page("a")); await one.run(() => chrome.tabs.create({ url: "chrome://version", pinned: true, active: false })); await one.pin(page("f"));
await sleep(5000);
await check("Chrome's own page stays on one", async () => { const p = await two.pins(); if (p !== "af") throw new Error(p); });

const pop = await one.browser.newPage();
await pop.setViewport({ width: 332, height: 330 });
await pop.goto(`chrome-extension://${one.id}/popup.html`); await sleep(500);
console.log("popup:", (await pop.evaluate(() => document.body.innerText)).replace(/\n+/g, " | "));
if (process.env.SHOT) await pop.screenshot({ path: process.env.SHOT });
for (const c of [one, two]) console.log("error:", JSON.stringify(await c.run(() => chrome.storage.local.get("error"))));
stop = true; await relay;
await Promise.all([one.browser.close(), two.browser.close()]);
finish();
