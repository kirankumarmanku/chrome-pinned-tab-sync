import { effectiveOrder } from "./core.js";

const $ = (id) => document.getElementById(id);
const host = (url) => { try { return new URL(url).host || url; } catch { return url; } };
const label = (t, u) => (t && !t.includes("://") && !u.includes(t) ? t : host(u));

function fill(list, rows) {
  list.replaceChildren(...rows.map(({ text, note, title }) => {
    const li = document.createElement("li");
    li.textContent = text;
    if (title) li.title = title;
    if (note) {
      const small = document.createElement("small");
      small.textContent = " " + note;
      li.append(small);
    }
    return li;
  }));
}

async function render() {
  const shared = await chrome.storage.sync.get(null);
  const { device, skipped = [], error = "" } = await chrome.storage.local.get(["device", "skipped", "error"]);

  const live = {};
  for (const [k, v] of Object.entries(shared)) if (k.startsWith("p:") && v?.u) live[k.slice(2)] = v;
  const ids = effectiveOrder(shared.order, live);
  $("count").textContent = ids.length === 1 ? "1 pinned tab synced" : `${ids.length} pinned tabs synced`;
  fill($("pins"), ids.map((id) => ({ text: label(live[id].t, live[id].u), title: live[id].u })));

  const devices = Object.entries(shared).filter(([k]) => k.startsWith("dev:"));
  fill($("devices"), devices.map(([k, v]) => ({
    text: v.n,
    note: k === "dev:" + device ? "this one" : "last seen " + new Date(v.s).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
  })));
  $("alone").hidden = devices.length > 1;

  $("skippedBox").hidden = !skipped.length;
  fill($("skipped"), skipped.map((s) => ({
    text: label(s.title, s.url || ""),
    note: s.why === "duplicate" ? "second copy" : "can't open on other computers",
    title: s.url,
  })));
  $("error").textContent = error && `Last sync didn't finish: ${error}`;
}

render();
chrome.storage.onChanged.addListener(render);
