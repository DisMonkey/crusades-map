// Small helpers shared by the scraper action

export const sleep = (ms) => new Promise(r => setTimeout(r, ms));

export async function fetchRetry(url, opts = {}, retries = 3, backoff = 800){
  for (let i=0;i<=retries;i++){
    try{
      const r = await fetch(url, opts);
      if (r.ok) return r;
      if (i === retries) throw new Error(`${url} -> ${r.status}`);
    }catch(e){
      if (i === retries) throw e;
    }
    await sleep(backoff * (i+1));
  }
}

export function parseDateRange(text, tz="America/Chicago"){
  // Accepts "9–10 Agosto 2025" or "9-10 Aug 2025" or "15 Nov 2025"
  // Uses Intl.DateTimeFormat/Date parsing heuristics — CI won’t need luxon.
  const months = {
    enero:1,febrero:2,marzo:3,abril:4,mayo:5,junio:6,
    julio:7,agosto:8,septiembre:9,octubre:10,noviembre:11,diciembre:12,
    jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12
  };
  const m = text.toLowerCase().match(/(\d{1,2})\s*[–-]\s*(\d{1,2})\s+([a-záéíóú]+)\s+(\d{4})/i);
  if (m){
    const [,d1,d2,mon,y] = m;
    const mm = months[mon.slice(0,3)] || months[mon] || null;
    if (!mm) return { start:null, end:null };
    const pad = (n)=> String(n).padStart(2,"0");
    return { start: `${y}-${pad(mm)}-${pad(d1)}`, end: `${y}-${pad(mm)}-${pad(d2)}` };
  }
  const s = text.toLowerCase().match(/(\d{1,2})\s+([a-záéíóú]+)\s+(\d{4})/i);
  if (s){
    const [,d,mon,y] = s;
    const mm = months[mon.slice(0,3)] || months[mon] || null;
    if (!mm) return { start:null, end:null };
    const pad = (n)=> String(n).padStart(2,"0");
    return { start: `${y}-${pad(mm)}-${pad(d)}`, end: null };
  }
  return { start:null, end:null };
}

export function toICS(e){
  const uid = e.title.replace(/\W+/g,'_') + "_" + (e.start_date || "date");
  const dt = (d) => d ? d.replace(/-/g,"") : "";
  const lines = [
    "BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//Cruzadas JODM//EN","CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${uid}@cruzadas-jodm`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]/g,"").split(".")[0]}Z`,
    `DTSTART;VALUE=DATE:${dt(e.start_date)}`,
    e.end_date ? `DTEND;VALUE=DATE:${dt(e.end_date)}` : "",
    `SUMMARY:${e.title}`,
    e.city ? `LOCATION:${e.city}` : "",
    e.description ? `DESCRIPTION:${e.description.replace(/\n/g," ")}` : "",
    "END:VEVENT","END:VCALENDAR"
  ].filter(Boolean).join("\r\n");
  return lines;
}
