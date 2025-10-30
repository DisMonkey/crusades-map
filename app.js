// app.js
const FEED = "data/crusades.json";

// Map setup
const map = L.map("map", { worldCopyJump: true }).setView([20, -30], 2.5);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap contributors'
}).addTo(map);

// UI
const $ = (id) => document.getElementById(id);
const cardTpl = document.querySelector("#card");

const color = (t, isToday=false) => isToday ? "#27ae60" : (t === "crusade" ? "#e74c3c" : "#2980b9");
const toISO = (d) => new Date(d).toISOString().slice(0,10);
const todayISO = toISO(new Date());
const isPast = (e) => (e.end_date || e.start_date) < todayISO;
const isToday = (e) => (e.start_date <= todayISO) && ((e.end_date || e.start_date) >= todayISO);

// Intl helpers
let LANG = "es";
const t = (es, en) => LANG === "es" ? es : en;

// Plane helpers
const toRad = (d) => d * Math.PI / 180;
const toDeg = (r) => r * 180 / Math.PI;
const segInfo = (a, b) => {
  const [la1, lo1] = a, [la2, lo2] = b, R = 6371e3;
  const φ1 = toRad(la1), φ2 = toRad(la2), Δφ = toRad(la2 - la1), Δλ = toRad(lo2 - lo1);
  const d = 2 * R * Math.asin(Math.sqrt(Math.sin(Δφ/2)**2 + Math.cos(φ1)*Math.cos(φ2)*Math.sin(Δλ/2)**2));
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1)*Math.sin(φ2) - Math.sin(φ1)*Math.cos(φ2)*Math.cos(Δλ);
  const brng = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return { meters: d, bearing: brng };
};
const lerp = (a,b,t) => [ a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t ];

function mkAirplaneMarker(p) {
  return L.marker(p, { icon: L.divIcon({ className: "airplane", iconSize: [30,30] })}).addTo(map);
}
function setHeading(marker, deg) {
  const el = marker.getElement(); if (el) el.style.transform = `rotate(${deg}deg)`;
}
class Flight {
  constructor(points) {
    this.p = points; this.i = 0; this.t = 0; this.speedKph = 240;
    this.running = false; this.lastTs = null;
    this.marker = mkAirplaneMarker(points[0]);
    this.seg = segInfo(points[0], points[1]);
    setHeading(this.marker, this.seg.bearing);
  }
  setSpeed(v){ this.speedKph = v; }
  play(){ if (!this.running) { this.running = true; requestAnimationFrame(ts => this.tick(ts)); } }
  pause(){ this.running = false; this.lastTs = null; }
  reset(){ this.pause(); this.i=0; this.t=0; this.marker.setLatLng(this.p[0]); this.seg = segInfo(this.p[0], this.p[1]); setHeading(this.marker, this.seg.bearing); }
  tick(ts){
    if(!this.running) return;
    if(!this.lastTs) this.lastTs = ts;
    const dt = (ts - this.lastTs)/1000; this.lastTs = ts;
    const mps = (this.speedKph * 1000)/3600;
    const segTime = this.seg.meters / mps;
    this.t += dt / segTime;
    if(this.t >= 1){
      this.i++;
      if(this.i >= this.p.length - 1) this.i = 0;
      this.seg = segInfo(this.p[this.i], this.p[this.i+1]);
      this.t = 0; setHeading(this.marker, this.seg.bearing);
    }
    const pos = lerp(this.p[this.i], this.p[this.i+1], this.t);
    this.marker.setLatLng(pos);
    requestAnimationFrame(t => this.tick(t));
  }
}

// Data + clustering
const cluster = L.markerClusterGroup({ maxClusterRadius: 40 }).addTo(map);
let polyline = null, flight = null, allMarkers = [];

function makePopup(e) {
  const dd = e.end_date ? `${e.start_date} — ${e.end_date}` : e.start_date;
  const live = e.live === true ? ` <span class="badge">🔴 LIVE</span>` : "";
  let html = `<strong>${e.title}${live}</strong><br><em>${dd}</em>${e.city?`<br>${e.city}`:""}`;
  if(e.eventbrite_url) html += `<br><a href="${e.eventbrite_url}" target="_blank" rel="noopener">Eventbrite</a>`;
  if(e.google_maps_url) html += ` · <a href="${e.google_maps_url}" target="_blank" rel="noopener">${t("Cómo llegar","Directions")}</a>`;
  if(e.youtube_watch_url) html += ` · <a href="${e.youtube_watch_url}" target="_blank" rel="noopener">${t("Ver","Watch")}</a>`;
  if(e.ics_url) html += ` · <a class="btn" href="${e.ics_url}" download>${t("Añadir al calendario","Add to calendar")}</a>`;
  return html;
}

function renderList(events){
  const list = $("list"); list.innerHTML = "";
  const term = $("search").value.trim().toLowerCase();
  const mode = $("filter").value;
  const nowISO = todayISO;

  const filtered = events.filter(e => {
    const hit = e.title.toLowerCase().includes(term) || (e.city||"").toLowerCase().includes(term);
    const past = isPast(e);
    if (mode === "upcoming" && past) return false;
    if (mode === "past" && !past) return false;
    return hit;
  });

  filtered.sort((a,b) => (a.start_date||"").localeCompare(b.start_date||""));

  for (const e of filtered){
    const card = cardTpl.content.cloneNode(true);
    card.querySelector(".title").textContent = e.title;
    card.querySelector(".meta").textContent =
      e.end_date ? `${e.start_date} — ${e.end_date}` : e.start_date;
    card.querySelector(".city").textContent = e.city || "";
    const links = card.querySelector(".links");
    if (e.google_maps_url) links.insertAdjacentHTML("beforeend", `<a href="${e.google_maps_url}" target="_blank">${t("Cómo llegar","Directions")}</a>`);
    if (e.youtube_watch_url) links.insertAdjacentHTML("beforeend", `<a href="${e.youtube_watch_url}" target="_blank">${t("Ver","Watch")}</a>`);
    if (e.ics_url) links.insertAdjacentHTML("beforeend", `<a class="btn" href="${e.ics_url}" download>ICS</a>`);
    list.appendChild(card);
  }
}

function draw(events){
  cluster.clearLayers(); allMarkers = [];
  if (polyline) { map.removeLayer(polyline); polyline = null; }
  const pts = [];
  for (const e of events){
    if (!e.lat || !e.lng) continue;
    const marker = L.circleMarker([e.lat, e.lng], {
      radius: 7,
      color: color(e.type, isToday(e)),
      fillOpacity: .85,
      weight: 2
    }).bindPopup(makePopup(e));
    cluster.addLayer(marker);
    allMarkers.push(marker);
    pts.push([e.lat, e.lng]);
  }
  if (pts.length >= 2){
    polyline = L.polyline(pts, { color: "#cccccc", weight: 2, dashArray: "6 6" }).addTo(map);
    if (flight) { try { flight.pause(); } catch(_){} }
    flight = new Flight(pts);
    hookPlaneUI(flight);
  }
  fitToData();
  renderList(events);
}

function fitToData(){
  const group = new L.featureGroup([...allMarkers, ...(polyline?[polyline]:[])]);
  if (group.getLayers().length) map.fitBounds(group.getBounds().pad(0.25));
}

function hookPlaneUI(f){
  const s = $("speed"), v = $("speedVal");
  s.oninput = () => { v.textContent = s.value; f.setSpeed(+s.value); };
  $("play").onclick  = () => f.play();
  $("pause").onclick = () => f.pause();
  $("reset").onclick = () => f.reset();
  $("resetView").onclick = fitToData;
  // autostart
  f.play();
}

async function fetchJSON(url){
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`Failed ${url}: ${r.status}`);
  return r.json();
}

async function init(){
  try{
    const data = await fetchJSON(FEED);

    // “LIVE NOW” banner if any event has live flag
    const anyLive = data.some(e => e.live === true);
    if (anyLive) document.querySelector("#liveBadge").classList.remove("hide");

    // language & filters
    $("filter").onchange = () => draw(data);
    $("search").oninput  = () => renderList(data);
    $("lang").onchange   = () => { LANG = $("lang").value; draw(data); };

    draw(data);
  }catch(err){
    alert("Failed to load data. Please refresh.");
    console.error(err);
  }
}
init();
