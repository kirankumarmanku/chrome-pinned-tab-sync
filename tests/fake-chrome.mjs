// A stand-in for Chrome that runs the real background.js, several computers at
// once, on one virtual clock. The sync rules follow Chromium's source
// (syncable_settings_storage.cc, sync_storage_backend.cc): the server's copy
// wins a first sync and deletes local keys it doesn't have, and uninstalling
// clears the extension's keys for everyone.
import { readFileSync } from "node:fs";
import * as core from "../core.js";

const source = readFileSync(new URL("../background.js", import.meta.url), "utf8")
  .replace(/^import .*$/m, "");
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

export class World {
  now = Date.UTC(2027, 0, 1);
  jobs = [];
  server = {};
  devices = [];
  errors = [];
  seq = 0;
  after(ms, fn, dev) { const j = { at: this.now + ms, n: this.seq++, fn, dev, epoch: dev?.epoch }; this.jobs.push(j); return j; }
  async flush() { for (let i = 0; i < 60; i++) await null; await new Promise((r) => setImmediate(r)); }
  async run(ms) {
    const end = this.now + ms;
    await this.flush();
    for (;;) {
      this.jobs.sort((a, b) => a.at - b.at || a.n - b.n);
      const j = this.jobs[0];
      if (!j || j.at > end) break;
      this.jobs.shift();
      this.now = Math.max(this.now, j.at);
      if (!j.dev || j.dev.epoch === j.epoch) j.fn();
      await this.flush();
    }
    this.now = end;
  }
  push(from, changes) {
    for (const [k, v] of Object.entries(changes)) v === undefined ? delete this.server[k] : (this.server[k] = clone(v));
    for (const d of this.devices) if (d !== from && d.online) this.after(300, () => d.online && d.pull());
  }
}

let ids = 1000;
export class Device {
  constructor(world, name) {
    Object.assign(this, { world, name, windows: [], local: {}, syncStore: {}, online: true, synced: false, epoch: 0, running: false, outbox: {}, creates: 0 });
    world.devices.push(this);
  }
  // --- storage
  area(get, onset) {
    const listeners = [];
    const write = (changes) => {
      const diff = {};
      const store = get();
      for (const [k, v] of Object.entries(changes)) {
        if (JSON.stringify(store[k]) === JSON.stringify(v)) continue;
        diff[k] = v;
        v === undefined ? delete store[k] : (store[k] = clone(v));
      }
      if (Object.keys(diff).length) { onset?.(diff); this.emit(listeners, diff); }
    };
    return {
      get: async (q) => {
        const s = clone(get());
        if (q === null) return s;
        if (typeof q === "string") return q in s ? { [q]: s[q] } : {};
        return Object.fromEntries(q.filter((k) => k in s).map((k) => [k, s[k]]));
      },
      set: async (o) => {
        if (onset) for (const [k, v] of Object.entries({ ...get(), ...o })) if ((k + JSON.stringify(v)).length > 8192) throw new Error("QUOTA_BYTES_PER_ITEM quota exceeded");
        if (onset && Object.keys({ ...get(), ...o }).length > 512) throw new Error("MAX_ITEMS quota exceeded");
        if (onset) this.world.syncWrites = (this.world.syncWrites || 0) + 1;
        write(o);
      },
      remove: async (k) => write(Object.fromEntries([].concat(k).map((x) => [x, undefined]))),
      onChanged: { addListener: (f) => listeners.push(f) },
      listeners,
      write,
    };
  }
  emit(list, ...args) { for (const f of list) this.world.after(1, () => f(...clone(args)), this); }
  pull() {
    const diff = {};
    for (const k of new Set([...Object.keys(this.syncStore), ...Object.keys(this.world.server)])) {
      if (k in this.outbox) continue;
      if (JSON.stringify(this.syncStore[k]) !== JSON.stringify(this.world.server[k])) diff[k] = this.world.server[k];
    }
    for (const [k, v] of Object.entries(diff)) v === undefined ? delete this.syncStore[k] : (this.syncStore[k] = clone(v));
    if (Object.keys(diff).length && this.running) this.emit(this.syncArea.listeners, diff);
  }
  goOnline() {
    this.online = true;
    const out = this.outbox; this.outbox = {};
    if (Object.keys(out).length) this.world.push(this, out);
    this.pull();
  }
  startSync() { // first sign-in on this computer
    this.synced = true;
    if (Object.keys(this.world.server).length) this.pull(); else this.world.push(this, this.syncStore);
  }
  // --- browser
  start(windows = [[]]) {
    this.epoch++;
    this.running = true;
    this.session = {};
    this.windows = [];
    this.ev = {};
    for (const urls of windows) this.openWindow(urls, true);
    const event = (n) => ({ addListener: (f) => (this.ev[n] ||= []).push(f) });
    this.syncArea = this.area(() => this.syncStore, (diff) => {
      if (!this.synced) return;
      this.online ? this.world.push(this, diff) : Object.assign(this.outbox, diff);
    });
    const dev = this;
    const chrome = {
      storage: { local: this.area(() => this.local), session: this.area(() => this.session), sync: this.syncArea },
      action: { setBadgeText: async () => {} },
      alarms: { onAlarm: event("alarm"), get: async () => null, create: async () => {} },
      runtime: { onStartup: event("startup"), onInstalled: event("installed"), getPlatformInfo: async () => ({ os: "mac" }) },
      windows: { onCreated: event("wcreated") },
      tabs: {
        onRemoved: event("removed"), onReplaced: event("replaced"), onUpdated: event("updated"), onCreated: event("created"), onMoved: event("moved"), onAttached: event("attached"),
        query: async (q) => dev.tabs().filter((t) => (q.windowId === undefined || t.windowId === q.windowId) && (q.pinned === undefined || t.pinned === q.pinned)),
        get: async (id) => dev.tabs().find((t) => t.id === id) || Promise.reject(new Error("No tab with id: " + id)),
        create: async (o) => { dev.creates++; return dev.create(o); },
        update: async (id, o) => { if (o.pinned === false) dev.unpin(id); },
        remove: async (id) => dev.close(id),
        move: async (id, { index }) => { if (dev.dragging) throw new Error("Tabs cannot be edited right now (user may be dragging a tab)."); dev.move(id, index); },
      },
    };
    const clock = class extends Date { static now() { return dev.world.now; } };
    const boot = new Function("chrome", "plan", "moves", "setTimeout", "clearTimeout", "Date", "console", source);
    boot(chrome, core.plan, core.moves,
      (fn, ms) => this.world.after(ms, fn, this),
      (j) => { const i = this.world.jobs.indexOf(j); if (i >= 0) this.world.jobs.splice(i, 1); },
      clock, { error: (...a) => this.world.errors.push([this.name, ...a]) });
    this.emit(this.ev.startup || []);
  }
  fire(n, ...a) { if (this.running && this.ev[n]) this.emit(this.ev[n], ...a); }
  tabs() { return this.windows.flatMap((w) => w.tabs.map((t, index) => ({ ...t, windowId: w.id, index }))); }
  openWindow(urls = [], quiet) {
    const w = { id: ids++, tabs: [] };
    this.windows.push(w);
    for (const u of urls) w.tabs.push({ id: ids++, url: u, title: u, pinned: true });
    w.tabs.push({ id: ids++, url: "chrome://newtab/", title: "New Tab", pinned: false, active: true });
    if (!quiet) this.fire("wcreated", { id: w.id });
    return w;
  }
  create({ windowId, url = "chrome://newtab/", pinned = false, index }) {
    const w = this.windows.find((x) => x.id === windowId);
    if (!w) throw new Error("No window with id: " + windowId);
    const t = { id: ids++, url, title: url, pinned };
    const n = w.tabs.filter((x) => x.pinned).length;
    w.tabs.splice(pinned ? Math.min(index ?? n, n) : w.tabs.length, 0, t);
    this.fire("created", t);
    return { ...t };
  }
  find(id) { for (const w of this.windows) { const t = w.tabs.find((x) => x.id === id); if (t) return [w, t]; } throw new Error("No tab with id: " + id); }
  unpin(id) { const [w, t] = this.find(id); if (!t.pinned) return; w.tabs.splice(w.tabs.indexOf(t), 1); t.pinned = false; w.tabs.splice(w.tabs.filter((x) => x.pinned).length, 0, t); this.fire("updated", id, { pinned: false }, t); }
  close(id) { const [w, t] = this.find(id); w.tabs.splice(w.tabs.indexOf(t), 1); this.fire("removed", id, { isWindowClosing: false }); }
  move(id, index) { const [w, t] = this.find(id); w.tabs.splice(w.tabs.indexOf(t), 1); w.tabs.splice(Math.min(index, w.tabs.filter((x) => x.pinned).length), 0, t); this.fire("moved", id); }
  navigate(id, url) { const [, t] = this.find(id); t.url = url; this.fire("updated", id, { url }, t); }
  closeWindow(w) { this.windows.splice(this.windows.indexOf(w), 1); for (const t of w.tabs) this.fire("removed", t.id, { isWindowClosing: true }); }
  // What a person does
  pin(url, w = this.windows[0]) { return this.create({ windowId: w.id, url, pinned: true }).id; }
  tab(url) { return this.tabs().find((t) => t.pinned && t.url === url)?.id; }
  get pins() { return this.tabs().filter((t) => t.pinned).map((t) => t.url); }
  // Chrome closes its windows one at a time, then the extension stops.
  async quit(ms = 200) {
    const saved = this.windows.map((w) => w.tabs.filter((t) => t.pinned).map((t) => t.url));
    while (this.windows.length) { this.closeWindow(this.windows[0]); await this.world.run(ms); }
    this.crash();
    return saved;
  }
  crash() { this.epoch++; this.running = false; this.windows = []; }
  uninstall() { this.syncArea.write(Object.fromEntries(Object.keys(this.syncStore).map((k) => [k, undefined]))); this.epoch++; this.ev = {}; this.local = {}; }
}
