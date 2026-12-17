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
      headers: { "User-Agent": "CurrentAffairsReader/1.0 (headline reader; links to publisher)", Accept: "application/rss+xml, application/xml, text/xml, */*" },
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

function tidy(items, maxAgeHours = MAX_AGE_HOURS) {
  const cutoff = Date.now() - maxAgeHours * 3600 * 1000;
  const seen = new Set();
  return items
    .filter((i) => !i.date || new Date(i.date).getTime() >= cutoff)
    .sort((a, b) => (b.date || "").localeCompare(a.date || ""))
    .filter((i) => { const k = norm(i.title); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, MAX_PER_CATEGORY);
}

async function main() {
  const config = JSON.parse(fs.readFileSync(FEEDS_FILE, "utf8"));
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(OUT_FILE, "utf8")).categories || {}; } catch {}

  const out = { updated: new Date().toISOString(), categories: {}, names: { flash: "Daily Flash" } };
  const report = [];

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
    const items = tidy(results.flat(), cat.maxAgeHours);   // slower sections (editorials, tourism) keep stories longer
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

  const flash = [];
  for (const cat of config.categories) {
    if (cat.flash === false) continue;   // editorials and tourism stay out of Daily Flash
    for (const i of out.categories[cat.id].slice(0, FLASH_PER_CATEGORY)) flash.push({ ...i, category: cat.id });
  }
  out.categories.flash = flash.sort((a, b) => (b.date || "").localeCompare(a.date || ""));

  fs.writeFileSync(OUT_FILE, JSON.stringify(out, null, 1));
  console.log(report.join("\n"));
  const total = Object.values(out.categories).reduce((n, l) => n + l.length, 0);
  console.log(`\nWrote ${OUT_FILE} with ${total} headlines.`);
}

module.exports = { parseFeed, tidy, isEvent };
if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
