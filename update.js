// Haalt de nieuwste Pokémon-prijzen (tcgcsv.com) en zet ze in <map>/live.json en <map>/history/.
// Draaien: node update.js out
const fs = require("fs"), path = require("path");
const out = process.argv[2] || "out";
const SITE = process.env.SITE || "https://velvety-kringle-ddccfc.netlify.app";
const HEADERS = { "User-Agent": "card-app/1.0" };
const BUCKETS = 200, DAY = 864e5;
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const asking = v => (v.midPrice && (!v.lowPrice || v.midPrice <= v.lowPrice * 20) ? v.midPrice : v.lowPrice) || 0;
// Een echte verkoopprijs gaat altijd voor; de vraagprijs telt alleen als er niets verkocht is.
// Eén onzinaanbod (Arctibax: gevraagd $99.999, verkocht voor $1) mag nooit de waarde worden.
const silly = v => v.marketPrice && v.lowPrice > v.marketPrice * 5; // dan gaat ook oude onzin uit de geschiedenis
// Met de hand nagekeken omdat de bron hier niet klopt (31-12-2026). Bedragen in dollars, 0 = geen prijs.
const FIXED = {
  "106999e": 7000, // Charizard Base Set 1st Edition: bron geeft $500 verkocht en $100.000 gevraagd
  "183195": 0,     // Ace Trainer (International Challenge) [Staff]: alleen een bedrag van $60.000
};
const round = v => Math.round(v * 100) / 100;

async function get(url) {
  for (let n = 0; ; n++) {
    await sleep(250); // rustig aan, dat vraagt tcgcsv
    try {
      const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(60000) });
      if (r.status === 403 || r.status === 404) return null;
      if (r.status === 429) await sleep(600000);
      if (!r.ok) throw new Error(url + " " + r.status);
      return await r.json();
    } catch (e) {
      if (n === 3) throw e;
      await sleep(3000 * (n + 1));
    }
  }
}

(async () => {
  const prices = {}, junk = new Set();
  let total = 0, failed = 0;
  for (const cat of [3, 85]) { // Engels en Japans
    const base = "https://tcgcsv.com/tcgplayer/" + cat;
    const groups = (await get(base + "/groups")).results;
    total += groups.length;
    for (const g of groups) {
      try {
        const rows = (await get(`${base}/${g.groupId}/prices`))?.results || [];
        const best = new Map();
        for (const v of rows) {
          const key = v.productId + (/^1st Edition/.test(v.subTypeName) ? "e" : "");
          const old = best.get(key);
          if (!old || (v.marketPrice || 0) > (old.marketPrice || 0)) best.set(key, v);
        }
        for (const [key, v] of best) {
          const usd = round(v.marketPrice || asking(v));
          if (usd) prices[key] = [usd, v.lowPrice > usd * 20 ? 0 : round(v.lowPrice || 0)];
          if (silly(v)) junk.add(key);
        }
      } catch (e) { failed++; console.error(g.name + ": " + e.message); }
    }
  }
  for (const [key, usd] of Object.entries(FIXED)) { prices[key] = [usd, 0]; junk.add(key); }
  // liever niets publiceren dan de helft
  if (failed > total * 0.05 || Object.keys(prices).length < 30000) throw new Error("te veel mislukt: " + failed + " van " + total);

  const today = new Date().toISOString().slice(0, 10);
  const hist = path.join(out, "history");
  fs.mkdirSync(hist, { recursive: true });
  const buckets = Array.from({ length: BUCKETS }, () => []);
  for (const key of Object.keys(prices)) buckets[parseInt(key, 10) % BUCKETS].push(key);
  for (let i = 0; i < BUCKETS; i++) {
    const file = path.join(hist, i + ".json");
    let old = null;
    try { old = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    // de eerste keer beginnen met de geschiedenis die al in de app zit
    if (!old) old = (await get(`${SITE}/data/history/${i}.json`).catch(() => null)) || { days: [], p: {} };
    const days = old.days.filter(d => d !== today).concat(today);
    // laatste maand elke dag, daarvoor een per week, tot een half jaar
    const keep = [];
    let weekly = -Infinity;
    for (const d of days) {
      const age = (Date.parse(today) - Date.parse(d)) / DAY;
      if (age > 183) continue;
      if (age <= 31) keep.push(d);
      else if (Date.parse(d) - weekly >= 7 * DAY) { keep.push(d); weekly = Date.parse(d); }
    }
    const at = new Map(old.days.map((d, k) => [d, k]));
    const p = {};
    for (const key of new Set([...Object.keys(old.p), ...buckets[i]])) {
      const row = keep.map(d => (d === today ? prices[key]?.[0] || 0 : old.p[key]?.[at.get(d)] || 0));
      const clean = junk.has(key) ? row.map(x => (x > (prices[key]?.[0] || 0) * 4 ? 0 : x)) : row;
      if (clean.some(Boolean)) p[key] = clean;
    }
    fs.writeFileSync(file, JSON.stringify({ days: keep, p }));
  }
  fs.writeFileSync(path.join(out, "live.json"), JSON.stringify({ made: today, p: prices }));
  console.log(Object.keys(prices).length + " prijzen van " + today + ", " + failed + " groepen mislukt");
})().catch(e => { console.error(e.message); process.exit(1); });
