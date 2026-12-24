// Collects headlines from the RSS feeds listed in feeds.json and writes news.json.
// Runs automatically every 30 minutes via GitHub Actions. Needs Node 18+ and no extra packages.
// Usage: node scripts/fetch-news.js [feeds.json] [news.json]

const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const FEEDS_FILE = process.argv[2] || path.join(ROOT, "feeds.json");
const OUT_FILE = process.argv[3] || path.join(ROOT, "news.json");

const MAX_PER_CATEGORY = 40;      // headlines kept per category
const MAX_AGE_HOURS = 48;         // older stories are dropped
const FLASH_PER_CATEGORY = 2;     // newest stories from each category go into Daily Flash
const SUMMARY_MAX = 220;          // characters of the publisher's own summary shown
const TIMEOUT_MS = 15000;

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", rupee: "₹" };

function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => (n.toLowerCase() in ENTITIES ? ENTITIES[n.toLowerCase()] : m));
}

function clean(s) {
  if (!s) return "";
  s = s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
  s = decode(s);                       // entity-encoded HTML becomes real tags first
  s = s.replace(/<[^>]*>/g, " ");     // then strip all tags
  s = decode(s);
  return s.replace(/\s+/g, " ").trim();
}

function shorten(s, max) {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  return cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : max).replace(/[,;:.\s]+$/, "") + "…";
}

function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : "";
}

function parseFeed(xml, source) {
  const items = [];
  const isAtom = /<feed[\s>]/i.test(xml) && !/<rss[\s>]/i.test(xml);
  const blocks = xml.match(isAtom ? /<entry[\s>][\s\S]*?<\/entry>/gi : /<item[\s>][\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const title = clean(tag(b, "title"));
    let link = clean(tag(b, "link"));
    if (!link) {
      const m = b.match(/<link[^>]*href=["']([^"']+)["']/i);
      if (m) link = decode(m[1]);
    }
    if (!link) { const g = clean(tag(b, "guid")); if (/^https?:\/\//.test(g)) link = g; }
    const summary = shorten(clean(tag(b, "description") || tag(b, "summary")), SUMMARY_MAX);
    const dateStr = clean(tag(b, "pubDate") || tag(b, "updated") || tag(b, "published") || tag(b, "dc:date"));
    const date = dateStr ? new Date(dateStr) : null;
    if (!title || !/^https?:\/\//.test(link)) continue;
    items.push({
      title,
      summary: summary && summary.toLowerCase() !== title.toLowerCase() ? summary : "",
      link,
      source,
      date: date && !isNaN(date) ? date.toISOString() : null,
    });
  }
  return items;
}

async function fetchText(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": "CurrentAffairsReader/1.0 (headline reader; links to publisher; https://github.com/MikeNewsTake/current-affairs)", Accept: "application/rss+xml, application/xml, text/xml, */*" },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(t);
  }
}

// Stories about things to go and see in the city: shown first in "My City" and marked "Event".
const EVENT_WORDS = /\b(theatre|theater|drama|skits?|concerts?|gigs?|live music|music festival|recitals?|stand-?up|comedy|comedian|open mic|exhibitions?|art show|art fair|festivals?|fest|carnival|performances?|dance show|film festival|screenings?|book launch|lit fest|workshops?|musical)\b/i;
const isEvent = (i) => EVENT_WORDS.test(i.title + " " + (i.summary || ""));

const norm = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim().slice(0, 70);

// ---- Same story from several papers ----
// Headlines that share enough distinctive words are treated as the same story. Free: no AI, just word matching.
const STOPWORDS = new Set(("the a an and or of to in on at for with by from as is are was were be been has have had it its this that these those into over after " +
  "amid about says said say new will can could may might not no more than why how what who when where which here there check know all live updates update " +
  "news latest top india indian govt government day today year years first one two three four five per cent lakh crore his her their they them you your our " +
  "out up down off big gets get set sets make makes made take takes against under via vs ahead watch video photos january february march april may june july " +
  "august september october november december monday tuesday wednesday thursday friday saturday sunday").split(" "));
function titleWords(t) {
  return new Set(String(t).toLowerCase().replace(/[’']s\b/g, "").replace(/[^a-z0-9\s]/g, " ").split(/\s+/)
    .filter((w) => w && !STOPWORDS.has(w) && !/^(19|20)\d\d$/.test(w) && (/^\d+$/.test(w) ? w.length >= 2 : w.length >= 3))
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w)));
}
function sameStory(a, b) {
  let shared = 0; for (const w of a) if (b.has(w)) shared++;
  const ratio = shared / Math.max(1, Math.min(a.size, b.size));
  return (shared >= 3 && ratio >= 0.5) || (shared >= 4 && ratio >= 0.4);
}
// Gives every story a cluster number; stories from different papers about the same event share one.
function clusterStories(items) {
  const words = items.map((i) => titleWords(i.title));
  const parent = items.map((_, k) => k);
  const root = (k) => (parent[k] === k ? k : (parent[k] = root(parent[k])));
  for (let x = 0; x < items.length; x++)
    for (let y = x + 1; y < items.length; y++)
      if (items[x].source !== items[y].source && sameStory(words[x], words[y])) parent[root(x)] = root(y);
  items.forEach((i, k) => { i.cid = root(k); });
}
// The headline that shares the most words with the other papers' headlines describes the story best.
function bestHeadline(list) {
  const words = list.map((i) => titleWords(i.title));
  let best = 0, bestScore = -1;
  list.forEach((_, k) => {
    let score = 0;
    words.forEach((w, j) => { if (j !== k) for (const x of words[k]) if (w.has(x)) score++; });
    if (score > bestScore || (score === bestScore && (list[k].date || "") > (list[best].date || ""))) { best = k; bestScore = score; }
  });
  return list[best];
}
const TOP_STORIES = 6;            // stories covered by 3+ papers lead Daily Flash
const TOP_MIN_PAPERS = 3;
const TOP_MAX_AGE_HOURS = 24;

function tidy(items, maxAgeHours = MAX_AGE_HOURS) {
  const cutoff = Date.now() - maxAgeHours * 3600 * 1000;
  const seen = new Set();
  const byDate = (a, b) => (b.date || "").localeCompare(a.date || "");
  const fresh = items
    .filter((i) => !i.date || new Date(i.date).getTime() >= cutoff)
    .sort(byDate)
    .filter((i) => { const k = norm(i.title); if (seen.has(k)) return false; seen.add(k); return true; });
  // The same story from several papers is shown once (the newest), with links to the other papers.
  const byCluster = new Map(), merged = [];
  for (const i of fresh) {
    if (i.cid === undefined) { merged.push(i); continue; }
    if (!byCluster.has(i.cid)) { byCluster.set(i.cid, []); merged.push(i.cid); }   // keep the newest story's place in the order
    byCluster.get(i.cid).push(i);
  }
  for (let k = 0; k < merged.length; k++) {
    if (typeof merged[k] !== "number") continue;
    const list = byCluster.get(merged[k]), lead = bestHeadline(list), also = [];
    for (const i of list) if (i.source !== lead.source && !also.some((a) => a.source === i.source)) also.push({ source: i.source, link: i.link });
    merged[k] = { ...lead, also };
  }
  // Share the places fairly: take each source's newest story in turn, so one busy source
  // can't crowd the others out. Then show the chosen stories newest first.
  const groups = new Map();
  for (const i of merged) { if (!groups.has(i.source)) groups.set(i.source, []); groups.get(i.source).push(i); }
  const queues = [...groups.values()], picked = [];
  while (picked.length < MAX_PER_CATEGORY && queues.some((q) => q.length))
    for (const q of queues) if (q.length && picked.length < MAX_PER_CATEGORY) picked.push(q.shift());
  return picked.sort(byDate).map(({ cid, also, ...i }) => (also && also.length ? { ...i, also } : i));
}

// ---- Mike's Pick from the Google Form ----
// The form's answers go to a Google Sheet; its "Sheet1" tab lists only Mike's own picks
// (time, link, note) and is published as CSV. Picks older than PICK_MAX_AGE_HOURS drop off.
const PICK_MAX_AGE_HOURS = 48;
const MAX_PICKS = 2;

function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

const normLink = (u) => { try { const x = new URL(u); x.hash = ""; [...x.searchParams.keys()].filter((k) => /^utm_|^ref$|^fbclid$/i.test(k)).forEach((k) => x.searchParams.delete(k)); return x.toString().replace(/\/$/, ""); } catch { return u; } };

async function pageTitle(url) {
  try {
    const html = await fetchText(url);
    const m = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:title["']/i) || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    return m ? clean(m[1]).slice(0, 200) : "";
  } catch { return ""; }
}

async function collectPicks(csvUrl, categories, report) {
  const rows = parseCsv(await fetchText(csvUrl));
  const all = Object.values(categories).flat();
  const now = Date.now(), out = [];
  for (const r of rows) {
    const [when, link, note] = r.map((x) => (x || "").trim());
    if (!/^https?:\/\/\S+$/i.test(link)) continue;          // skips the "#N/A" shown when there are no picks
    const date = new Date(when + "+05:30");                       // the sheet's time zone is India time
    if (isNaN(date) || now - date > PICK_MAX_AGE_HOURS * 3600e3) continue;
    if (out.some((p) => normLink(p.link) === normLink(link))) continue;
    const story = all.find((i) => normLink(i.link) === normLink(link));
    let source = story ? story.source : ""; try { if (!source) source = new URL(link).hostname.replace(/^www\./, ""); } catch {}
    const title = (story && story.title) || (await pageTitle(link)) || "";
    out.push({ link, title, note: note.slice(0, 600), source, date: date.toISOString() });
    if (out.length >= MAX_PICKS) break;
  }
  report.push(`ok   picks          ${String(out.length).padStart(3)}  Google Form`);
  return out;
}

// ---- On this day in history (Wikipedia, CC BY-SA 4.0) ----
// Picks 3 events for today's date in India: up to 2 India-related ones first, then Wikipedia's own selection.
const INDIA_WORDS = /\b(India|Indian|Delhi|Mumbai|Bombay|Calcutta|Kolkata|Madras|Chennai|Bengal|Punjab|Kashmir|Goa|Hyderabad|Bangalore|Bengaluru|Gandhi|Nehru|Mughal|Maratha|Raj|ISRO|Lok Sabha|Bharat)\b/i;
async function collectOnThisDay(report) {
  const ist = new Date(Date.now() + 5.5 * 3600e3);
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0"), dd = String(ist.getUTCDate()).padStart(2, "0");
  const j = JSON.parse(await fetchText(`https://en.wikipedia.org/api/rest_v1/feed/onthisday/all/${mm}/${dd}`));
  const tidyItem = (e) => {
    const page = (e.pages || [])[0] || {};
    const link = (page.content_urls && (page.content_urls.mobile || page.content_urls.desktop) || {}).page || "";
    const text = clean(e.text || "").replace(/\s*\([^()]*\b(pictured|shown|featured)\)/gi, "");
    return e.year && text && /^https:\/\/[a-z]+\.(m\.)?wikipedia\.org\//.test(link) ? { year: e.year, text: shorten(text, 220), link } : null;
  };
  const GRIM = /\b(murder\w*|stab\w*|rape\w*|abduct\w*|kidnap\w*|disappear\w*|serial killer|honou?r killing|Zodiac Killer|car attack)\b/i;   // keep crime stories out
  const selected = (j.selected || []).map(tidyItem).filter((i) => i && !GRIM.test(i.text));
  const events = (j.events || []).map(tidyItem).filter((i) => i && !GRIM.test(i.text));
  // Prefer gentle, uplifting history for students: discoveries, firsts, culture and independence days.
  // Wars, attacks and disasters are used only when a date has nothing else.
  const VIOLENT = /\b(kill\w*|massacr\w*|attack\w*|bomb\w*|hijack\w*|war|wars|battle\w*|terror\w*|shot|shoot\w*|assassinat\w*|riot\w*|crash\w*|explo\w*|death\w*|dead|dies|died|executed|genocide|invasion|invade\w*|militant\w*|rebel\w*|insurgen\w*|coup|torpedo\w*|captur\w*|conquer\w*|defeat\w*|troops|disaster\w*|devastat\w*|flood\w*|cyclone|earthquake|tsunami|famine|atrocit\w*|supremacist|Klan|stampede|fire)\b/i;
  const UPLIFTING = /\b(first|discover\w*|launch\w*|invent\w*|independen\w*|founded|establish\w*|premiere\w*|perform\w*|record|peace|treaty|landmark|orbit\w*|published|opened|inaugurat\w*|award\w*|won|wins)\b/i;
  const gentle = (i) => !VIOLENT.test(i.text), india = (i) => INDIA_WORDS.test(i.text), up = (i) => UPLIFTING.test(i.text);
  const all = [...selected, ...events];
  const out = [];
  const add = (i) => { if (i && out.length < 3 && !out.some((o) => o.year === i.year || o.text === i.text)) out.push(i); };
  all.filter((i) => india(i) && gentle(i)).slice(0, 2).forEach(add);   // India first
  all.filter((i) => gentle(i) && up(i)).forEach(add);                    // then uplifting "firsts"
  all.filter(gentle).forEach(add);                                       // then any gentle event
  all.forEach(add);                                                      // only if nothing else is left
  out.sort((a, b) => b.year - a.year);
  const label = ist.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  report.push(`ok   onthisday      ${String(out.length).padStart(3)}  Wikipedia (${label})`);
  return { date: label, items: out };
}

// ---- AI "In brief" summaries for the top stories (Google Gemini, free tier) ----
// Runs only if a GEMINI_API_KEY secret is set. The AI sees only the public headlines and the
// publishers' own short summaries, and is told not to add anything they don't say.
// Summaries are reused for stories already summarised, so each story is summarised once.
const GEMINI_API = "https://generativelanguage.googleapis.com/v1beta";
let geminiModel = null;
async function pickGeminiModel(key) {
  if (geminiModel !== null) return geminiModel;
  geminiModel = "";
  try {
    const res = await fetch(`${GEMINI_API}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const names = ((await res.json()).models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => m.name.replace(/^models\//, ""))
      .filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/(image|tts|audio|live|thinking|exp|preview)/.test(n));
    const version = (n) => parseFloat((n.match(/^gemini-([\d.]+)/) || [])[1] || 0);
    names.sort((a, b) => (/flash-lite/.test(b) - /flash-lite/.test(a)) || version(b) - version(a) || a.length - b.length);
    geminiModel = names[0] || "";
  } catch (e) { geminiModel = ""; }
  return geminiModel;
}
async function aiBrief(key, items) {
  const model = await pickGeminiModel(key);
  if (!model) throw new Error("no Gemini model available");
  const sources = items.slice(0, 6).map((i) => `- ${i.source}: ${i.title}${i.summary ? " — " + i.summary : ""}`).join("\n");
  const prompt = "Several Indian news outlets reported the same news event. Their headlines and short summaries are below.\n\n" + sources +
    "\n\nWrite a neutral summary of the event in 2 short sentences (at most 45 words) in simple English for college students. " +
    "Use ONLY facts stated above; add nothing else. No opinions, no headings, no bullet points, no quotation marks around the answer.";
  const res = await fetch(`${GEMINI_API}/models/${model}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 1024 } }),
  });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const j = await res.json();
  const text = ((j.candidates || [])[0]?.content?.parts || []).map((p) => p.text || "").join(" ");
  const brief = text.replace(/[*_#`]/g, "").replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "");
  if (brief.length < 20 || brief.length > 450) throw new Error("unexpected answer");
  return brief;
}
async function addBriefs(top, clusterItems, previousFlash, report) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return;
  // Reuse earlier summaries: any link of this story that already had a summary.
  const known = new Map();
  for (const p of previousFlash || []) if (p.brief) [p.link, ...(p.also || []).map((a) => a.link)].forEach((l) => known.set(l, p.brief));
  let made = 0, reused = 0, failed = 0;
  for (const t of top) {
    const items = clusterItems.get(t.cid) || [t];
    const old = items.map((i) => known.get(i.link)).find(Boolean);
    if (old) { t.brief = old; reused++; continue; }
    try { t.brief = await aiBrief(key, items); made++; }
    catch (e) { failed++; report.push(`FAIL ai brief           ${t.title.slice(0, 40)}  (${e.message})`); }
  }
  report.push(`ok   ai briefs      ${String(made + reused).padStart(3)}  ${made} new, ${reused} reused${failed ? ", " + failed + " failed" : ""} (${geminiModel || "no model"})`);
}

async function main() {
  const config = JSON.parse(fs.readFileSync(FEEDS_FILE, "utf8"));
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(OUT_FILE, "utf8")).categories || {}; } catch {}

  const out = { updated: new Date().toISOString(), categories: {}, names: { flash: "Daily Flash" } };
  const report = [];

  const raw = {};
  for (const cat of config.categories) {
    out.names[cat.id] = cat.name;
    const results = await Promise.all(cat.feeds.map(async (f) => {
      try {
        const items = parseFeed(await fetchText(f.url), f.source);
        report.push(`ok   ${cat.id.padEnd(14)} ${String(items.length).padStart(3)}  ${f.source}`);
        return items;
      } catch (e) {
        report.push(`FAIL ${cat.id.padEnd(14)}      ${f.source}  (${e.message})`);
        return [];
      }
    }));
    raw[cat.id] = results.flat().map((i) => ({ ...i, category: cat.id }));
  }

  // Find stories reported by several papers (across all sections), then build each section.
  const everything = Object.values(raw).flat();
  clusterStories(everything);
  for (const cat of config.categories) {
    const items = tidy(raw[cat.id], cat.maxAgeHours).map(({ category, ...i }) => i);   // slower sections keep stories longer
    // If every feed in a category failed this time, keep the last good headlines instead of showing nothing.
    out.categories[cat.id] = items.length ? items : (previous[cat.id] || []);
  }

  out.cities = [];
  for (const city of config.cities || []) {
    out.cities.push({ id: city.id, name: city.name });
    const results = await Promise.all(city.feeds.map(async (f) => {
      try {
        const items = parseFeed(await fetchText(f.url), f.source);
        report.push(`ok   city:${city.id.padEnd(9)} ${String(items.length).padStart(3)}  ${f.source}`);
        return items;
      } catch (e) {
        report.push(`FAIL city:${city.id.padEnd(9)}      ${f.source}  (${e.message})`);
        return [];
      }
    }));
    const items = tidy(results.flat()).map((i) => (isEvent(i) ? { ...i, event: true } : i));
    const sorted = [...items.filter((i) => i.event), ...items.filter((i) => !i.event)];
    out.categories["city-" + city.id] = sorted.length ? sorted : (previous["city-" + city.id] || []);
  }

  // Daily Flash: first the biggest stories of the day (covered by 3+ papers), then the newest from each section.
  const noFlash = new Set(config.categories.filter((c) => c.flash === false).map((c) => c.id));
  const dayAgo = Date.now() - TOP_MAX_AGE_HOURS * 3600e3;
  const clusters = new Map();
  for (const i of everything) {
    if (i.category === "govt" || noFlash.has(i.category) || !i.date || new Date(i.date) < dayAgo) continue;
    if (!clusters.has(i.cid)) clusters.set(i.cid, []);
    clusters.get(i.cid).push(i);
  }
  const top = [...clusters.values()]
    .map((list) => ({ list: list.sort((a, b) => b.date.localeCompare(a.date)), papers: new Set(list.map((i) => i.source)).size }))
    .filter((c) => c.papers >= TOP_MIN_PAPERS)
    .sort((a, b) => b.papers - a.papers || b.list[0].date.localeCompare(a.list[0].date))
    .slice(0, TOP_STORIES)
    .map(({ list, papers }) => {
      const { cid, ...lead } = bestHeadline(list), also = [];
      for (const i of list) if (i.source !== lead.source && !also.some((a) => a.source === i.source)) also.push({ source: i.source, link: i.link });
      return { ...lead, papers, also, top: true, cid, _items: list };
    });
  const clusterItems = new Map(top.map((t) => [t.cid, t._items]));
  top.forEach((t) => delete t._items);
  await addBriefs(top, clusterItems, previous.flash, report);
  const used = new Set(top.map((t) => t.cid)), usedTitles = new Set(top.map((t) => norm(t.title)));
  const flash = [];
  for (const cat of config.categories) {
    if (noFlash.has(cat.id)) continue;   // editorials and tourism stay out of Daily Flash
    for (const i of out.categories[cat.id].slice(0, FLASH_PER_CATEGORY)) {
      const match = everything.find((e) => e.link === i.link);
      if ((match && used.has(match.cid)) || usedTitles.has(norm(i.title))) continue;
      flash.push({ ...i, category: cat.id });
    }
  }
  out.categories.flash = [...top.map(({ cid, ...t }) => t), ...flash.sort((a, b) => (b.date || "").localeCompare(a.date || ""))];
  report.push(`ok   top stories    ${String(top.length).padStart(3)}  covered by ${TOP_MIN_PAPERS}+ papers`);

  if (config.picksCsv) {
    try { out.picks = await collectPicks(config.picksCsv, out.categories, report); }
    catch (e) { report.push(`FAIL picks              Google Form  (${e.message})`); try { out.picks = JSON.parse(fs.readFileSync(OUT_FILE, "utf8")).picks || []; } catch { out.picks = []; } }
  }

  try { out.onthisday = await collectOnThisDay(report); }
  catch (e) { report.push(`FAIL onthisday          Wikipedia  (${e.message})`); try { out.onthisday = JSON.parse(fs.readFileSync(OUT_FILE, "utf8")).onthisday; } catch {} }

  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1));
  console.log(report.join("\n"));
  const total = Object.values(out.categories).reduce((n, l) => n + l.length, 0);
  console.log(`\nWrote ${OUT_FILE} with ${total} headlines.`);
}

module.exports = { parseFeed, tidy, clusterStories, titleWords, sameStory, bestHeadline, isEvent, parseCsv, collectPicks, collectOnThisDay };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
