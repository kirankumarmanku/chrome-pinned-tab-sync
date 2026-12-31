import { plan, moves } from "./core.js";

const SETTLE = globalThis.PTS_SETTLE ?? 5000; // let Chrome finish restoring tabs at startup
const DEBOUNCE = 700;
const DAY = 86400e3;

let timer = null, due = 0;
let queue = Promise.resolve();

function schedule(ms = DEBOUNCE) {
  const at = Date.now() + ms;
  // The latest wins, so a burst of tab events, or a grace period, ends in one run.
  if (timer && due > at) return;
  clearTimeout(timer);
  due = at;
  timer = setTimeout(() => {
    timer = null;
    queue = queue.then(run).catch((e) => report(e));
  }, ms);
}

async function report(error) {
  const text = error ? String(error.message || error) : "";
  if (error) console.error("Pinned Tab Sync:", error);
  await chrome.storage.local.set({ error: text });
  await chrome.action.setBadgeText({ text: error ? "!" : "" });
}

// One id per browser session. storage.session is emptied when Chrome restarts.
async function session() {
  let { sid, started } = await chrome.storage.session.get(["sid", "started"]);
  if (!sid) {
    sid = crypto.randomUUID();
    started = Date.now();
    await chrome.storage.session.set({ sid, started });
  }
  return { sid, started };
}

async function run() {
  const { sid, started } = await session();
  const early = started + SETTLE - Date.now();
  if (early > 0) return schedule(early);

  // Tabs before close records: a tab closed in between is then handled next
  // time, instead of looking as if it vanished.
  const tabs = await normalTabs();
  if (!tabs.length) return; // Chrome running with no window; opening one wakes us
  const records = await chrome.storage.session.get(null);
  const closed = {};
  for (const [k, v] of Object.entries(records)) if (k.startsWith("closed:")) closed[k.slice(7)] = v;
  const { state = { bindings: {}, order: [] } } = await chrome.storage.local.get("state");
  const shared = await chrome.storage.sync.get(null);

  const now = Date.now();
  const p = plan({ now, sid, state, tabs, closed, shared });

  // Shared list first. If Chrome refuses the write, stop with nothing changed here.
  if (Object.keys(p.set).length) await chrome.storage.sync.set(p.set);
  if (p.remove.length) await chrome.storage.sync.remove(p.remove);

  const next = p.state;
  const save = () => chrome.storage.local.set({ state: next });
  await save();

  for (const tabId of p.close) await closeTab(tabId);

  let failed = null;
  if (p.open.length) {
    const windowId = homeWindow(tabs, next.bindings);
    for (const id of p.open) {
      const b = next.bindings[id];
      const index = await openIndex(windowId, next.bindings, p.order, id);
      let tab;
      try {
        tab = await chrome.tabs.create({ windowId, url: b.u, pinned: true, active: false, index });
      } catch (e) {
        failed = e; // still in the shared list; tried again on the next run
        continue;
      }
      b.tabId = tab.id;
      b.auto = now;
      b.prev = b.last;
      b.last = b.u;
      await save();
    }
  }

  let again = p.again;
  try {
    const owner = new Map(Object.entries(next.bindings).map(([id, b]) => [b.tabId, id]));
    const after = await normalTabs();
    for (const w of new Set(after.map((t) => t.windowId))) {
      for (const m of moves(after.filter((t) => t.windowId === w), owner, p.order)) {
        await chrome.tabs.move(m.tabId, { index: m.index });
      }
    }
    next.order = p.order; // only once it's true here
  } catch (e) {
    again = 2000; // Chrome refuses moves while a tab is being dragged
  }
  await save();

  // Records for tabs we no longer track have been dealt with.
  const tracked = new Set(Object.values(next.bindings).map((b) => String(b.tabId)));
  const stale = Object.keys(closed).filter((t) => !tracked.has(t)).map((t) => "closed:" + t);
  if (stale.length) await chrome.storage.session.remove(stale);

  await chrome.storage.local.set({ skipped: p.skipped });
  await checkIn(shared, now);
  await report(failed);
  if (again) schedule(again);
}

async function normalTabs() {
  return chrome.tabs.query({ windowType: "normal" });
}

// New pins open where most pins already are, or else in the window with the most recent tab.
function homeWindow(tabs, bindings) {
  const mine = new Set(Object.values(bindings).map((b) => b.tabId));
  const score = {};
  for (const t of tabs) score[t.windowId] = (score[t.windowId] || 0) + (mine.has(t.id) ? 1000 : t.pinned ? 100 : 0);
  const recent = [...tabs].sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return recent.reduce((best, t) => (score[t.windowId] > score[best] ? t.windowId : best), recent[0].windowId);
}

async function openIndex(windowId, bindings, order, id) {
  const pinned = (await chrome.tabs.query({ windowId, pinned: true }));
  const rank = new Map(Object.entries(bindings).map(([x, b]) => [b.tabId, order.indexOf(x)]));
  const me = order.indexOf(id);
  const after = pinned.find((t) => (rank.get(t.id) ?? -1) > me);
  return after ? after.index : pinned.length;
}

async function closeTab(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    // Closing a window's only tab would close the window, or quit Chrome.
    const siblings = await chrome.tabs.query({ windowId: tab.windowId });
    if (siblings.length === 1) await chrome.tabs.create({ windowId: tab.windowId, active: false });
    // Unpin first: if the page asks "Leave site?" and the answer is to stay,
    // it's left as an ordinary tab and isn't mistaken for a new pin.
    await chrome.tabs.update(tabId, { pinned: false });
    await chrome.tabs.remove(tabId);
  } catch (e) {
    if (!/No tab with id/i.test(e.message)) throw e;
  }
}

// Lets the popup show which computers share the list, which is the only way to
// see that Chrome's sync is really on.
async function checkIn(shared, now) {
  let { device } = await chrome.storage.local.get("device");
  if (!device) await chrome.storage.local.set({ device: (device = crypto.randomUUID().slice(0, 8)) });
  const key = "dev:" + device;
  if (!(now - shared[key]?.s < DAY)) {
    const os = (await chrome.runtime.getPlatformInfo()).os;
    const n = { mac: "Mac", win: "Windows PC", cros: "Chromebook", linux: "Linux PC" }[os] || "Computer";
    await chrome.storage.sync.set({ [key]: { n, s: now } });
  }
  const gone = Object.keys(shared).filter((k) => k.startsWith("dev:") && now - shared[k].s > 60 * DAY);
  if (gone.length) await chrome.storage.sync.remove(gone);
}

chrome.tabs.onRemoved.addListener(async (tabId, info) => {
  await chrome.storage.session.set({ ["closed:" + tabId]: { w: info.isWindowClosing, at: Date.now() } });
  schedule();
});
chrome.tabs.onReplaced.addListener((added, old) => {
  queue = queue.then(async () => {
    const { state } = await chrome.storage.local.get("state");
    const b = Object.values(state?.bindings || {}).find((x) => x.tabId === old);
    if (b) { b.tabId = added; await chrome.storage.local.set({ state }); }
  });
  schedule();
});
chrome.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.pinned !== undefined || (tab.pinned && change.url)) schedule();
});
chrome.tabs.onCreated.addListener((tab) => tab.pinned && schedule());
chrome.tabs.onMoved.addListener(async (id) => {
  if ((await chrome.tabs.get(id).catch(() => null))?.pinned) schedule();
});
chrome.tabs.onAttached.addListener(() => schedule());
chrome.windows.onCreated.addListener(() => schedule(2000));
chrome.storage.sync.onChanged.addListener(() => schedule());
chrome.runtime.onStartup.addListener(() => schedule());
chrome.runtime.onInstalled.addListener(() => schedule());
chrome.alarms.onAlarm.addListener(() => schedule());
chrome.alarms.get("check").then((a) => a || chrome.alarms.create("check", { periodInMinutes: 10 }));
schedule();
