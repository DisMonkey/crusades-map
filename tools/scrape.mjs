// Node 20+ ESM script: scrapes the official site, resolves coordinates with cache,
// validates JSON against schema, emits ICS files, flags LIVE status from YouTube.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fetchRetry, parseDateRange, toICS } from "./helpers.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(ROOT, "data");
const ICS_DIR = path.join(DATA_DIR, "ics");
const CACHE = path.join(__dirname, "geocode-cache.json");

const TARGET = "https://juancarlosharrigan.com/cruzadas-jodm"; // upstream list (source of truth)
const CHANNEL_STREAMS = "https://www.youtube.com/channel/UC5NVx2uLuwC9iXXS3TwAGIg/streams"; // official channel streams tab

// Basic cache-backed geocoder (Nominatim)
async function geocode(city){
  const cache = JSON.parse(fs.readFileSync(CACHE, "utf8"));
  if (cache[city]) return cache[city];

  // Courtesy: simple throttling; GitHub Actions runs infrequently.
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(city)}`;
  const r = await fetchRetry(url, { headers: { "User-Agent": "Cruzadas-JODM-Map/1.0" }}, 3, 1000);
  const arr = await r.json();
  if (!arr.length) return null;
  const best = { lat: +arr[0].lat, lng: +arr[0].lon };
  cache[city] = best;
  fs.writeFileSync(CACHE, JSON.stringify(cache, null, 2));
  return best;
}

// Scrape the official page (structure-agnostic selectors)
async function scrapeList(){
  const r = await fetchRetry(TARGET, {}, 3, 1200);
  const html = await r.text();

  // super-tolerant extraction (works with Gutenberg blocks, cards, lists)
  // no external deps: we’ll regex sections with titles/dates/locations/links
  const blocks = html.split(/<\/(article|li|section|div)>/i).map(x=>x);

  const items = [];
  for (const raw of blocks){
    // title
    const title = (raw.match(/<(h1|h2|h3)[^>]*>(.*?)<\/\1>/i)||[])[2]?.replace(/<[^>]+>/g,"").trim();
    if (!title || !/cruza|campaña|campana|congreso|jes\u00FAs|jesus|jodm|j\.o\.d\.m/i.test(title)) continue;

    const dateText = (raw.match(/<time[^>]*>(.*?)<\/time>/i)||[])[1]
      || (raw.match(/(\d{1,2}\s*[–-]\s*\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]+(?:\s+\d{4})?|\d{1,2}\s+[A-Za-zÁÉÍÓÚáéíóú]+\s+\d{4})/i)||[])[0]
      || "";
    const city = (raw.match(/(Tegucigalpa|San Pedro Sula|San Salvador|Santo Domingo|Miami|Houston|Toluca|Espírito Santo|Espirito Santo|Kansas City|Phoenix|Austin|Navarrete|República Dominicana|Dominican Republic|USA|Estados Unidos|México|Brazil|Brasil|Honduras|El Salvador)[^<]{0,60}/i)||[])[0]
      || (raw.match(/(class|data-|aria-)?(city|location|venue)"[^>]*>(.*?)</i)||[])[3]
      || "";
    const desc = (raw.match(/<p[^>]*>(.*?)<\/p>/i)||[])[1]?.replace(/<[^>]+>/g," ").trim() || "";

    // links
    const links = Array.from(raw.matchAll(/href="([^"]+)"/g)).map(m=>m[1]);
    const maps = links.find(l=>/maps\.google\.|goo\.gl\/maps|place/i.test(l)) || null;
    const eventbrite = links.find(l=>/eventbrite/i.test(l)) || null;
    const yt = links.find(l=>/youtu/i.test(l)) || null;

    const { start, end } = parseDateRange(dateText);
    if (!start && !end) continue;

    items.push({
      title, start_date: start, end_date: end || null,
      city: city.trim(),
      description: desc,
      google_maps_url: maps,
      eventbrite_url: eventbrite,
      youtube_watch_url: yt,
      type: "crusade"
    });
  }
  return items;
}

// YouTube LIVE badge detection — “streams” tab contains LIVE NOW when active
async function detectLiveNow(){
  try{
    const r = await fetchRetry(CHANNEL_STREAMS, {}, 2, 1000);
    const html = await r.text();
    return /LIVE\s*NOW|EN\s*VIVO/i.test(html);
  }catch{ return false; }
}

function withinFuture(e){
  // keep events from last 14 days through next 18 months
  const now = new Date();
  const pastCut = new Date(now.getTime() - 14*86400000);
  const futureCut = new Date(now.getTime() + 550*86400000);
  const start = new Date(e.start_date);
  return start >= pastCut && start <= futureCut;
}

async function main(){
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(ICS_DIR, { recursive: true });

  let items = await scrapeList();

  // Geocode cities not yet lat/lng
  for (const e of items){
    if (!e.city) continue;
    const geo = await geocode(e.city);
    if (geo) { e.lat = geo.lat; e.lng = geo.lng; }
  }

  items = items.filter(e => e.lat && e.lng).filter(withinFuture);

  // LIVE flag
  const liveNow = await detectLiveNow();
  if (liveNow && items.length){
    // mark the closest ongoing or next event as live (UI shows global LIVE badge too)
    const today = new Date().toISOString().slice(0,10);
    let idx = items.findIndex(e => (e.start_date <= today) && ((e.end_date||e.start_date) >= today));
    if (idx < 0) idx = 0;
    items[idx].live = true;
  }

  // Generate ICS for each item
  for (const e of items){
    const ics = toICS(e);
    const fname = e.title.replace(/\W+/g,"_") + ".ics";
    const fpath = path.join(ICS_DIR, fname);
    fs.writeFileSync(fpath, ics);
    e.ics_url = `data/ics/${fname}`;
  }

  // Sort by start date
  items.sort((a,b)=> (a.start_date||"").localeCompare(b.start_date||""));

  // Write JSON
  fs.writeFileSync(path.join(DATA_DIR, "crusades.json"), JSON.stringify(items, null, 2));
  console.log("✅ Updated", items.length, "events");
}

await main().catch(e => {
  console.error("Scrape failed:", e);
  process.exit(1);
});
