// ---- Settings you can change ----
const APP_NAME = "YOs Current Affairs";
const CONTACT_EMAIL = "";   // optional: a contact email shown in the app. Leave "" to hide it. Use a separate email made for the app, not your personal one.
const DATA_URL = "news.json";
const PICKS_URL = "picks.txt";
// ---------------------------------

const CATEGORIES = [
  { id: "flash", name: "Daily Flash" },
  { id: "national", name: "National" },
  { id: "international", name: "International" },
  { id: "sports", name: "Sports" },
  { id: "business", name: "Business & Finance" },
  { id: "entertainment", name: "Entertainment & Celebrity" },
  { id: "health", name: "Health & Fitness" },
  { id: "editorials", name: "Editorials" },
  { id: "scitech", name: "Science & Tech" },
  { id: "govt", name: "Govt Announcements" },
  { id: "tourism", name: "Tourism" },
  { id: "city", name: "Local News" },
];
const CITIES = [
  { id: "delhi", name: "Delhi" }, { id: "mumbai", name: "Mumbai" }, { id: "bengaluru", name: "Bengaluru" },
  { id: "chennai", name: "Chennai" }, { id: "kolkata", name: "Kolkata" }, { id: "pune", name: "Pune" },
  { id: "hyderabad", name: "Hyderabad" }, { id: "shillong", name: "Shillong" },
];
const CITY_KEY = "ca-city";
let city = null;
try { city = localStorage.getItem(CITY_KEY); } catch {}
const SAVED_KEY = "ca-saved";
const KEY = "ca-categories";
let data = null, chosen = null, current = null;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : "#");

function load() {
  try {
    let v = JSON.parse(localStorage.getItem(KEY));
    if (!Array.isArray(v)) return null;
    v = v.filter((id) => CATEGORIES.some((c) => c.id === id));
    if (!v.length) return null;
    // Show categories added after this reader made their choice, once, so they notice them.
    const seen = JSON.parse(localStorage.getItem(KEY + "-seen") || "null") || ["flash", "national", "international", "sports", "business", "entertainment"];
    const fresh = CATEGORIES.map((c) => c.id).filter((id) => !seen.includes(id));
    localStorage.setItem(KEY + "-seen", JSON.stringify(CATEGORIES.map((c) => c.id)));
    if (fresh.length) { const out = v.concat(fresh); localStorage.setItem(KEY, JSON.stringify(out)); return out; }
    return v;
  } catch { return null; }
}
function store(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); localStorage.setItem(KEY + "-seen", JSON.stringify(CATEGORIES.map((c) => c.id))); } catch {} }

function ago(iso) {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + " min ago";
  const h = Math.round(m / 60);
  if (h < 24) return h + (h === 1 ? " hour ago" : " hours ago");
  const d = Math.round(h / 24);
  return d + (d === 1 ? " day ago" : " days ago");
}

const cityName = () => (CITIES.find((c) => c.id === city) || {}).name || "";
function loadSaved() { try { const v = JSON.parse(localStorage.getItem(SAVED_KEY)); return Array.isArray(v) ? v : []; } catch { return []; } }
let saved = loadSaved();
function toggleSave(item) {
  const i = saved.findIndex((s) => s.link === item.link);
  if (i >= 0) saved.splice(i, 1); else saved.unshift({ ...item, savedAt: new Date().toISOString() });
  saved = saved.slice(0, 300);
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(saved)); } catch {}
}
const appUrl = () => location.origin + location.pathname;
// Installed on the home screen: stories open in the phone's browser (new tab).
// Opened from a link, often inside WhatsApp's built-in browser that ignores new tabs: stories open in the same tab.
const standalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;

const active = () => (chosen || CATEGORIES.map((c) => c.id)).concat("saved");

function renderTabs() {
  const tabs = CATEGORIES.filter((c) => active().includes(c.id)).concat({ id: "saved", name: `Saved (${saved.length})` });
  $("tabs").innerHTML = tabs.map((c) => `<button data-id="${c.id}" class="${c.id === current ? "on" : ""}">${esc(c.id === "city" && cityName() ? "Local News: " + cityName() : c.name)}</button>`).join("");
}

// ---- Reading streak: days in a row this phone opened the app. Kept only on this device. ----
const STREAK_KEY = "ca-streak";
function dayKey(d) { return d.toLocaleDateString("en-CA"); }   // YYYY-MM-DD in the phone's own time zone
function updateStreak() {
  try {
    const today = dayKey(new Date()), yesterday = dayKey(new Date(Date.now() - 864e5));
    let s = JSON.parse(localStorage.getItem(STREAK_KEY) || "null") || {};
    if (s.last !== today) {
      s = { last: today, n: s.last === yesterday ? (s.n || 0) + 1 : 1, best: Math.max(s.best || 0, 1) };
      s.best = Math.max(s.best, s.n);
      localStorage.setItem(STREAK_KEY, JSON.stringify(s));
    }
    return s;
  } catch { return null; }
}
const streak = updateStreak();
function streakText() {
  if (!streak || !streak.n) return "";
  return streak.n === 1 ? "🔥 Day 1 streak" : `🔥 ${streak.n}-day streak`;
}

// ---- Mike's Pick (from picks.txt) ----
// Each pick: a headline line (optional), the link, then a note (optional). A blank line between picks.
// Lines starting with # are instructions and are skipped. A pasted "via YOs Current Affairs…" line is skipped too.
let picks = [];
function parsePicks(text) {
  const out = [];
  String(text || "").replace(/\r/g, "").split(/\n\s*\n/).forEach((block) => {
    const lines = block.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !/^via YOs/i.test(l));
    const li = lines.findIndex((l) => /^https?:\/\/\S+$/i.test(l));
    if (li < 0) return;
    out.push({ link: lines[li], title: lines.slice(0, li).join(" "), note: lines.slice(li + 1).join(" ") });
  });
  return out.slice(0, 5);
}
function findStory(link) {
  const cats = (data && data.categories) || {};
  for (const k in cats) { const hit = (cats[k] || []).find((i) => i.link === link); if (hit) return hit; }
  return null;
}
function allPicks() {
  // Picks from the Google Form (collected into news.json) come first, then any in picks.txt.
  const out = [];
  for (const p of ((data && data.picks) || []).concat(picks)) if (p && p.link && !out.some((o) => o.link === p.link)) out.push(p);
  return out.slice(0, 2);   // only the 2 newest picks are shown
}
function picksHtml() {
  const list = allPicks();
  if (!list.length || current !== active()[0]) return "";
  return `<section class="picks"><h3>★ Mike's Pick</h3>` + list.map((p) => {
    const story = findStory(p.link);
    let host = ""; try { host = new URL(p.link).hostname.replace(/^www\./, ""); } catch {}
    const title = p.title || (story && story.title) || "Read this story on " + host;
    const src = p.source || (story && story.source) || host;
    const url = esc(safeUrl(p.link));
    const share = "https://wa.me/?text=" + encodeURIComponent(`${title}\n${p.link}${p.note ? "\n\nMike: " + p.note : ""}\n\nvia ${APP_NAME}: ${appUrl()}`);
    return `<div class="pick">
      <a class="pt" href="${url}" rel="noopener noreferrer">${esc(title)}</a>
      ${p.note ? `<p class="note">${esc(p.note)}</p>` : ""}
      <div class="pa"><span class="ps">${esc(src)}</span><a href="${url}" rel="noopener noreferrer">Read →</a><a href="${esc(share)}" rel="noopener noreferrer">Share</a></div>
    </div>`;
  }).join("") + `</section>`;
}
function historyHtml() {
  // A single line at the end of the first tab; tapping it opens the other entries.
  const h = data && data.onthisday;
  if (!h || !h.items || !h.items.length || current !== active()[0]) return "";
  const [first, ...rest] = h.items;
  const item = (i) => `<a class="otdi" href="${esc(safeUrl(i.link))}" rel="noopener noreferrer"><b>${esc(String(i.year))}</b> ${esc(i.text)}</a>`;
  return `<details class="otd"><summary><span class="otdh">📅 On this day · ${esc(h.date)}</span>` +
    `<span class="otd1"><b>${esc(String(first.year))}</b> ${esc(first.text)}</span>` +
    (rest.length ? `<span class="otdm">▸ ${rest.length} more</span>` : "") + `</summary>` +
    [first, ...rest].map(item).join("") +
    `<small>From Wikipedia · <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener noreferrer">CC BY-SA 4.0</a></small></details>`;
}
async function fetchPicks() {
  try {
    const r = await fetch(PICKS_URL + "?t=" + Date.now(), { cache: "no-store" });
    if (r.ok) picks = parsePicks(await r.text());
  } catch {}
}

let shown = [];
function renderList() {
  if (!data && current !== "saved") { $("list").innerHTML = `<div class="empty">Loading headlines…</div>`; return; }
  const banner = (data && data.sample ? `<div class="banner">${esc(data.sample)}</div>` : "") + picksHtml();
  if (current === "city" && !cityName()) { $("list").innerHTML = `<div class="empty">Choose your city to see its local news.<br><br><button class="save" style="max-width:260px" data-action="sheet">Choose city</button></div>`; return; }
  const head = current === "city" ? `<div class="cityhead"><span>Local news in ${esc(cityName())}</span><button data-action="sheet">Change city</button></div>` : "";
  const key = current === "city" ? "city-" + city : current;
  shown = current === "saved" ? saved : ((data && data.categories && data.categories[key]) || []);
  if (!shown.length) {
    $("list").innerHTML = banner + head + (current === "saved"
      ? `<div class="empty">Nothing saved yet. Tap ☆ Save on any story to keep it here for revision.</div>`
      : `<div class="empty">No headlines here yet. They update every 30 minutes — please check back soon.</div>`);
    return;
  }
  const nameOf = (id) => (id && id.startsWith("city-") ? "Local News" : (CATEGORIES.find((c) => c.id === id) || {}).name || "");
  const links = new Set(saved.map((s) => s.link));
  $("list").innerHTML = banner + head + shown.map((i, n) => {
    const url = esc(safeUrl(i.link));
    const share = "https://wa.me/?text=" + encodeURIComponent(`${i.title}\n${i.link}\n\nvia ${APP_NAME}: ${appUrl()}`);
    const tag = (current === "flash" || current === "saved") && i.category ? `<span class="tag">${esc(nameOf(i.category))}</span>` : "";
    const on = links.has(i.link);
    return `<article class="card">
      <a class="cardlink" href="${url}" rel="noopener noreferrer">
        <div class="meta">${i.top ? `<span class="topb">🔥 Top story · ${esc(String(i.papers))} papers</span>` : ""}<span class="src">${esc(i.source)}</span>${i.date ? `<span>· ${ago(i.date)}</span>` : ""}${tag}${i.event ? `<span class="ev">Event</span>` : ""}</div>
        <h2>${esc(i.title)}</h2>
        ${i.brief ? `<p class="brief"><span>In brief · AI summary of ${esc(String(i.papers || ""))} papers</span>${esc(i.brief)}</p>` : i.summary ? `<p>${esc(i.summary)}</p>` : ""}
      </a>
      ${i.also && i.also.length ? `<div class="also">Also in: ${i.also.slice(0, 4).map((a) => `<a href="${esc(safeUrl(a.link))}" rel="noopener noreferrer">${esc(a.source)}</a>`).join(" · ")}</div>` : ""}
      <div class="actions">
        <a class="read" href="${url}" rel="noopener noreferrer">Read on ${esc(i.source)} →</a>
        <button class="act${on ? " on" : ""}" data-n="${n}">${on ? "★ Saved" : "☆ Save"}</button>
        <a class="act" href="${esc(share)}" rel="noopener noreferrer">Share</a>
      </div>
    </article>`;
  }).join("");
  $("list").insertAdjacentHTML("beforeend", historyHtml());   // "On this day" sits after the news
  if (standalone) $("list").querySelectorAll("a[href^=http]").forEach((a) => { a.target = "_blank"; });
}

function render() {
  if (!active().includes(current)) current = active()[0];
  saved = loadSaved();
  renderTabs(); renderList();
  $("updated").textContent = data && data.updated ? "Updated " + ago(data.updated) : (data ? "" : "Loading…");
  $("streak").textContent = streakText();
}

async function fetchNews() {
  $("updated").textContent = "Updating…";
  const picksDone = fetchPicks();
  try {
    if (window.NEWS_DATA) { data = window.NEWS_DATA; }
    else {
      const r = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) throw new Error(r.status);
      data = await r.json();
    }
  } catch (e) {
    if (!data) data = { categories: {} };
  }
  await picksDone;
  render();
}

function openSheet() {
  const sel = chosen || CATEGORIES.map((c) => c.id);
  $("opts").innerHTML = CATEGORIES.map((c) => `
    <label class="opt"><input type="checkbox" value="${c.id}" ${sel.includes(c.id) ? "checked" : ""}> ${esc(c.name)}</label>`).join("");
  $("citySel").innerHTML = `<option value="">Choose…</option>` + CITIES.map((c) => `<option value="${c.id}" ${c.id === city ? "selected" : ""}>${esc(c.name)}</option>`).join("");
  document.body.classList.add("open");
  updateSave();
}
function closeSheet() { if (chosen) document.body.classList.remove("open"); }
function updateSave() { $("saveBtn").disabled = !$("opts").querySelector("input:checked"); }

$("opts").addEventListener("change", updateSave);
$("saveBtn").addEventListener("click", () => {
  chosen = [...$("opts").querySelectorAll("input:checked")].map((i) => i.value);
  store(chosen);
  city = $("citySel").value || null;
  try { city ? localStorage.setItem(CITY_KEY, city) : localStorage.removeItem(CITY_KEY); } catch {}
  if (city && chosen.includes("city") && current !== "city" && !chosen.includes(current)) current = "city";
  document.body.classList.remove("open");
  render();
  window.scrollTo(0, 0);
});
// Anonymous visit counter (GoatCounter): no cookies, no names, no personal details.
// Counts app opens, story taps and WhatsApp shares per section. No outside code is loaded.
const COUNTER = "https://yoscurrentaffairs.goatcounter.com/count";
function count(path, title, isEvent) {
  try {
    const q = new URLSearchParams({ p: path, t: title, rnd: Math.random().toString(36).slice(2) });
    if (isEvent) q.set("e", "true"); else if (document.referrer) q.set("r", document.referrer);
    new Image().src = COUNTER + "?" + q.toString();
  } catch {}
}
const sectionName = () => (current === "saved" ? "Saved" : current === "city" ? "Local News" : (CATEGORIES.find((c) => c.id === current) || {}).name || current);
count(standalone ? "/opened-home-screen" : "/opened-link", standalone ? "App opened (home screen)" : "App opened (link)", false);
$("list").addEventListener("click", (e) => {
  const link = e.target.closest("a[href^=http]");
  if (link) {
    if (link.closest(".otd")) { count("story/on-this-day", "Story opened: On this day", true); return; }
    const wa = link.href.startsWith("https://wa.me"), pick = !!link.closest(".picks");
    count((wa ? "share/" : "story/") + (pick ? "mikes-pick" : current), (wa ? "Shared to WhatsApp: " : "Story opened: ") + (pick ? "Mike's Pick" : sectionName()), true);
  }
  if (e.target.closest("[data-action=sheet]")) { openSheet(); return; }
  const b = e.target.closest("button[data-n]"); if (!b) return;
  const item = shown[+b.dataset.n]; if (!item) return;
  const cat = current === "flash" || current === "saved" ? item.category : current === "city" ? "city-" + city : current;
  toggleSave({ category: cat, ...item });
  render();
});
$("sheetBg").addEventListener("click", closeSheet);
$("settingsBtn").addEventListener("click", openSheet);
$("refreshBtn").addEventListener("click", fetchNews);
$("tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  current = b.dataset.id; render(); window.scrollTo(0, 0);
});
document.addEventListener("visibilitychange", () => { if (!document.hidden && data && data.updated && Date.now() - new Date(data.updated) > 30 * 60000) fetchNews(); });

document.title = APP_NAME; $("appName").textContent = APP_NAME;
if (CONTACT_EMAIL) $("contact").href = "mailto:" + CONTACT_EMAIL; else $("contactWrap").remove();
chosen = load();
current = chosen ? chosen[0] : "flash";
render();
if (!chosen) openSheet();
fetchNews();
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
