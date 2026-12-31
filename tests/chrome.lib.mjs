// Runs the extension in real Chrome for Testing. Needs puppeteer:
//   PUPPETEER=/path/to/node_modules/puppeteer/lib/puppeteer/puppeteer.js
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { default: puppeteer } = await import(process.env.PUPPETEER || "puppeteer");

export const ext = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
// Chrome derives an unpacked extension's id from the manifest's key, or without one from its folder's path.
const key = JSON.parse(readFileSync(join(ext, "manifest.json"))).key;
export const id = createHash("sha256").update(key ? Buffer.from(key, "base64") : ext).digest("hex").slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const temp = () => mkdtempSync(join(tmpdir(), "pts-"));

const server = createServer((q, r) => { r.setHeader("content-type", "text/html"); r.end(`<title>Page ${q.headers.host.split(".")[0]}</title>hi`); });
await new Promise((r) => server.listen(0, "127.0.0.1", r));
server.unref();
export const page = (n) => `http://${n}.localhost:${server.address().port}/`;

export async function launch(profile, args = []) {
  const browser = await puppeteer.launch({
    headless: false, enableExtensions: true, userDataDir: profile, defaultViewport: null,
    ignoreDefaultArgs: ["--disable-sync"],
    args: ["--no-sandbox", "--no-first-run", `--load-extension=${ext}`, ...args],
  });
  const target = () => browser.waitForTarget((t) => t.url() === `chrome-extension://${id}/background.js`, { timeout: 15000 });
  const run = async (fn, ...a) => (await (await target()).worker()).evaluate(fn, ...a);
  const c = {
    browser, id, run,
    pins: () => run(async () => (await chrome.tabs.query({ pinned: true })).map((t) => new URL(t.pendingUrl || t.url).host.split(".")[0]).join("")),
    pin: (url) => run((url) => chrome.tabs.create({ url, pinned: true, active: false }), url),
    find: (name) => run(async (n) => (await chrome.tabs.query({ pinned: true })).find((t) => (t.pendingUrl || t.url).includes(`//${n}.`)).id, name),
    unpin: async (n) => run((id) => chrome.tabs.update(id, { pinned: false }), await c.find(n)),
    close: async (n) => run((id) => chrome.tabs.remove(id), await c.find(n)),
    move: async (n, index) => run((id, index) => chrome.tabs.move(id, { index }), await c.find(n), index),
    async until(want, ms = 15000) {
      let got;
      for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if ((got = await c.pins()) === want) return;
      throw new Error(`expected pins "${want}", have "${got}"`);
    },
  };
  return c;
}
let failed = 0;
export async function check(name, fn) {
  try { await fn(); console.log("ok   " + name); } catch (e) { failed++; console.log(`FAIL ${name}: ${e.message}`); }
}
export const finish = () => process.exit(failed ? 1 : 0);
