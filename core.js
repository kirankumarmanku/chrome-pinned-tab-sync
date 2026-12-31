// The sync decision, with no Chrome calls in it so it can be tested on its own.
//
// It is a three-way merge:
//   base   = what this computer last had (state.bindings, state.order)
//   local  = the tabs open here now
//   shared = chrome.storage.sync, which Chrome copies between computers
//
// Shared keys:
//   p:<id>   {u: url, t: title, c: created}   a pinned tab
//   p:<id>   {d: time}                        a pin that was removed (tombstone)
//   order    [id, ...]
//   dev:<id> {n: name, s: last seen}          only shown in the popup
//
// A removal is always an explicit tombstone. A key that simply disappears is
// NOT a removal: Chrome drops local keys on a first sync, and clears the
// extension's keys everywhere when it is uninstalled on one computer.

export const TOMBSTONE_DAYS = 90;
export const MAX_TOMBSTONES = 150;
const DAY = 86400e3;
const MAX_ITEM_BYTES = 7500; // Chrome allows 8,192 per item, key included
const WINDOW_CLOSE_GRACE = 3000; // quitting Chrome also looks like this
const MISSING_GRACE = 1500; // the close event can trail the tab list
const AUTO_OPEN_DUP_WINDOW = 10 * 60e3;

export const isSyncable = (url) =>
  /^https?:\/\//i.test(url || "") && new TextEncoder().encode(url).length < MAX_ITEM_BYTES - 400;

// The id comes from the address, so two computers pinning the same page at the
// same moment write the same key and end up with one pin.
export function idOf(url) {
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(url)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h.toString(36);
}

const noHash = (u) => (u || "").split("#")[0];
const origin = (u) => { try { return new URL(u).origin; } catch { return ""; } };
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// Shared order, then anything it doesn't mention, oldest first. Every computer
// computes the same answer, so none has to write a "corrected" order back.
export function effectiveOrder(order, live) {
  const seen = new Set();
  const out = [];
  for (const id of order || []) if (live[id] && !seen.has(id)) { seen.add(id); out.push(id); }
  const rest = Object.keys(live).filter((id) => !seen.has(id));
  rest.sort((a, b) => (live[a].c || 0) - (live[b].c || 0) || (a < b ? -1 : 1));
  return out.concat(rest);
}

/**
 * @param now     ms
 * @param sid     id of this browser session; tab ids mean nothing across sessions
 * @param state   {bindings: {id: {u,t,c,tabId,sid,last,...}}, order: [id]}
 * @param tabs    every tab in normal windows: {id, windowId, index, pinned, url, pendingUrl, title, active}
 * @param closed  {tabId: {w: closed with its window, at}}
 * @param shared  everything in storage.sync
 */
export function plan({ now, sid, state, tabs, closed, shared }) {
  const set = {}, remove = [], close = [], open = [], skipped = [];
  let again = 0;
  const retry = (ms) => { again = again ? Math.min(again, ms) : ms; };

  const live = {}, dead = {};
  for (const [k, v] of Object.entries(shared)) {
    if (!k.startsWith("p:") || !v) continue;
    if (v.d) dead[k.slice(2)] = v.d;
    else if (isSyncable(v.u)) live[k.slice(2)] = v;
  }

  const byId = new Map(tabs.map((t) => [t.id, t]));
  const used = new Set();
  const free = () => tabs.filter((t) => t.pinned && !used.has(t.id));
  const urls = (t) => [t.url, t.pendingUrl].filter(Boolean);
  const bind = {};
  const attach = (id, b, t) => {
    used.add(t.id);
    const last = isSyncable(t.url) ? t.url : b.last || b.u;
    bind[id] = { ...b, tabId: t.id, sid, last };
    delete bind[id].missAt;
  };

  // 1. What happened here to each pin we knew about?
  const removed = [], lost = [], waiting = new Set();
  for (const [id, b] of Object.entries(state.bindings)) {
    const known = b.tabId != null && b.sid === sid;
    const t = known && byId.get(b.tabId);
    if (t) { t.pinned ? attach(id, b, t) : removed.push(id); continue; }
    const c = known && closed[b.tabId];
    if (c && !c.w) { removed.push(id); continue; }
    lost.push(id); // restart, closed window, or no explanation: never a removal
    if (c && now - c.at < WINDOW_CLOSE_GRACE) { waiting.add(id); retry(WINDOW_CLOSE_GRACE); }
    if (known && !c) {
      const missAt = b.missAt || now;
      bind[id] = { ...b, missAt };
      if (now - missAt < MISSING_GRACE) { waiting.add(id); retry(MISSING_GRACE); }
    }
  }

  // Find lost pins again among the pinned tabs that are open, best match first.
  const tiers = [
    (t, b) => t.url === b.last,
    (t, b) => urls(t).includes(b.u),
    (t, b) => urls(t).some((u) => noHash(u) === noHash(b.last) || noHash(u) === noHash(b.u)),
    (t, b) => b.sid !== sid && origin(t.url) && origin(t.url) === origin(b.last || b.u),
  ];
  let unmatched = lost;
  for (const tier of tiers) {
    unmatched = unmatched.filter((id) => {
      const b = state.bindings[id];
      const t = free().find((x) => tier(x, b));
      if (t) attach(id, b, t);
      return !t;
    });
  }
  for (const id of unmatched) {
    const b = bind[id] || state.bindings[id];
    bind[id] = waiting.has(id) ? b : { ...b, tabId: null, sid };
  }

  // 2. Removed here: say so, unless a second copy of the same page is still pinned.
  for (const id of removed) {
    const b = state.bindings[id];
    const dup = free().find((t) => t.url === b.u);
    if (dup) attach(id, b, dup);
    else {
      if (!dead[id]) { set["p:" + id] = { d: now }; dead[id] = now; }
      delete live[id];
    }
  }

  // 3. Pins we have, checked against the shared list.
  for (const [id, b] of Object.entries(bind)) {
    if (dead[id]) {
      if (b.tabId != null && byId.has(b.tabId)) close.push(b.tabId);
      for (const t of free()) if (t.url === b.u) { used.add(t.id); close.push(t.id); }
      delete bind[id];
    } else if (!live[id]) {
      live[id] = set["p:" + id] = { u: b.u, t: b.t, c: b.c };
    } else Object.assign(b, { u: live[id].u, t: live[id].t, c: live[id].c });
  }

  // 4. Pinned tabs we haven't seen before.
  const hasTab = (id) => bind[id] && (bind[id].tabId != null && byId.has(bind[id].tabId) || waiting.has(id));
  const fresh = [];
  for (const t of free()) {
    const pending = t.pendingUrl && t.pendingUrl !== t.url;
    let id = urls(t).map(idOf).find((x) => live[x] && !hasTab(x));
    id ||= Object.keys(live).find((x) => !hasTab(x) && urls(t).some((u) => noHash(u) === noHash(live[x].u)));
    if (id) { attach(id, { ...bind[id], ...live[id] }, t); continue; }

    // We reopened a missing pin, and then Chrome's own "Restore" brought it back.
    id = Object.keys(bind).find((x) => bind[x].auto && now - bind[x].auto < AUTO_OPEN_DUP_WINDOW &&
      !byId.get(bind[x].tabId)?.active &&
      (t.url === bind[x].prev || t.url === bind[x].u));
    if (id) {
      close.push(bind[id].tabId);
      const { auto, prev, ...b } = bind[id];
      attach(id, b, t);
      continue;
    }

    if (pending) continue; // no address yet; its load event brings us back
    if (!isSyncable(t.url)) { skipped.push({ url: t.url, title: t.title, why: "page" }); continue; }
    id = idOf(t.url);
    if (live[id]) { skipped.push({ url: t.url, title: t.title, why: "duplicate" }); continue; }
    const item = { u: t.url, t: (t.title || "").slice(0, 80), c: now + fresh.length };
    live[id] = set["p:" + id] = item;
    delete dead[id];
    attach(id, item, t);
    fresh.push(id);
  }

  // 5. Shared pins that aren't open here.
  for (const id of Object.keys(live)) {
    if (hasTab(id)) continue;
    bind[id] = { ...bind[id], ...live[id], tabId: null, sid };
    bind[id].last ||= live[id].u;
    open.push(id);
  }

  // 6. Order. Each window's pins only move among the places they already hold,
  // so pins spread over several windows don't fight each other.
  const owner = new Map(Object.entries(bind).filter(([, b]) => b.tabId != null).map(([id, b]) => [b.tabId, id]));
  const windows = new Map();
  for (const t of [...tabs].sort((a, b) => a.index - b.index)) {
    if (!t.pinned || !owner.has(t.id) || close.includes(t.id)) continue;
    if (!windows.has(t.windowId)) windows.set(t.windowId, []);
    windows.get(t.windowId).push(owner.get(t.id));
  }
  const base = state.order || [];
  const sharedOrder = shared.order || (base.length ? base : null);
  const isFresh = new Set(fresh);
  const before = effectiveOrder(sharedOrder, live);
  const order = before.filter((id) => !isFresh.has(id));
  for (const seq of windows.values()) {
    const here = seq.filter((id) => base.includes(id) && order.includes(id));
    if (!same(here, base.filter((id) => here.includes(id)))) {
      const slots = order.map((id, i) => (here.includes(id) ? i : -1)).filter((i) => i >= 0);
      slots.forEach((slot, i) => { order[slot] = here[i]; });
    }
  }
  for (const seq of windows.values()) {
    seq.forEach((id, i) => {
      if (!isFresh.has(id)) return;
      const next = seq.slice(i + 1).find((x) => order.includes(x));
      if (i > 0) order.splice(order.indexOf(seq[i - 1]) + 1, 0, id);
      else if (next) order.splice(order.indexOf(next), 0, id);
      else order.push(id);
    });
  }
  if (!same(order, before) || (!shared.order && order.length)) set.order = order;

  // 7. Forget old removals.
  const graves = Object.keys(dead).sort((a, b) => dead[b] - dead[a]);
  graves.forEach((id, i) => {
    if (i < MAX_TOMBSTONES && now - dead[id] < TOMBSTONE_DAYS * DAY) return;
    if (("p:" + id) in shared) remove.push("p:" + id);
    delete set["p:" + id];
  });

  return { set, remove, close, open, order, skipped, again, state: { bindings: bind, order: base } };
}

// Moves that put one window's synced pins in the shared order, leaving pins
// that aren't synced where they are.
export function moves(windowTabs, owner, order) {
  const pinned = windowTabs.filter((t) => t.pinned).sort((a, b) => a.index - b.index).map((t) => t.id);
  const rank = (tabId) => order.indexOf(owner.get(tabId));
  const mine = pinned.filter((t) => rank(t) >= 0).sort((a, b) => rank(a) - rank(b));
  const want = pinned.map((t) => (rank(t) >= 0 ? mine.shift() : t));
  const out = [], cur = [...pinned];
  want.forEach((tabId, i) => {
    if (cur[i] === tabId) return;
    cur.splice(cur.indexOf(tabId), 1);
    cur.splice(i, 0, tabId);
    out.push({ tabId, index: i });
  });
  return out;
}
