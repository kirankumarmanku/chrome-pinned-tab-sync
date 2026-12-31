import test from "node:test";
import assert from "node:assert/strict";
import { World, Device } from "./fake-chrome.mjs";

const A = "https://a.example/", B = "https://b.example/", C = "https://c.example/", D = "https://d.example/";
const eq = (d, want, m) => assert.deepEqual(d.pins, want, `${d.name}: ${m || ""}`);
const live = (w) => Object.entries(w.server).filter(([k, v]) => k.startsWith("p:") && v.u).map(([, v]) => v.u).sort();

async function pair(first = [[A, B, C]], second = [[]]) {
  const w = new World(), one = new Device(w, "one"), two = new Device(w, "two");
  one.start(first); one.startSync(); await w.run(20000);
  two.start(second); two.startSync(); await w.run(20000);
  return { w, one, two };
}
const done = (w) => assert.deepEqual(w.errors, []);

test("a new, empty computer receives the pins and wipes nothing", async () => {
  const { w, one, two } = await pair();
  eq(two, [A, B, C]); eq(one, [A, B, C]); done(w);
});

test("joining with different pins keeps both sets", async () => {
  const { w, one, two } = await pair([[A, B]], [[B, C]]);
  eq(one, [A, B, C]); assert.deepEqual([...two.pins].sort(), [A, B, C]); eq(two, one.pins); done(w);
});

test("first sync arriving after this computer already saved its pins", async () => {
  const w = new World(), one = new Device(w, "one"), two = new Device(w, "two");
  one.start([[A]]); one.startSync(); await w.run(20000);
  two.start([[B, C]]); await w.run(20000); // not signed in yet: saved locally only
  two.startSync(); await w.run(20000);     // Chrome deletes those local keys now
  assert.deepEqual([...two.pins].sort(), [A, B, C]); eq(one, two.pins); done(w);
});

test("pin, unpin and close carry over", async () => {
  const { w, one, two } = await pair();
  one.pin(D); await w.run(9000); eq(two, [A, B, C, D]);
  two.unpin(two.tab(B)); await w.run(9000); eq(one, [A, C, D]);
  assert.ok(two.tabs().some((t) => t.url === B && !t.pinned), "unpinned tab stays open where it was unpinned");
  assert.ok(!one.tabs().some((t) => t.url === B), "and closes on the other");
  one.close(one.tab(A)); await w.run(9000); eq(two, [C, D]);
  one.pin(A); await w.run(9000); eq(two, [C, D, A], "a removed page can be pinned again"); done(w);
});

test("a change made here is not echoed back and forth", async () => {
  const { w, one, two } = await pair();
  one.pin(D); await w.run(9000);
  const writes = w.syncWrites, opened = one.creates + two.creates;
  await w.run(3600e3);
  assert.equal(w.syncWrites, writes); assert.equal(one.creates + two.creates, opened); done(w);
});

test("reordering carries over, in both directions", async () => {
  const { w, one, two } = await pair();
  one.move(one.tab(C), 0); await w.run(9000); eq(two, [C, A, B]);
  two.move(two.tab(C), 2); await w.run(9000); eq(one, [A, B, C]); eq(two, [A, B, C]); done(w);
});

test("a move refused because a tab is being dragged is retried", async () => {
  const { w, one, two } = await pair();
  two.dragging = true; one.move(one.tab(C), 0); await w.run(9000); eq(two, [A, B, C]);
  two.dragging = false; await w.run(9000); eq(two, [C, A, B]); eq(one, [C, A, B]); done(w);
});

test("quitting and restarting is not unpinning", async () => {
  const { w, one, two } = await pair();
  const saved = await one.quit(); await w.run(60000); eq(two, [A, B, C]);
  one.start(saved); await w.run(20000); eq(one, [A, B, C]); eq(two, [A, B, C]); done(w);
});

test("slow quit with several windows is not unpinning", async () => {
  const { w, one, two } = await pair([[A, B], [C]]);
  const saved = await one.quit(5000); await w.run(60000); eq(two, [A, B, C]);
  one.start(saved); await w.run(20000); assert.deepEqual([...one.pins].sort(), [A, B, C]); eq(two, [A, B, C]); done(w);
});

test("a crash that loses the tabs brings the pins back", async () => {
  const { w, one, two } = await pair();
  one.crash(); one.start([[]]); await w.run(20000); eq(one, [A, B, C]); eq(two, [A, B, C]); done(w);
});

test("then pressing Restore doesn't leave doubles", async () => {
  const { w, one, two } = await pair();
  one.navigate(one.tab(A), A + "inbox/7"); await w.run(3000);
  one.crash(); one.start([[]]); await w.run(20000);
  one.openWindow([A + "inbox/7", B, C]); await w.run(20000);
  assert.deepEqual([...one.pins].sort(), [A + "inbox/7", B, C]); eq(two, [A, B, C]); done(w);
});

test("pins removed elsewhere while this computer was off close at startup", async () => {
  const { w, one, two } = await pair();
  const saved = await one.quit(); two.close(two.tab(B)); await w.run(9000);
  one.pull(); one.start(saved); await w.run(20000); eq(one, [A, C]); eq(two, [A, C]); done(w);
});

test("closing one of two windows moves its pins to the other", async () => {
  const { w, one, two } = await pair([[A], [B, C]]);
  one.closeWindow(one.windows[1]); await w.run(20000);
  assert.deepEqual([...one.pins].sort(), [A, B, C]); eq(two, [A, B, C]); done(w);
});

test("closing the last window (Mac) changes nothing until one opens", async () => {
  const { w, one, two } = await pair();
  one.closeWindow(one.windows[0]); await w.run(60000); eq(two, [A, B, C]);
  one.openWindow([]); await w.run(20000); eq(one, [A, B, C]); done(w);
});

test("pins spread over two windows stay put and don't fight over order", async () => {
  const { w, one, two } = await pair([[A, C], [B, D]]);
  assert.equal(two.pins.length, 4);
  const writes = w.syncWrites; await w.run(600e3); assert.equal(w.syncWrites, writes);
  two.move(two.tab(D), 0); await w.run(9000);
  assert.deepEqual(one.windows.map((x) => x.tabs.filter((t) => t.pinned).length), [2, 2]); done(w);
});

test("browsing inside a pin, or a redirect, isn't a new pin", async () => {
  const { w, one, two } = await pair();
  one.navigate(one.tab(A), "https://login.example/?next=a"); await w.run(9000); eq(two, [A, B, C]);
  const saved = await one.quit(); one.start(saved); await w.run(20000);
  eq(one, ["https://login.example/?next=a", B, C]); eq(two, [A, B, C]);
  one.close(one.tabs().find((t) => t.pinned).id); await w.run(9000); eq(two, [B, C]); done(w);
});

test("two copies of a page: one syncs, closing one keeps the other", async () => {
  const { w, one, two } = await pair();
  one.pin(A); await w.run(9000); eq(two, [A, B, C]); assert.equal(one.local.skipped[0].why, "duplicate");
  one.close(one.tab(A)); await w.run(9000); assert.ok(two.pins.includes(A)); assert.equal(one.pins.length, 3);
  two.close(two.tab(A)); await w.run(9000); assert.ok(!one.pins.includes(A)); done(w);
});

test("Chrome's own pages stay on this computer", async () => {
  const { w, one, two } = await pair();
  one.pin("chrome://settings/"); one.pin("file:///tmp/x.html"); await w.run(9000);
  eq(two, [A, B, C]); eq(one, [A, B, C, "chrome://settings/", "file:///tmp/x.html"]); assert.equal(one.local.skipped.length, 2); done(w);
});

test("both computers change at once, one offline", async () => {
  const { w, one, two } = await pair();
  two.online = false;
  one.close(one.tab(A)); one.pin(D); two.pin("https://e.example/"); two.pin(D); two.move(two.tab(C), 0);
  await w.run(20000); two.goOnline(); await w.run(20000);
  assert.deepEqual([...one.pins].sort(), [B, C, D, "https://e.example/"]); eq(two, one.pins); done(w);
});

test("uninstalling on one computer doesn't unpin on the other", async () => {
  const { w, one, two } = await pair();
  one.uninstall(); await w.run(20000);
  eq(two, [A, B, C]); assert.deepEqual(live(w), [A, B, C]); done(w);
});

test("the last tab in a window is replaced, so removing it doesn't close Chrome", async () => {
  const { w, one, two } = await pair([[A]]);
  two.close(two.tabs().find((t) => !t.pinned).id); await w.run(3000);
  one.close(one.tab(A)); await w.run(9000);
  assert.equal(two.tabs().length, 1); eq(two, []); done(w);
});

test("random use on three computers always ends with matching pins", async () => {
  let seed = Number(process.env.SEED || 7);
  const r = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, Math.floor((seed / 0x7fffffff) * n) % n);
  for (let round = 0; round < 250; round++) {
    const w = new World(), ds = [0, 1, 2].map((i) => new Device(w, "d" + i));
    const url = () => `https://site${r(9)}.example/`;
    for (const d of ds) { d.start([[...new Set([url(), url()])]]); d.startSync(); await w.run(r(9000)); }
    const log = [], pinned = new Set(ds.flatMap((d) => d.pins)), gone = new Set();
    const drop = (d, t) => gone.add(Object.values(d.local.state?.bindings || {}).find((b) => b.tabId === t.id)?.u || t.url);
    for (let i = 0; i < 25; i++) {
      const d = ds[r(3)], pins = d.tabs().filter((t) => t.pinned), t = pins[r(pins.length || 1)];
      const op = r(12); log.push([d.name, op]);
      if (op < 3) { const u = url(); if (d.windows.length && !d.pins.includes(u)) { pinned.add(u); d.pin(u, d.windows[r(d.windows.length)]); } }
      else if (op === 3 && t) { drop(d, t); d.close(t.id); }
      else if (op === 4 && t) { drop(d, t); d.unpin(t.id); }
      else if (op < 7 && t) d.move(t.id, r(4));
      else if (op === 7) { const s = await d.quit(r(6000)); await w.run(r(9000)); d.pull(); d.start(s.length ? s : [[]]); }
      else if (op === 8) d.online ? (d.online = false) : d.goOnline();
      else if (op === 9) { if (d.windows.length < 3) d.openWindow([]); }
      else if (op === 10 && d.windows.length > 1) d.closeWindow(d.windows[1]);
      else if (op === 11 && t) {
        // Browsed away before it was ever recorded: it's the later page that is pinned.
        if (!Object.values(d.local.state?.bindings || {}).some((b) => b.tabId === t.id)) pinned.delete(t.url);
        d.navigate(t.id, t.url + "x" + i);
      }
      await w.run(r(2) ? r(1500) : 15000);
    }
    for (const d of ds) if (!d.online) d.goOnline();
    await w.run(120000);
    const want = live(w), m = `round ${round} ${JSON.stringify(log)}`;
    for (const u of pinned) if (!gone.has(u)) assert.ok(want.includes(u), `${u} was lost though nobody removed it, ${m}`);
    for (const d of ds) {
      const b = Object.values(d.local.state.bindings);
      assert.deepEqual(b.map((x) => x.u).sort(), want, m);
      assert.ok(b.every((x) => d.tabs().some((t) => t.id === x.tabId && t.pinned)), m);
      assert.equal(new Set(b.map((x) => x.tabId)).size, b.length, m);
      if (d.windows.length === 1) {
        const byTab = new Map(b.map((x) => [x.tabId, x.u]));
        d.seq = d.tabs().filter((t) => byTab.has(t.id)).map((t) => byTab.get(t.id));
      }
    }
    const single = ds.filter((d) => d.windows.length === 1);
    for (const d of single) assert.deepEqual(d.seq, single[0].seq, "order " + m);
    const writes = w.syncWrites; await w.run(600e3); assert.equal(w.syncWrites, writes, "quiet " + m);
    assert.deepEqual(w.errors, [], m);
  }
});
