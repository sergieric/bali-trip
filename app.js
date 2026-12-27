{
const D = (typeof BALI !== "undefined") ? BALI : require("./data.js");
const DAY0 = Date.parse((D.day0 || "1970-01-01") + "T00:00:00Z"); // first trip day, kept with the trip data

const toM = s => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
const fmt = m => { m = Math.round(m); const h = Math.floor(m / 60) % 24, mm = m % 60; return String(h).padStart(2, "0") + ":" + String(mm).padStart(2, "0"); };
const dur = m => m < 60 ? m + "m" : Math.floor(m / 60) + "h" + (m % 60 ? " " + (m % 60) + "m" : "");
const r5 = x => Math.ceil(x / 5) * 5;
const km1 = x => (Math.round(x * 10) / 10).toString();

function hav(a, b) {
  const R = 6371, t = Math.PI / 180, A = D.places[a], B = D.places[b];
  const dLa = (B[1] - A[1]) * t, dLo = (B[2] - A[2]) * t;
  const h = Math.sin(dLa / 2) ** 2 + Math.cos(A[1] * t) * Math.cos(B[1] * t) * Math.sin(dLo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

const ALIAS = D.alias || {}; // measured-leg stand-ins, kept with the trip data

function lookup(a, b) {
  const get = (x, y) => D.maps[x + "|" + y] || D.maps[y + "|" + x];
  const direct = get(a, b);
  if (direct) return { m: direct[0], k: direct[1], est: !!direct[2] };
  const ca = [[a, 0]], cb = [[b, 0]];
  if (ALIAS[a]) ca.push([ALIAS[a], hav(a, ALIAS[a])]);
  if (ALIAS[b]) cb.push([ALIAS[b], hav(b, ALIAS[b])]);
  for (const [x, ex] of ca) for (const [y, ey] of cb) {
    const g = get(x, y);
    if (g && (ex || ey)) { const extra = (ex + ey) * 1.35; return { m: Math.round(g[0] + extra / 22 * 60), k: g[1] + extra, est: true }; }
  }
  return null;
}

function leg(a, b, car) {
  if (!a || !b || a === b || !D.places[a] || !D.places[b]) return null; // a stop can name a place this phone does not have
  const straight = hav(a, b);
  if (straight < (car === "bus" ? 1.2 : 1.0)) {
    const w = Math.ceil(straight * 1.3 / 4.2 * 60);
    return { mode: "walk", km: straight * 1.3, maps: w, plan: r5(w + 3), est: true, from: a, to: b };
  }
  const L = lookup(a, b);
  const km = L ? L.k : straight * 1.35;
  const maps = L ? L.m : Math.round(6 + km / 27 * 60);
  return { mode: car, km, maps, plan: r5(maps * 1.35 + 5), est: !L || L.est, from: a, to: b };
}

function compute(day, order) {
  const byId = {}; day.items.forEach(i => byId[i.id] = i);
  const items = (order || day.items.map(i => i.id)).map(id => byId[id]).filter(Boolean);
  day.items.forEach(i => { if (!items.includes(i)) items.push(i); });
  let cur = toM(day.start), place = day.from, busEnd = 0;
  const out = [];
  for (const it of items) {
    const r = { it, leg: null, wait: 0, late: 0 };
    let arr = cur;
    if (it.p && it.p !== place) { r.leg = leg(place, it.p, day.car); if (r.leg) arr = cur + r.leg.plan; }
    if (it.fix) {
      const f = toM(it.fix);
      if (arr < f) { r.wait = f - arr; arr = f; }
      else if (arr > f + 5) r.late = arr - f;
    }
    if (r.leg) { r.leg.dep = cur + r.wait; place = it.p; if (r.leg.mode === "bus") busEnd = arr; }
    r.start = arr;
    if (it.due && arr > toM(it.due)) r.late = arr - toM(it.due);
    cur = arr + it.d;
    r.end = cur;
    out.push(r);
  }
  let over = 0;
  if (day.hiace) over = Math.max(0, busEnd - (toM(day.hiace) + 12 * 60));
  return { rows: out, end: out[out.length - 1].start, over };
}

// Grab estimate for ONE car, in thousands of rupiah, as [low, high]. Rates live in the trip data: grab = { base, km, min }.
function fare(L) {
  const G = D.grab; if (!G || !L || L.mode !== "car") return null;
  return [0, 1].map(i => { const v = Math.max(G.min[i], G.base[i] + G.km[i] * L.km) / 5; return 5 * (i ? Math.ceil(v) : Math.floor(v)); });
}
const dayFare = rows => { const f = rows.map(r => fare(r.leg)).filter(Boolean); return f.length ? { n: f.length, v: f.reduce((a, x) => [a[0] + x[0], a[1] + x[1]], [0, 0]) } : null; };
const rpk = v => v[1] < 1000 ? "Rp" + v[0] + "-" + v[1] + "rb" : "Rp" + v.map(x => (x / 1000).toFixed(1).replace(".", ",")).join("-") + "jt";

// ----- Plan B: indoor stand-ins for an outdoor stop. Choices live in the trip data: planb = { pool: { place: {...} }, for: { "day.stop": [[place, changes], ...] } } -----
const PB = D.planb || { pool: {}, for: {} };
const pbHours = (o, wd) => (o.cl || []).includes(wd) ? null : (o.ow && o.ow[wd]) || o.op; // [opens, closes] in minutes on that weekday, null = closed
// put a choice in the list in place of the stop; the stop it replaces travels inside the new one, so it can always come back
function pbPut(items, it, o) {
  const out = JSON.parse(JSON.stringify(items)), k = out.findIndex(x => x.id === it.id); if (k < 0) return out;
  const old = out[k], n = { id: "pb-" + it.id, t: o.t || "act", title: o.title, p: o.p, d: o.d, note: o.note };
  if (o.kid) n.kid = 1; if (o.fix) n.fix = o.fix; if (old.g) n.g = old.g; if (old.by) n.by = old.by; if (o.sug) n.sug = o.sug;
  n.pb = { o: old, n: (out[k + 1] || {}).id, w: [] };
  out.splice(k, 1);
  for (const id in o.with || {}) { const s = out.find(x => x.id === id); if (!s) continue; const w = { id, a: {}, b: {} }; for (const f in o.with[id]) { w.a[f] = s[f] === undefined ? null : s[f]; w.b[f] = o.with[id][f]; if (w.b[f] === null) delete s[f]; else s[f] = w.b[f]; } n.pb.w.push(w); }
  const a = o.aft ? out.findIndex(x => x.id === o.aft) : -1;
  out.splice(a >= 0 ? a + 1 : k, 0, n); return out;
}
function pbBack(items, id) {
  const out = JSON.parse(JSON.stringify(items)), k = out.findIndex(x => x.id === id), pb = k >= 0 && out[k].pb; if (!pb) return out;
  out.splice(k, 1);
  pb.w.forEach(w => { const s = out.find(x => x.id === w.id); if (s) for (const f in w.b) if (JSON.stringify(s[f] === undefined ? null : s[f]) === JSON.stringify(w.b[f])) { if (w.a[f] === null) delete s[f]; else s[f] = w.a[f]; } }); // a field someone changed by hand since then stays
  const j = out.findIndex(x => x.id === pb.n); out.splice(j >= 0 ? j : Math.min(k, out.length), 0, pb.o); return out;
}
// the choices for a stop, each with the time it would really start that day
function pbList(day, items, it, wd) {
  if (!it || !it.p || it.lock || it.pb || !D.places[it.p]) return [];
  const own = PB.for[day.id + "." + it.id], used = items.filter(x => x.id !== it.id).map(x => x.p);
  if (!own && !it.out) return [];
  const view = L => compute(Object.assign({}, day, { items: L }), null), now = view(items).rows.find(r => r.it.id === it.id);
  const make = o => {
    const h = pbHours(o, wd), go = () => view(pbPut(items, it, o)).rows.find(r => r.it.id === "pb-" + it.id);
    let r = go(); if (h && !o.fix && r.start < h[0]) { o.fix = fmt(h[0]); r = go(); } // too early: wait for the doors, shown as free time
    return { o, r, h, ok: !!h && r.start + Math.min(45, o.d) <= h[1] && !r.late };
  };
  const pick = (p, x) => PB.pool[p] && D.places[p] ? Object.assign({ p }, PB.pool[p], x) : null;
  if (own) return own.map(x => pick(x[0], x[1])).filter(o => o && !used.includes(o.p)).map(make);
  // no hand-picked choice (a stop somebody added): the two nearest that are open at that time
  return Object.keys(PB.pool).filter(p => !PB.pool[p].nf && D.places[p] && !used.includes(p) && hav(it.p, p) < 12).sort((a, b) => hav(it.p, a) - hav(it.p, b)).slice(0, 8)
    .map(p => make(pick(p, Object.assign({ d: Math.max(45, Math.min(it.d || 60, PB.pool[p].d)) }, it.fix ? { fix: it.fix } : {})))).filter(x => x.ok && Math.abs(x.r.start - now.start) < 150).slice(0, 2);
}
// ----- stable ids: restaurant option k, dish id, else a name slug, so votes and orders survive a re-ordered list -----
const slug = s => String(s == null ? "" : s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
const optId = o => String(o.k || slug(o.name));

// ----- pre-order to receipt: loose name matching. Only ever a suggestion. -----
const GENERIC = /^(warung|warong|waroeng|resto|restaurant|restoran|rumah|makan|rm|kedai|cafe|kafe|the|bali|and|dan|di|at|pt|cv)$/;
const words = s => slug(s).split("-").filter(w => w && !/^\d+x?$|^x\d+$/.test(w));
const same = (a, b) => a === b || Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a));
function likeness(a, b) { // two word lists, 0 to 1
  if (!a.length || !b.length) return 0;
  if (a.join("") === b.join("")) return 1;
  const left = b.slice(); let m = 0;
  a.forEach(w => { const k = left.findIndex(x => same(w, x)); if (k >= 0) { left.splice(k, 1); m++; } });
  const d = 2 * m / (a.length + b.length);
  return m === Math.min(a.length, b.length) && m >= 2 ? Math.max(d, 0.75) : d;
}
function samePlace(a, b) {
  const clean = s => { const w = words(s), c = w.filter(x => !GENERIC.test(x)); return c.length ? c : w; };
  const x = clean(a), y = clean(b), p = x.join(""), q = y.join("");
  return !!p && !!q && (Math.min(p.length, q.length) >= 4 && (p.includes(q) || q.includes(p)) || likeness(x, y) >= 0.65);
}
// items: the receipt's [{name, price, units: [{who, all}]}]; dishes: [{n, q: [a, b, c]}] as ordered.
// by["item.unit"] = accounts suggested for that unit, unknown[item] = not in the pre-order, missing = ordered but not on the receipt
function suggestPicks(items, dishes) {
  const by = {}, unknown = [], lines = dishes.map(() => []), D2 = dishes.map(d => words(d.n));
  items.forEach((it, ii) => {
    if (!(it.price > 0)) return;
    const w = words(it.name); let best = -1, score = 0.7;
    D2.forEach((d, k) => { const v = likeness(d, w); if (v > score || v === score && best < 0) { best = k; score = v; } });
    if (best < 0) unknown[ii] = true; else lines[best].push({ ii, it, score });
  });
  const missing = [];
  dishes.forEach((d, k) => {
    const units = [];
    lines[k].sort((a, b) => b.score - a.score || a.ii - b.ii).forEach(l => l.it.units.forEach((u, ui) => units.push({ u, key: l.ii + "." + ui })));
    if (!units.length) { if (d.q.some(n => n > 0)) missing.push({ n: d.n, q: d.q.reduce((a, n) => a + n, 0) }); return; }
    // order 3 is Papa Mama: no account, so their portion is a unit split by 3, never shared with one person's
    const all = units.filter(x => x.u.all).length, spare = Math.max(0, all - (d.q[3] || 0));
    const need = d.q.map((n, p) => p === 3 ? n - all : n - units.filter(x => !x.u.all && x.u.who.includes(p)).length - spare);
    const put = (x, p) => { (by[x.key] = by[x.key] || []).push(p); need[p]--; };
    for (let more = true; more;) { // one each in turn, so a short receipt does not give everything to the first person
      more = false;
      need.forEach((n, p) => {
        if (n <= 0) return;
        const x = units.find(y => !y.u.all && !y.u.who.length && !by[y.key])
          || p !== 3 && units.find(y => !y.u.all && (by[y.key] || y.u.who.length) && !(by[y.key] || []).includes(p) && !(by[y.key] || []).includes(3) && !y.u.who.includes(p) && y.u.who.every(i => d.q[i] > 0)); // fewer on the bill than ordered: shared
        if (x) { put(x, p); more = true; }
      });
    }
  });
  return { by, unknown, missing };
}

// highest chance of rain (%) in the hours of a stop, from the hourly forecast; null when there is none
function rainAt(H, di, from, to) {
  if (!H) return null; let m = null, at = 0;
  for (let h = Math.floor(from / 60); h * 60 < Math.max(to, from + 1); h++) { const v = H[di * 24 + h]; if (typeof v === "number" && (m === null || v > m)) { m = v; at = h; } }
  return m === null ? null : { p: m, h: at };
}

if (typeof module !== "undefined") { module.exports = { compute, leg, fmt, toM, fare, dayFare, rpk, pbPut, pbBack, pbList, rainAt, slug, optId, samePlace, suggestPicks }; }

if (typeof document !== "undefined") {
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem("bali." + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem("bali." + k, JSON.stringify(v)); } catch (e) { } },
    del(k) { try { localStorage.removeItem("bali." + k); } catch (e) { } }
  };
  // line icons, 24px grid, drawn here so they work offline
  const P = {
    share: "M12 2v13M8 6l4-4 4 4M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7",
    food: "M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2M7 2v20M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3zm0 0v7",
    snack: "M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5M8.5 8.5v.01M16 15.5v.01M12 12v.01M11 17v.01M7 14v.01",
    spot: "M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14",
    act: "M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2zM13 5v2M13 17v2M13 11v2",
    stay: "M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9",
    info: "M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0zM12 7a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    kids: "M9 12h.01M15 12h.01M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5M19 6.3a9 9 0 0 1 1.8 3.9 2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1",
    bus: "M8 6v6M15 6v6M2 12h19.6M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2s-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3M9 18h5M7 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM16 16a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
    car: "M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2M9 17h6M7 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM17 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
    walk: "M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0zM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0zM16 17h4M4 13h4",
    clock: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 6v6l4 2",
    user: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
    alert: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z",
    check: "M20 6 9 17l-5-5",
    pencil: "M21.17 6.81a2.83 2.83 0 0 0-4-4L3.84 16.17a2 2 0 0 0-.5.83l-1.32 4.35a.5.5 0 0 0 .62.62l4.35-1.32a2 2 0 0 0 .83-.5zM15 5l4 4",
    images: "M18 22H4a2 2 0 0 1-2-2V6M22 13.5l-3.1-3.1a2 2 0 0 0-2.8 0L10 16.5M12 6.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3zM8 2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z",
    menu: "M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1zM8 7h8M8 11h8M8 15h5",
    x: "M18 6 6 18M6 6l12 12",
    left: "M15 18l-6-6 6-6", right: "M9 18l6-6-6-6",

    plus: "M12 5v14M5 12h14",
    grip: "M9 5h.01M9 12h.01M9 19h.01M15 5h.01M15 12h.01M15 19h.01",
    sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41",
    cloudsun: "M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.65a4 4 0 0 0-5.93-4.13M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6z",
    cloud: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9z",
    fog: "M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24M16 17H7M17 21H9",
    rain: "M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24M16 14v6M8 14v6M12 16v6",
    storm: "M6 16.33A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.97M13 12l-3 5h4l-3 5",
    photo: "M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3zM12 10a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
    wash: "M5 2h14a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zm7 6a5 5 0 1 0 0 10 5 5 0 0 0 0-10zm0 10a2.5 2.5 0 0 0 0-5 2.5 2.5 0 0 1 0-5M7 5.5h.01M10 5.5h.01",
    vote: "M9 12l2 2 4-4M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"
  };
  const I = (n, c) => `<svg class="i${c ? " " + c : ""}" viewBox="0 0 24 24" aria-hidden="true"><path d="${P[n]}"/></svg>`;
  const WX = c => c === 0 ? "sun" : c <= 2 ? "cloudsun" : c === 3 ? "cloud" : c <= 48 ? "fog" : c <= 82 ? "rain" : "storm";
  const LABEL = { food: "Food", snack: "Snack", spot: "Spot", act: "Activity", stay: "Stay", info: "Info", free: "Free time" };
  P.free = P.sun;
  P.star = "M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z";
  const WD = { Sabtu: "Saturday", Minggu: "Sunday", Senin: "Monday", Selasa: "Tuesday", Rabu: "Wednesday", Kamis: "Thursday", Jumat: "Friday" };
  const MO = { Des: "December", Jan: "January" };
  const dparts = d => { const s = d.name.split(" "); return { w: WD[s[0]] || s[0], n: s[1], m: MO[s[2]] || s[2] }; };
  const mapsUrl = (a, b) => { const A = D.places[a], B = D.places[b]; return "https://www.google.com/maps/dir/?api=1&origin=" + A[1] + "," + A[2] + "&destination=" + B[1] + "," + B[2] + "&travelmode=driving"; };
  const placeUrl = p => { const Q = D.places[p]; return "https://www.google.com/maps/search/?api=1&query=" + Q[1] + "," + Q[2]; };

  let dayIx = Math.min(D.days.length - 1, Math.max(0, store.get("day") | 0));
  let tab = store.get("tab") || "itin";
  let sortable = null;

  const clone = x => JSON.parse(JSON.stringify(x));
  function getItems(day) {
    const st = store.get("items." + day.id);
    if (Array.isArray(st) && st.length) return st;
    const items = clone(day.items), ord = store.get("order." + day.id);
    if (Array.isArray(ord)) items.sort((a, b) => ord.indexOf(a.id) - ord.indexOf(b.id));
    return items;
  }
  // ----- undo: everything one action changes in the itinerary (also over two days) is one step -----
  const hist = []; let before = null, pillT = 0;
  const planKeys = () => { const o = {}; D.days.forEach(d => ["items.", "order."].forEach(p => o[p + d.id] = JSON.stringify(store.get(p + d.id) ?? null))); return o; };
  function track() {
    if (before) return; before = planKeys();
    queueMicrotask(() => {
      const now = planKeys(), step = {}; for (const k in now) if (now[k] !== before[k]) step[k] = [before[k], now[k]];
      before = null; if (!Object.keys(step).length) return;
      hist.push(step); if (hist.length > 20) hist.shift();
      renderUndo(true);
    });
  }
  function renderUndo(show) { // the pill leaves after a while, the button under the list stays
    const b = $("#undo2"); if (b) b.hidden = !hist.length;
    if (show || !hist.length) { clearTimeout(pillT); F("undo").hidden = !hist.length; if (hist.length) pillT = setTimeout(() => F("undo").hidden = true, 20000); }
  }
  function undo() {
    const step = hist.pop(); if (!step) return;
    const now = planKeys(), ok = Object.keys(step).every(k => now[k] === step[k][1]);
    if (ok) for (const k in step) { const v = JSON.parse(step[k][0]); if (v == null) store.del(k); else store.set(k, v); }
    renderDay(); renderUndo(true); if (tab === "map") renderMap();
    toast(ok ? "Undone" : "Someone else changed this after you, so it stays.");
  }
  function saveItems(day, items) {
    track();
    store.del("order." + day.id);
    if (JSON.stringify(items) === JSON.stringify(day.items)) store.del("items." + day.id); else store.set("items." + day.id, items);
    renderDay();
  }
  const isChanged = day => !!(store.get("items." + day.id) || store.get("order." + day.id));
  const grpOf = day => day.groups ? (store.get("grp." + day.id) || day.groups[0].id) : null;
  const viewItems = day => { const g = grpOf(day), L = getItems(day); return (g ? L.filter(i => !i.g || i.g === g) : L).map(chosen); };
  const stopById = id => viewItems(D.days[dayIx]).find(x => x.id === id);
  const calc = day => compute(Object.assign({}, day, { items: viewItems(day) }), null);

  const doneSet = day => new Set(store.get("done." + day.id) || []);

  function wxFor(p, di) { const Q = D.places[p]; const w = Q && D.weather[Q[3]] && D.weather[Q[3]][di]; return w ? { i: WX(w[0]), p: w[1] } : null; }

  // fresh forecast from Open-Meteo, one request per region; the last answer is kept for when there is no signal
  const WXH = 3 * 36e5, REG = Object.keys(D.weather);
  const RAIN = 60; // the Plan B card comes out by itself from this chance of rain (%)
  let hourly = {}, wxAt = 0; // region -> chance of rain per hour, from the first trip day 00:00
  const weekday = di => new Date(DAY0 + di * 864e5).getUTCDay();
  const rainOf = r => { const Q = r.it.p && D.places[r.it.p]; return Q ? rainAt(hourly[Q[3]], dayIx, r.start, r.end) : null; };
  const over = r => Date.now() > DAY0 - 8 * 36e5 + dayIx * 864e5 + r.end * 6e4; // Bali is UTC+8
  function useWx(x) {
    if (!x || !x.w) return false;
    hourly = x.h || {}; wxAt = x.at;
    REG.forEach(k => { (x.w[k] || []).forEach((v, i) => { if (v && D.weather[k][i]) D.weather[k][i] = v; }); (x.t && x.t[k] || []).forEach((v, i) => { if (v && D.temp && D.temp[k] && D.temp[k][i]) D.temp[k][i] = v; }); });
    const e = $("#wx-at"); if (e) e.textContent = "Terakhir diperbarui " + new Date(x.at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + ".";
    return true;
  }
  async function freshWx() {
    const old = store.get("wx"), last = new Date(DAY0 + (D.days.length - 1) * 864e5);
    if (document.hidden || old && old.h && Date.now() - old.at < WXH || Date.now() > DAY0 + D.days.length * 864e5) return;
    const iso = d => d.toISOString().slice(0, 10), mid = REG.map(k => { const L = Object.values(D.places).filter(q => q[3] === k && !q[4]), avg = i => (L.reduce((a, q) => a + q[i], 0) / L.length).toFixed(2); return [avg(1), avg(2)]; });
    try {
      const r = await fetch("https://api.open-meteo.com/v1/forecast?latitude=" + mid.map(m => m[0]) + "&longitude=" + mid.map(m => m[1]) + "&daily=weather_code,precipitation_probability_max,temperature_2m_max,temperature_2m_min&hourly=precipitation_probability&timezone=Asia%2FMakassar&start_date=" + iso(new Date(DAY0)) + "&end_date=" + iso(last));
      const j = [].concat(await r.json()); if (!r.ok || j.length !== REG.length) return;
      const x = { at: Date.now(), w: {}, t: {}, h: {} }, n = v => typeof v === "number";
      j.forEach((q, i) => { const d = q.daily; if (q.hourly) x.h[REG[i]] = q.hourly.precipitation_probability; x.w[REG[i]] = d.time.map((_, k) => n(d.weather_code[k]) && n(d.precipitation_probability_max[k]) ? [d.weather_code[k], d.precipitation_probability_max[k]] : null); x.t[REG[i]] = d.time.map((_, k) => n(d.temperature_2m_max[k]) && n(d.temperature_2m_min[k]) ? [d.temperature_2m_max[k], d.temperature_2m_min[k]] : null); });
      store.set("wx", x); useWx(x); renderDay();
    } catch (e) { } // no signal: the last forecast stays
  }

  // tap to call; the added ones are shared with the other phones like itinerary edits
  const telOf = t => { const s = String(t).replace(/[^\d+]/g, ""); return /^0/.test(s) ? "+62" + s.slice(1) : /^62/.test(s) ? "+" + s : s; };
  function renderContacts() {
    const box = $("#x-contacts"); if (!box) return;
    const added = store.get("items.contacts") || [], row = (c, i) => { const t = telOf(c.t), mob = /^\+628/.test(t); return `<div class="ct"><div><b>${esc(c.n)}</b><span>${esc(c.i ? c.i + " · " : "")}${esc(c.t)}</span></div><a class="msp on" href="tel:${esc(t)}">Call</a>${mob ? `<a class="msp" href="https://wa.me/${t.slice(1)}" target="_blank" rel="noopener">WA</a>` : ""}${i == null ? "" : `<button class="msp" data-ctdel="${i}" aria-label="Remove ${esc(c.n)}">×</button>`}</div>`; };
    box.innerHTML = `<h3>${I("user")}Contacts</h3>${(D.contacts || []).map(c => row(c)).join("")}${added.map(row).join("")}
      <details class="ctadd"><summary>Add contact</summary><form><input name="n" maxlength="40" placeholder="Sopir HiAce" aria-label="Name" required><input name="t" type="tel" inputmode="tel" maxlength="20" placeholder="0812…" aria-label="Phone number" required><p class="unc" hidden>Nomornya belum benar.</p><button class="btn add" type="submit">Save</button></form><p class="mnote">Semua yang pakai app ini bisa lihat.</p></details>`;
  }
  document.addEventListener("submit", e => {
    const f = e.target.closest("#x-contacts form"); if (!f) return; e.preventDefault();
    const t = f.t.value.trim(); if (!/^\+?\d{3,15}$/.test(telOf(t))) { f.querySelector(".unc").hidden = false; return; }
    store.set("items.contacts", (store.get("items.contacts") || []).concat({ n: f.n.value.trim(), t })); renderContacts();
  });
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-ctdel]"); if (!b) return;
    if (b.dataset.ok) { const L = store.get("items.contacts") || []; L.splice(+b.dataset.ctdel, 1); store.set("items.contacts", L); renderContacts(); }
    else { b.dataset.ok = 1; b.textContent = "Remove?"; setTimeout(() => { if (b.isConnected) { delete b.dataset.ok; b.textContent = "×"; } }, 3000); }
  });

  // ----- account identity (from signed-in session, never hardcoded) -----
  function authInfo() {
    const a = store.get("ms.auth") || {}, l = store.get("ms.list") || {};
    const names = (Array.isArray(l.names) && l.names.length ? l.names : Array.isArray(a.names) && a.names.length ? a.names : ["Account 1", "Account 2", "Account 3"]).slice(0, 3);
    const me = typeof a.me === "number" && a.me >= 0 && a.me < 3 ? a.me : 0;
    return { me, names, nm: i => i === 3 ? "Papa Mama" : names[i] || ("#" + (i + 1)) };
  }

  // ----- shared custom places from Google Maps search (items.places) -----
  const BASE_PLACES = new Set(Object.keys(D.places));
  function nearestReg(la, lo) {
    let best = REG[0] || "s", bd = 1e9;
    for (const k of BASE_PLACES) {
      const q = D.places[k]; if (!q || !q[3]) continue;
      const d = (q[1] - la) ** 2 + (q[2] - lo) ** 2;
      if (d < bd) { bd = d; best = q[3]; }
    }
    return best;
  }
  const mine = k => k + "_" + authInfo().me;
  function syncCustomPlaces() {
    const custom = Object.assign({}, ...["", "_0", "_1", "_2"].map(s => store.get("items.places" + s) || {}));
    for (const k in custom) {
      const v = custom[k];
      if (Array.isArray(v) && v.length >= 3 && typeof v[1] === "number" && typeof v[2] === "number") {
        D.places[k] = [String(v[0] || "Place"), v[1], v[2], v[3] || nearestReg(v[1], v[2]), 1];
      }
    }
  }
  syncCustomPlaces();

  // ----- food stops with more than one restaurant: the vote picks the place -----
  const optsOf = it => (it && it.sug && D.sug && D.sug[it.sug]) || [];
  const choices = it => it && it.t === "food" && optsOf(it).length >= 2 ? optsOf(it) : null;
  const synthKey = (sug, o) => "o_" + slug(sug) + "_" + slug(optId(o));
  function placeOf(sug, o) { // the option's own place, else its coordinates
    if (o.p && D.places[o.p]) return o.p;
    return D.places[synthKey(sug, o)] ? synthKey(sug, o) : null;
  }
  Object.entries(D.sug || {}).forEach(([sug, L]) => (L || []).forEach(o => {
    if (!(o.p && D.places[o.p]) && typeof o.lat === "number" && typeof o.lng === "number") D.places[synthKey(sug, o)] = [o.name, o.lat, o.lng, nearestReg(o.lat, o.lng), 1];
  }));
  const winner = it => { const v = choices(it) && voteStats(it.sug).lead; return v ? v.x : null; }; // most votes; a tie goes to the first option
  function chosen(it) {
    const o = winner(it), p = o && placeOf(it.sug, o);
    return p ? Object.assign({}, it, { p, rest: o.name }) : it;
  }

  // ----- Trip Info: Recommended Pickup & Delivery Laundry by Area -----
  const LAUNDRY = [
    {
      area: "Seminyak", rating: "5.0 Google",
      name: "Lavare Eco Laundry",
      sub: "Free pickup Seminyak, Petitenget & Kerobokan · +62 821-4119-686",
      rev: "1 mesin khusus 1 pelanggan (tidak dicampur orang lain), deterjen eco lembut untuk pakaian liburan, tersedia layanan next-day & 3-hour express. Admin WA aktif 24/7.",
      tel: "+628214119686",
      wa: "https://wa.me/628214119686?text=Halo%20Lavare%20Laundry%2C%20mau%20request%20pickup%20laundry%20di%20Seminyak",
      maps: "https://www.google.com/maps/search/?api=1&query=Lavare+Eco+Laundry+Bali",
      web: "https://lavareecolaundry.com/"
    },
    {
      area: "Kuta", rating: "4.8 Google (150+ ulasan)",
      name: "Laundry Moms Kuta",
      sub: "Jl. Kartika Plaza No. 9, Kuta · +62 812-3902-4525",
      rev: "Favorit keluarga & traveler di Kuta, Tuban & Legian. Tanpa minimal kg, timbangan difoto dulu ke WA sebelum dicuci (transparan), free antar-jemput resepsionis hotel, ada express 3-6 jam (~Rp35rb/kg).",
      tel: "+6281239024525",
      wa: "https://wa.me/6281239024525?text=Halo%20Laundry%20Moms%20Kuta%2C%20mau%20request%20pickup%20laundry%20di%20Kuta",
      maps: "https://www.google.com/maps/search/?api=1&query=Laundry+Moms+Kuta+Jl+Kartika+Plaza+No+9",
      web: "https://laundrymomskuta.com/"
    },
    {
      area: "Canggu", rating: "4.9 Google",
      name: "Libra Laundry Canggu",
      sub: "Jl. Raya Canggu No. 333x, Canggu · +62 823-1475-3013",
      rev: "Setiap potong pakaian dihitung & difoto satu-satu saat diterima agar tidak ada yang terselip, mesin cuci terpisah per customer, free pickup radius 6 km (Canggu, Berawa, Batu Bolong, Pererenan), tersedia express 3 jam & same-day 7 jam.",
      tel: "+6282314753013",
      wa: "https://wa.me/6282314753013?text=Halo%20Libra%20Laundry%2C%20mau%20request%20pickup%20laundry%20di%20Canggu",
      maps: "https://www.google.com/maps/search/?api=1&query=Libra+Laundry+Jl+Raya+Canggu+No+333x",
      web: "https://libralaundry.com/"
    }
  ];
  function renderLaundry() {
    const box = $("#x-laundry"); if (!box) return;
    box.innerHTML = `<h3>${I("wash")}Laundry · Antar Jemput</h3><p class="mnote" style="margin:0 0 4px">Semua menyediakan free pickup & delivery ke hotel/vila (kirim pin lokasi via WA).</p>` +
      LAUNDRY.map(x => `<div class="ldsec"><div class="ldhd"><span class="ldar">${I("info")} ${esc(x.area)}</span><span class="ldrt">★ ${esc(x.rating)}</span></div><div class="ldnm">${esc(x.name)}</div><div class="ldad">${esc(x.sub)}</div><div class="ldrv"><b>Review:</b> ${esc(x.rev)}</div><div class="ldac"><a class="msp on" href="tel:${esc(x.tel)}">Call</a><a class="msp wa" href="${esc(x.wa)}" target="_blank" rel="noopener">WA Pickup</a><a class="msp" href="${esc(x.maps)}" target="_blank" rel="noopener">Maps</a><a class="msp" href="${esc(x.web)}" target="_blank" rel="noopener">Web</a></div></div>`).join("");
  }

  // ----- Food Pre-order (- / + qty per account) & Restaurant Picks Voting -----
  // Each account has its own shared keys (items.ord_0..2, items.vot_0..2). Votes are written only by their owner; an order can be
  // picked for someone else, so boot.js merges two phones' changes to the same items.ord key.
  // items.ord_3 is Papa Mama: an order only, with no account, vote or share of its own.
  // Custom added menu items live in items.madd.
  const stopKey = (day, it) => it.sk || day.id + "." + it.id; // a stop moved to another day keeps its first key (sk), so its orders move along
  // orders are kept per restaurant where there is a choice
  const orderKey = (day, it) => { const o = winner(it); return stopKey(day, it) + (o ? "@" + optId(o) : ""); };
  // what a sheet is about: the stop as it stands, or one of its options (oid). Orders for an option live under stopKey@option.
  // oid "" is the stop's own key, di another day.
  function target(id, oid, di) {
    const day = D.days[di == null ? dayIx : di], raw = getItems(day).find(x => x.id === id); if (!raw) return null;
    if (oid == null) { const it = chosen(raw); return { day, raw, it, sk: orderKey(day, it) }; }
    if (oid === "") return { day, raw, it: { id, t: raw.t, p: raw.p }, sk: stopKey(day, raw) };
    const o = optsOf(raw).find(x => optId(x) === oid); if (!o) return null;
    return { day, raw, o, it: { id, t: raw.t, p: o.p, rest: o.name }, sk: stopKey(day, raw) + "@" + oid };
  }
  const hasFoodMenu = it => !!(it && (it.t === "food" || (it.p && D.menus && D.menus[it.p])));
  const hasRestoPicks = it => !!optsOf(it).length;
  const menuOf = it => (choices(it) && winner(it) ? D.menus && D.menus[winner(it).p] : it.p && D.menus && D.menus[it.p]) || null;
  const extraItems = sk => ["", "_0", "_1", "_2"].flatMap(s => (store.get("items.madd" + s) || {})[sk] || []);

  function menuCatalog(sk, it) {
    const m = menuOf(it) || {};
    const pickSet = new Set(((m.picks || []).map(x => x.n)));
    const kidName = m.kidPick && m.kidPick.n;
    const tagOf = n => n === kidName ? "Kids" : pickSet.has(n) ? "My pick" : "";
    const foods = [], drinks = [], used = new Set();
    const add = (to, kind) => x => {
      const base = String(x.id || slug(x.n)); let id = base;
      for (let k = 2; used.has(id); k++) id = base + "-" + k;
      used.add(id);
      to.push({ id, alt: x.id ? slug(x.n) : "", kind, n: x.n, p: x.p, d: x.d || "", ph: x.ph && x.ph.f ? x.ph : null, tag: tagOf(x.n) });
    };
    (m.food || []).forEach(add(foods, "food"));
    (m.snack || []).forEach(add(foods, "food"));
    (m.drink || []).forEach(add(drinks, "drink"));
    extraItems(sk).forEach(c => {
      if (!c || !c.id || !c.n || used.has(c.id)) return;
      used.add(c.id);
      const row = { id: c.id, alt: "", kind: c.k === "drink" ? "drink" : "food", n: c.n, p: null, d: "", ph: null, tag: "" };
      if (row.kind === "drink") drinks.push(row); else foods.push(row);
    });
    return { foods, drinks, all: foods.concat(drinks), found: m.found !== false && (foods.length > 0 || drinks.length > 0) };
  }

  const ORD = [0, 1, 2, 3]; // whose orders: the three accounts and Papa Mama
  function orderStats(sk, it) {
    const A = authInfo(), cat = menuCatalog(sk, it);
    const perAcc = ORD.map(i => {
      const raw = ((store.get("items.ord_" + i) || {})[sk]) || {}, out = {};
      cat.all.forEach(m => { const n = Math.max(0, parseInt(raw[m.id] !== undefined ? raw[m.id] : raw[m.alt], 10) || 0); if (n) out[m.id] = n; });
      return out;
    });
    const foods = [], drinks = [];
    let foodN = 0, drinkN = 0, totalRp = 0;
    cat.all.forEach(item => {
      const q = ORD.map(i => perAcc[i][item.id] || 0);
      const sum = q.reduce((a, n) => a + n, 0);
      if (sum > 0) {
        if (typeof item.p === "number") totalRp += sum * item.p;
        const who = ORD.map(i => q[i] > 0 ? `${A.nm(i)} (${q[i]})` : "").filter(Boolean).join(", ");
        const entry = { item, q, sum, who };
        if (item.kind === "drink") { drinks.push(entry); drinkN += sum; }
        else { foods.push(entry); foodN += sum; }
      }
    });
    return { A, cat, perAcc, foods, drinks, foodN, drinkN, totalN: foodN + drinkN, totalRp };
  }

  // one person's order for one restaurant
  function writeOrder(who, sk, order) {
    const key = "items.ord_" + who, all = Object.assign({}, store.get(key) || {});
    if (order && Object.keys(order).length) all[sk] = order; else delete all[sk];
    if (Object.keys(all).length) store.set(key, all); else store.del(key);
  }
  const orderOf = (who, sk) => Object.assign({}, ((store.get("items.ord_" + who) || {})[sk]) || {});

  function setDishQty(who, sk, dishId, delta, alt) {
    const cur = orderOf(who, sk);
    if (alt && alt !== dishId && cur[alt] !== undefined) { if (cur[dishId] === undefined) cur[dishId] = cur[alt]; delete cur[alt]; }
    const next = Math.max(0, Math.min(20, (parseInt(cur[dishId], 10) || 0) + delta));
    if (next > 0) cur[dishId] = next; else delete cur[dishId];
    writeOrder(who, sk, cur);
  }

  function addCustomMenuItem(who, sk, kind, name) {
    const clean = String(name || "").trim().slice(0, 70); if (!clean) return;
    const id = "c" + Date.now().toString(36) + authInfo().me;
    const key = mine("items.madd"), all = Object.assign({}, store.get(key) || {});
    all[sk] = (all[sk] || []).slice(-40).concat({ id, k: kind === "drink" ? "drink" : "food", n: clean });
    store.set(key, all);
    setDishQty(who, sk, id, 1);
  }

  function voteStats(sugKey) {
    const A = authInfo(), L = (D.sug && D.sug[sugKey]) || [];
    const perAcc = [0, 1, 2].map(i => ((store.get("items.vot_" + i) || {})[sugKey]) || []);
    const rows = L.map((x, idx) => {
      const id = optId(x), voters = [0, 1, 2].filter(i => Array.isArray(perAcc[i]) && (perAcc[i].includes(id) || perAcc[i].includes(slug(x.name))));
      return { x, id, idx, voters, n: voters.length, my: voters.includes(A.me) };
    });
    const maxN = Math.max(0, ...rows.map(r => r.n));
    const totalVotes = rows.reduce((a, r) => a + r.n, 0);
    const lead = maxN > 0 ? rows.find(r => r.n === maxN) : null;
    return { A, rows, maxN, totalVotes, lead };
  }

  function togglePickVote(sugKey, id) {
    const key = mine("items.vot"), row = voteStats(sugKey).rows.find(r => r.id === id); if (!row) return;
    const all = Object.assign({}, store.get(key) || {});
    const cur = (Array.isArray(all[sugKey]) ? all[sugKey] : []).filter(v => v !== id && v !== slug(row.x.name));
    if (!row.my) cur.push(id);
    if (cur.length) all[sugKey] = cur; else delete all[sugKey];
    if (Object.keys(all).length) store.set(key, all); else store.del(key);
  }

  // ----- food order report (Expenses tab): every stop or option that has an order, by date. A report only, never part of the expense totals -----
  function orders() {
    const keys = [...new Set(ORD.flatMap(i => Object.keys(store.get("items.ord_" + i) || {})))];
    return D.days.flatMap((day, di) => getItems(day).flatMap(raw => {
      const pre = stopKey(day, raw), p = dparts(day);
      return keys.filter(k => k === pre || k.startsWith(pre + "@")).map(k => {
        const oid = k !== pre ? k.slice(pre.length + 1) : choices(raw) ? "" : null, T = target(raw.id, oid, di); if (!T || T.sk !== k) return null;
        const os = orderStats(k, T.it); if (!os.totalN) return null;
        const Q = T.it.p && D.places[T.it.p];
        return { di, date: `${p.w} ${p.n} ${p.m}`, id: raw.id, oid, title: raw.title, name: T.it.rest || (Q ? Q[0] : raw.title), lines: os.foods.concat(os.drinks).map(e => ({ n: e.item.n, sum: e.sum, who: e.who })), total: os.totalRp };
      }).filter(Boolean);
    }));
  }
  let shownOrders = [];
  function renderOrders() {
    const box = $("#x-orders"); if (!box) return;
    shownOrders = orders();
    box.innerHTML = `<h3>${I("food")}Pesanan makanan</h3>` + (shownOrders.length ? `<ul class="recent">${shownOrders.map((x, i) => `<li data-order="${i}" role="button" tabindex="0"><div><b>${esc(x.name)}</b><span>${esc(x.date)} · ${esc(x.title)}</span>${x.lines.map(l => `<span class="ol">${l.sum}× ${esc(l.n)}: ${esc(l.who)}</span>`).join("")}</div>${x.total ? `<b>Est. ${rp(x.total)}</b>` : ""}</li>`).join("")}</ul>` : `<p class="mnote">Belum ada pesanan makanan.</p>`);
  }
  function openOrder(i) {
    const x = shownOrders[i]; if (!x) return;
    pickState = { id: x.id, mode: "food", oid: x.oid, di: x.di };
    openRecap();
  }

  // the pre-order behind a scanned receipt: same date, same restaurant name
  function suggestFor(bill) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(bill.date || ""); if (!m || !bill.items) return null;
    const day = D.days[Math.round((Date.UTC(+m[3], m[2] - 1, +m[1]) - DAY0) / 864e5)]; if (!day) return null;
    let best = null;
    getItems(day).forEach(raw => {
      const tries = optsOf(raw).map(o => ({ sk: stopKey(day, raw) + "@" + optId(o), names: [o.name, ((D.menus || {})[o.p] || {}).name], it: { id: raw.id, t: raw.t, p: o.p } }))
        .concat(!choices(raw) && hasFoodMenu(raw) ? [{ sk: stopKey(day, raw), names: [((D.menus || {})[raw.p] || {}).name, (D.places[raw.p] || [])[0], raw.title], it: raw }] : []);
      tries.forEach(c => {
        const name = c.names.find(n => n && samePlace(n, bill.merchant)); if (!name) return;
        const os = orderStats(c.sk, c.it), dishes = os.foods.concat(os.drinks).map(e => ({ n: e.item.n, q: e.q })); // the option's own menu, whatever leads the vote now
        if (!dishes.length) return;
        const res = suggestPicks(bill.items, dishes), hit = bill.items.filter((x, i) => x.price > 0 && !res.unknown[i]).length;
        if (!best || hit > best.hit) best = Object.assign({ name, hit }, res);
      });
    });
    return best;
  }

  // photos for one bill: its own photo, then the dishes on it, then the place (the stop of that day first, then any place)
  function billPhotos(bill) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(bill.date || ""), M = D.menus || {}, G = D.gal || {};
    const shop = String(bill.merchant).replace(/\(.*?\)/g, ""), same = names => names.some(n => n && samePlace(n, shop)); // "(Minum)" is a note, not the name
    const at = m ? Math.round((Date.UTC(+m[3], m[2] - 1, +m[1]) - DAY0) / 864e5) : -1;
    let stop = null, p = null;
    [D.days[at], ...D.days].some(day => day && getItems(day).some(raw => {
      const o = optsOf(raw).find(o => same([o.name, (M[o.p] || {}).name]));
      if (o) { p = o.p; if (p === raw.p) stop = raw; return true; } // the stop's own picture is of its planned place only
      if (choices(raw) || !same([(M[raw.p] || {}).name, (D.places[raw.p] || [])[0], raw.title])) return false;
      stop = raw; p = raw.p; return true;
    }));
    if (!stop && !p) p = Object.keys(D.places).find(k => same([(M[k] || {}).name, D.places[k][0]]));
    const menu = M[p] || {}, names = (bill.items || []).map(i => words(i.name));
    const dishes = [].concat(menu.food || [], menu.snack || [], menu.drink || [])
      .filter(d => d.ph && d.ph.f && names.some(w => likeness(words(d.n), w) >= 0.7)).map(d => [d.ph.f, d.n, d.ph.c || "", 1, d.ph.u]);
    const place = stop ? galList(stop).filter(g => !g.post) : G[p] || [];
    return (bill.own ? [["data:image/jpeg;base64," + bill.own, bill.merchant, ""]] : []).concat(dishes, place);
  }
  function showBillPhotos(bill) { showPhotos({ title: bill.merchant, bill: bill.id }, billPhotos(bill)); }
  const billShown = id => !!gal && !F("gal").hidden && gal.it.bill === id;

  function renderTrip() {
    const now = Date.now(), dayMs = 864e5, start = DAY0 - 7 * 36e5, n = D.days.length;
    let label, pct;
    if (now < start) { const left = Math.ceil((start - now) / dayMs); label = left === 1 ? "1 day to go" : left + " days to go"; pct = Math.max(4, 100 - left / 30 * 100); }
    else if (now < start + n * dayMs) { const k = Math.floor((now - start) / dayMs) + 1; label = "Day " + k + " of " + n; pct = k / n * 100; }
    else { label = "Trip done"; pct = 100; }
    $("#trip").innerHTML = `<div class="tr-h"><span>Trip ready</span><b>${label}</b></div><div class="bar"><i style="width:${pct.toFixed(0)}%"></i></div>`;
  }

  function renderDates() {
    $("#dates").innerHTML = D.days.map((d, i) => { const p = dparts(d); return `<button class="dt${i === dayIx ? " on" : ""}" data-i="${i}" aria-pressed="${i === dayIx}" aria-label="${p.w} ${p.n} ${p.m}"><span class="w">${p.w}</span><span class="n">${p.n}</span><span class="m">${p.m}</span>${d.groups ? `<span class="gb">2 groups</span>` : ""}</button>`; }).join("");
    const on = $("#dates .on"); if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest", inline: "center" });
  }

  function renderDay() {
    const day = D.days[dayIx], c = calc(day), p = dparts(day), items = getItems(day);
    const pic = items.find(i => i.img) || day.items.find(i => i.img);
    const w = wxFor(day.items[0].p, dayIx), cost = dayFare(c.rows);
    $("#hero").innerHTML = `<div class="db"><span class="w">${p.w}</span><span class="n">${p.n}</span><span class="m">${p.m}</span></div>
      <div class="ph">${pic ? `<img src="img/${esc(pic.img)}.jpg" alt="">` : ""}</div>`;
    $("#sum").innerHTML = `
      <div class="tile">${w ? I(w.i) : I("cloud")}<span>Weather</span><b>${w ? w.p + "% rain" : "No data"}</b></div>
      <div class="tile">${I(day.car)}<span>${day.car === "bus" ? "HiAce" : cost ? "Grab, 1 mobil" : "Grab"}</span><b${cost ? ' class="gr1"' : ""}>${day.hiace ? fmt(toM(day.hiace)) : cost ? rpk(cost.v) : "On call"}</b></div>
      <div class="tile">${I("stay")}<span>Stay</span><b>${esc(day.stay.split(",")[0])}</b></div>
      ${cost ? `<p class="dn">Estimasi Grab hari ini untuk 1 mobil (4 kursi), ${cost.n} perjalanan. Harga asli lihat di Grab.</p>` : ""}
      ${day.note ? `<p class="dn">${esc(day.note)}</p>` : ""}`;
    const done = doneSet(day), g = grpOf(day);
    $("#grp").hidden = !day.groups;
    if (day.groups) {
      $("#grp").innerHTML = `<div class="gh2"><b>2 groups today</b><span>Tap A or B to switch</span></div>
        <div class="gsw" role="tablist">${day.groups.map((x, i) => `<button role="tab" data-grp="${x.id}" aria-selected="${x.id === g}" class="g-${x.id}"><b>${String.fromCharCode(65 + i)} · ${esc(x.name)}</b><span>${esc(x.who)}</span></button>`).join("")}</div>`;
    }
    $("#list").className = g ? "grp-" + g : "";
    $("#list").innerHTML = c.rows.map(r => card(r, done, day)).join("");
    fillPics($("#list"));
    document.querySelectorAll("#list .pbw").forEach(w => { w.scrollLeft = pbAt[day.id + "." + w.dataset.pbw] || 0; }); // a refresh keeps the card that is showing
    $("#foot").innerHTML = `<button id="add" class="btn add">${I("plus")}Add stop</button>
      <p>Ends around <b>${fmt(c.end)}</b>${c.over ? `<br>HiAce overtime about ${dur(r5(c.over))}, about Rp${Math.ceil(c.over / 30) * (D.otRate || 0)}k` : ""}</p>
      ${isChanged(day) ? `<button id="reset" class="btn">Reset to original plan</button>` : ""}
      <button id="undo2" class="btn" data-undo hidden>↶ Undo last change</button>`;
    renderUndo();
    renderOrders();
    initSort();
  }

  // Plan B cards. They come out by themselves when rain is likely in the hours of the stop, or by hand with the Plan B button.
  const pbOpen = {}, pbAt = {}; // stops opened by hand, and the ones now showing a Plan B card (this phone, this visit)
  const pbFor = it => pbList(D.days[dayIx], viewItems(D.days[dayIx]), it, weekday(dayIx));
  const hrs = x => x.o.ht || (x.h ? "Buka " + fmt(x.h[0]) + " sampai " + fmt(x.h[1]) : "Tutup hari ini");
  const wayTo = x => x.r.leg ? `${dur(x.r.leg.plan)} · ${km1(x.r.leg.km)} km` : "Di tempat yang sama";
  function pbCards(it, L, rain) {
    return `<div class="pbs">${L.map((x, i) => `<div class="pbc" data-pbo="${i}">
      <div class="pbt" aria-hidden="true">${I("rain")}<span>Plan B</span></div>
      <div class="pbb"><div class="pbk">Plan B${L.length > 1 ? ` · ${i + 1} dari ${L.length}` : ""}<button class="pbx" data-pbx aria-label="Close Plan B">${I("x")}</button></div>
        <b>${esc(x.o.title)}</b>
        <span class="pbm">${fmt(x.r.start)} · ${wayTo(x)}</span>
        <span class="pbm${x.ok ? "" : " bad"}">${hrs(x)}</span>
        <span class="pbw1">${esc(x.o.why)}</span>
        <div class="pba"><button class="pbs1" data-pbswap="${i}"${x.ok ? "" : " disabled"}>Swap</button><button class="pbs2" data-pbinfo="${i}">Details</button></div></div>
    </div>`).join("")}</div>`;
  }
  const pbW = id => document.querySelector(`#list [data-pbw="${id}"]`);
  function pbGo(w, i) { const c = w.querySelectorAll(".pbc")[i]; if (c) w.scrollTo({ left: c.offsetLeft - w.querySelector(".item").offsetLeft, behavior: "smooth" }); }
  function openPb(id) { const w0 = pbW(id); if (!w0 || !w0.querySelector(".pbc")) { pbOpen[D.days[dayIx].id + "." + id] = 1; renderDay(); } const w = pbW(id); if (!w) return; w.scrollIntoView({ block: "nearest" }); requestAnimationFrame(() => pbGo(w, 0)); }
  function closePb(id) {
    const k = D.days[dayIx].id + "." + id, w = pbW(id); delete pbAt[k];
    if (w) w.scrollTo({ left: 0, behavior: "smooth" });
    if (pbOpen[k]) { delete pbOpen[k]; setTimeout(renderDay, w ? 320 : 0); }
  }
  function toast(t) { const e = F("mstoast"); if (!e) return; e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 4000); }
  function doSwap(id, i) {
    const day = D.days[dayIx], it = getItems(day).find(x => x.id === id), x = pbFor(it)[i]; if (!x || !x.ok) return;
    delete pbOpen[day.id + "." + id]; delete pbAt[day.id + "." + id];
    closeInfo(); saveItems(day, pbPut(getItems(day), it, x.o)); if (tab === "map") renderMap(); toast("Swapped for everyone. Tap Undo on the card to go back.");
  }
  function pbInfo(id, i) {
    const it = getItems(D.days[dayIx]).find(x => x.id === id), L = pbFor(it), x = L[i]; if (!x) return;
    const o = x.o; infoId = id; infoOpt = null;
    const also = Object.keys(o.with || {}).map(k => { const c = o.with[k], s = getItems(D.days[dayIx]).find(y => y.id === k); return !s ? "" : c.title ? s.title + " jadi " + c.title : c.d ? s.title + " jadi " + dur(c.d) : ""; }).filter(Boolean);
    F("info").querySelector(".in").innerHTML = `<div class="gh"><span class="c pbl">${I("rain")}Plan B</span><button class="ix btn" aria-label="Close">${I("x")}</button></div>
      <h3>${esc(o.title)}</h3><p class="when"><b>${fmt(x.r.start)} to ${fmt(x.r.end)}</b> · ganti dari ${esc(it.title)}</p>
      <p>${esc(o.why)}</p>
      <h4>Hours</h4><p>${hrs(x)}${o.last ? ". " + esc(o.last) : ""}</p>
      ${o.price ? `<h4>Tickets</h4><p>${esc(o.price)}</p>` : ""}
      <h4>Drive</h4><p>${x.r.leg ? `${dur(x.r.leg.plan)}, ${km1(x.r.leg.km)} km${x.r.leg.est ? " (perkiraan)" : ""}` : "Di tempat yang sama."}</p>
      ${also.length ? `<h4>Also changes</h4><p>${also.map(esc).join("<br>")}</p>` : ""}
      ${o.chk ? `<p class="adv">${I("info")}${esc(o.chk)}</p>` : ""}
      ${wxAt && Object.keys(hourly).length ? `<p class="mnote">Ramalan per jam terakhir diambil ${new Date(wxAt).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}.</p>` : ""}
      <div class="acts2"><button class="btn add" data-pbswap="${i}" data-id="${esc(id)}"${x.ok ? "" : " disabled"}>Swap</button><a class="btn" href="${placeUrl(o.p)}" target="_blank" rel="noopener">${I("info")}Maps</a>${((D.social || {})[o.p] || []).slice(0, 1).map(s => `<a class="btn" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.platform)}</a>`).join("")}</div>`;
    F("info").hidden = false;
  }

  // the restaurant options, swiped sideways like the Plan B cards
  // Ko Tedy is not on the trip: a credit to him is a recommendation, not a request
  const byChip = (by, pre) => !by ? "" : /^\s*ko\s+tedy\s*$/i.test(by) ? `<span class="c by tedy">${I("star")}Recommended by Ko Tedy</span>` : `<span class="c by">${I("user")}${pre}${esc(by)}</span>`;
  const credit = o => byChip(o.by, "Request by ");
  const photoOf = o => o.p && D.gal && D.gal[o.p] && D.gal[o.p][0];
  const picImg = (g, alt) => g[3] ? `<img data-pic="${esc(g[0])}" alt="${esc(alt)}" hidden>` : `<img src="img/${esc(g[0])}.jpg" alt="${esc(alt)}" loading="lazy">`;
  const fillPics = box => box.querySelectorAll("img[data-pic]").forEach(im => window.TRIP && TRIP.pic(im.dataset.pic).then(u => { if (u) { im.src = u; im.hidden = false; } }));
  function optionCards(it, L) {
    const vs = voteStats(it.sug);
    return vs.rows.map((v, i) => { const o = v.x, g = photoOf(o), lead = vs.lead && vs.lead.id === v.id;
      return `<div class="opc${lead ? " lead" : ""}" data-opt="${esc(v.id)}"><div class="pbk">Pilihan ${i + 1} dari ${L.length}${lead ? `<span class="ptag">Unggul</span>` : ""}</div>
        ${g ? `<button type="button" class="opp" data-oph="${esc(o.p)}" aria-label="Foto ${esc(o.name)}">${picImg(g, o.name)}</button>` : ""}
        <b>${esc(o.name)}</b><span class="pbm">${esc([o.price, o.area].filter(Boolean).join(" · "))}</span>
        <span class="pbw1">${esc(o.why || "")}</span>${credit(o)}
        <div class="pba"><button type="button" class="vbtn${v.my ? " on" : ""}" data-vpick="${esc(v.id)}" data-id="${esc(it.id)}">${v.my ? "✓ Vote" : "+ Vote"} · <i>${v.n}</i></button><a href="${mapsAt(o.lat, o.lng)}" target="_blank" rel="noopener">Maps</a></div></div>`; }).join("");
  }

  function card(r, done, day) {
    const it = r.it, L = r.leg;
    let legHtml = r.wait >= 10 ? `<div class="leg">${I("clock")}<span>Free time ${dur(r.wait)}</span></div>` : "";
    if (L) {
      const lw = wxFor(L.to, dayIx);
      legHtml = `<div class="leg">${I(L.mode)}<span>${fmt(L.dep)} · ${dur(L.plan)} · ${km1(L.km)} km${L.est ? " · est." : ""}</span>${lw ? I(lw.i, "sm") : ""}<a href="${mapsUrl(L.from, L.to)}" target="_blank" rel="noopener">Maps</a></div>`;
    }
    const f = fare(L); if (f) legHtml = legHtml.replace(/<\/div>$/, "") + `<small>Grab 1 mobil, sekitar ${rpk(f)}</small></div>`;
    const rain = it.out ? rainOf(r) : null, dw = it.out ? wxFor(it.p, dayIx) : null, wx = dw && rain ? { i: rain.p >= 50 ? "rain" : dw.i === "rain" || dw.i === "storm" ? "cloud" : dw.i, p: rain.p } : dw;
    const L2 = pbFor(it), key = day.id + "." + it.id, out = L2.length && (pbOpen[key] || rain && rain.p >= RAIN && !over(r) && !done.has(it.id));
    const cat = it.snack ? "snack" : it.t, ok = done.has(it.id), opts = choices(it), side = out || opts;
    const place = it.p && D.places[it.p] ? D.places[it.p][0] : "";
    return `${legHtml}${side ? `<div class="pbw" data-pbw="${esc(it.id)}">` : ""}<div class="item ${it.t}${it.lock ? " locked" : ""}${r.late ? " late" : ""}${ok ? " done" : ""}${it.g ? " split" : ""}" data-id="${esc(it.id)}">
      <button class="dot" aria-label="${ok ? "Mark not done" : "Mark done"}" aria-pressed="${ok}">${I("check")}</button>
      <div class="tmc"><b>${fmt(r.start)}</b>${it.d ? `<span>${fmt(r.end)}</span>` : ""}</div>
      <div class="bd">
        <div class="tt"><b>${esc(it.title)}</b></div>
        ${place ? `<div class="sub">${esc(place)}</div>` : ""}
        <div class="ch"><span class="c k-${cat}">${I(cat === "snack" ? "snack" : it.t)}${LABEL[cat]}</span>${it.kid ? `<span class="c">${I("kids")}Kids friendly</span>` : ""}${wx && !(out && rain && rain.p >= RAIN) ? `<span class="c">${I(wx.i)}${wx.p}%</span>` : ""}${it.d ? `<span class="c">${I("clock")}${dur(it.d)}</span>` : ""}${it.sug ? (() => { const vs = voteStats(it.sug); return `<span class="c sg">${optsOf(it).length} picks${vs.totalVotes ? " · " + vs.totalVotes + " vote" : ""}</span>`; })() : ""}${hasFoodMenu(it) ? (() => { const os = orderStats(orderKey(day, it), it); return os.totalN ? `<span class="c sg">${os.totalN} ordered</span>` : ""; })() : ""}${byChip(it.by, "")}${L2.length && !out ? `<button class="c pbl" data-pb="${esc(it.id)}">${I("rain")}Plan B</button>` : ""}${it.pb ? `<span class="c pbl">Plan B</span><button class="c pbu" data-pbu="${esc(it.id)}">Undo</button>` : ""}</div>
        ${it.pb ? `<p class="nt">Ganti dari ${esc(it.pb.o.title)}</p>` : ""}
        ${out && rain && rain.p >= RAIN ? `<p class="nt rn">${I("rain")}Hujan ${rain.p}% sekitar jam ${fmt(rain.h * 60)}</p>` : ""}
        ${it.note ? `<p class="nt">${esc(it.note)}</p>` : ""}
        ${r.late ? `<p class="lt">${I("alert")}Late ${dur(r.late)} (planned ${esc(it.fix || it.due)})</p>` : ""}
      </div>
      ${it.img ? `<button class="thb" data-g="${esc(it.id)}" aria-label="Photos of ${esc(it.title)}"><img class="th" src="img/${esc(it.img)}.jpg" alt="" loading="lazy">${galCount(it) > 1 ? `<span class="gc">${galCount(it)}</span>` : ""}</button>` : ""}
      <div class="side"><button class="pen" aria-label="Edit ${esc(it.title)}">${I("pencil")}</button>${it.lock ? "" : `<button class="grip" aria-label="Drag ${esc(it.title)}">${I("grip")}</button><div class="mv"><button class="up" aria-label="Move up">▲</button><button class="dn2" aria-label="Move down">▼</button></div>`}</div>
    </div>${opts ? optionCards(it, opts) : ""}${out ? pbCards(it, L2, rain) : ""}${side ? "</div>" : ""}`;
  }


  // gallery: BALI.gal[place or imgKey] = [[file, caption, credit, private], ...]; private 1 = not in img/, asked from the backend
  // and BALI.social[place or imgKey] = [{url, platform, account, date, what}, ...]: posts that open at their source
  const galList = it => {
    const G = D.gal || {}, S = D.social || {}, L = (it.p && G[it.p]) || G[it.img] || (it.img ? [[it.img, "", ""]] : []);
    return L.concat(((it.p && S[it.p]) || S[it.img] || []).filter(x => /^https:\/\//.test(x.url)).map(x => ({ post: x })));
  };
  const galCount = it => galList(it).length;
  let gal = null;
  function openGallery(id) {
    const it = stopById(id); if (!it) return;
    showPhotos(it, galList(it));
  }
  function showPhotos(it, L) { gal = { it, L, k: 0 }; drawGallery(); F("gal").hidden = false; }
  function openDish(f) {
    for (const m of Object.values(D.menus || {})) {
      const d = [].concat(m.food || [], m.snack || [], m.drink || []).find(x => x.ph && x.ph.f === f);
      if (d) return showPhotos({ title: d.n }, [[f, "", d.ph.c || "", 1, d.ph.u]]);
    }
  }
  function closeGallery() { F("gal").hidden = true; gal = null; }
  function galStep(d) { if (!gal) return; gal.k = (gal.k + d + gal.L.length) % gal.L.length; drawGallery(); }
  function drawGallery() {
    const g = gal.L[gal.k], ex = D.galNote && D.galNote[gal.it.img];
    if (!g) { F("gal").querySelector(".in").innerHTML = `<div class="gh"><b>${esc(gal.it.title)}</b><button class="gx btn" aria-label="Close">${I("x")}</button></div><p class="gnote">Belum ada foto untuk tempat atau makanan ini.</p>`; return; }
    F("gal").querySelector(".in").innerHTML = `<div class="gh"><b>${esc(gal.it.title)}</b><button class="gx btn" aria-label="Close">${I("x")}</button></div>
      <div class="gi">${g.post ? `<a class="gpost" href="${esc(g.post.url)}" target="_blank" rel="noopener"><b>${esc(g.post.platform || "Post")}</b><span>${esc(g.post.what || gal.it.title)}</span><small>${esc([g.post.account, g.post.date].filter(Boolean).join(" · "))}</small><em>Open post</em></a>` : g[3] ? `<img data-pic="${esc(g[0])}" alt="${esc(g[1] || gal.it.title)}" hidden><span class="gwait">Loading photo…</span>` : `<img src="${/^data:/.test(g[0]) ? esc(g[0]) : "img/" + esc(g[0]) + ".jpg"}" alt="${esc(g[1] || gal.it.title)}">`}${gal.L.length > 1 ? `<button class="gp" aria-label="Previous">${I("left")}</button><button class="gn" aria-label="Next">${I("right")}</button>` : ""}</div>
      <p class="gcap">${g[1] ? esc(g[1]) : ""}${g[2] ? `<span>${esc(g[2])}</span>` : ""}${/^https:\/\//.test(g[4] || "") ? `<span><a href="${esc(g[4])}" target="_blank" rel="noopener">Sumber foto</a></span>` : ""}</p>
      ${gal.L.length > 1 ? `<div class="gd">${gal.L.map((_, i) => `<i class="${i === gal.k ? "on" : ""}"></i>`).join("")}</div>` : ""}
      ${ex ? `<p class="gnote">${esc(ex)}</p>` : ""}
      `;
    const im = F("gal").querySelector("[data-pic]");
    if (im && window.TRIP) TRIP.pic(im.dataset.pic).then(u => { const w = im.nextElementSibling; if (u) { im.src = u; im.hidden = false; w.remove(); } else w.textContent = "No signal. This photo is not on the phone yet."; });
    const nx = gal.L[(gal.k + 1) % gal.L.length]; if (nx && nx[3] && window.TRIP) TRIP.pic(nx[0]); // next one ready before the swipe
  }

  // detail sheet for a stop
  const rp = n => n == null ? "?" : n === 0 ? "Free" : "Rp" + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const srcs = L => (L || []).filter(x => x && x.url).map(x => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>${x.date ? ` <i>${esc(x.date)}</i>` : ""}${x.old ? ` <i class="old">old</i>` : ""}`).join("<br>");
  const mapsAt = (la, lo) => "https://www.google.com/maps/search/?api=1&query=" + la + "," + lo;
  const yr = x => { const m = x && String(x.date || "").match(/20\d\d/); return m ? m[0] : ""; };
  function detHtml(k) {
    const d = D.det && D.det.places[k]; if (!d) return "";
    const t = (d.ticket || []).filter(x => x && x.who), y = yr(d.priceSource);
    return `${t.length ? `<h4>Tickets${y ? ` <i class="yr">- ${y}</i>` : ""}</h4><div class="rows tk">${t.map(x => `<div><span>${esc(x.who)}${x.note ? `<small>${esc(x.note)}</small>` : ""}</span><b>${x.price_idr == null ? "-" : rp(x.price_idr)}</b></div>`).join("")}</div>` : ""}
      ${d.hours ? `<h4>Hours</h4><p>${esc(d.hours)}</p>` : ""}
      ${d.queue ? `<h4>Queue</h4><p>${esc(d.queue)}</p>` : ""}
      ${d.busy ? `<h4>Busy hours</h4><p>${esc(d.busy)}</p>` : ""}
      ${(d.tips || []).length ? `<h4>Tips</h4><ul>${d.tips.map(x => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}
      ${d.advice ? `<p class="adv">${I("info")}${esc(d.advice)}</p>` : ""}`;
  }
  function sugHtml(key) {
    const L = (D.sug || {})[key]; if (!L || !L.length) return "";
    return `<h4>Picks</h4>${L.map((x, i) => `<div class="pick"><div class="pk-h"><b>${i + 1}. ${esc(x.name)}</b><a href="${mapsAt(x.lat, x.lng)}" target="_blank" rel="noopener">Maps</a></div>
      <p>${esc(x.why || "")}</p>${credit(x)}<div class="pk-m">${x.area ? `<span>${esc(x.area)}</span>` : ""}${x.price ? `<span>${esc(x.price)}</span>` : ""}${x.hours ? `<span>${esc(x.hours)}</span>` : ""}</div></div>`).join("")}`;
  }
  function menuHtml(it) {
    const m = menuOf(it); if (!m) return "";
    const y = yr((m.sources || [])[0]);
    const sec = (n, L) => L && L.length ? `<details class="mn"${n === "Food" ? " open" : ""}><summary>${n} <i>${L.length}</i></summary>${L.map(x => { const ph = x.ph && x.ph.f; return `<div class="mi"${ph ? ` data-dph="${esc(x.ph.f)}" role="button" tabindex="0"` : ""}><span>${esc(x.n)}${ph ? " " + I("photo", "dph") : ""}</span><b>${x.p == null ? "-" : rp(x.p)}</b></div>`; }).join("")}</details>` : "";
    return `<h4>Menu${y ? ` <i class="yr">- ${y}</i>` : ""}</h4>
      ${m.found === false ? `<p>Menu with prices not found yet.</p>` : ""}
      ${sec("Food", m.food)}${sec("Snacks", m.snack)}${sec("Drinks", m.drink)}
      ${m.info ? `<p class="mnote">${esc(String(m.info).split(/(?<=\.)\s/)[0])}</p>` : ""}
      ${(m.picks || []).length || m.kidPick ? `<div class="rec"><b>My picks</b><ul>${(m.picks || []).map(x => `<li><b>${esc(x.n)}</b>: ${esc(x.why)}</li>`).join("")}${m.kidPick ? `<li><b>${I("kids")} ${esc(m.kidPick.n)}</b>: ${esc(m.kidPick.why)}</li>` : ""}</ul></div>` : ""}`;
  }
  function renderCredits() {
    const el = F("credits"); if (!el) return;
    const name = k => (D.places[k] ? D.places[k][0] : k);
    const li = (t, L) => (L || []).length ? `<li><b>${esc(t)}</b><br>${srcs(L)}</li>` : "";
    const det = Object.entries((D.det || {}).places || {}).map(([k, d]) => li(name(k), [d.priceSource].concat(d.sources || []).filter((x, i, a) => x && a.findIndex(y => y && y.url === x.url) === i))).join("");
    const men = Object.values(D.menus || {}).map(m => li(m.name, (m.sources || []).concat(m.photoLinks || []))).join("");
    const sug = Object.values(D.sug || {}).flat().map(x => li(x.name, x.sources)).join("");
    el.innerHTML = `<details><summary>Places and tickets</summary><ul class="cr">${det}</ul></details><details><summary>Menus</summary><ul class="cr">${men}</ul></details><details><summary>Picks</summary><ul class="cr">${sug}</ul></details>${Object.keys(PB.pool).length ? `<details><summary>Plan B</summary><ul class="cr">${Object.keys(PB.pool).map(k => li(name(k), PB.pool[k].src)).join("")}</ul></details>` : ""}${D.grab ? `<details><summary>Grab estimate</summary><p>${esc(D.grab.note)}</p><ul class="cr">${li("Rates", D.grab.src)}</ul></details>` : ""}`;
  }
  let infoId = null, infoOpt = null; // infoOpt: the sheet shows one option of that stop
  const reInfo = () => infoOpt == null ? openInfo(infoId) : openOpt(infoId, infoOpt);
  const pickBtn = (id, sub, n, opt) => `<button type="button" class="pfb" data-openpick="food" data-id="${esc(id)}"${opt == null ? "" : ` data-opt="${esc(opt)}"`}><span class="pfi">${I("food")}</span><span class="pft"><b>Pick your food</b><span>${esc(sub)}</span></span><span class="pfp">${n ? n + " item ›" : "Open ›"}</span></button>`;
  function openOpt(id, oid) {
    const T = target(id, oid); if (!T || !T.o) return closeInfo();
    const { o, raw, it, sk } = T, vs = voteStats(raw.sug), v = vs.rows.find(r => r.id === oid), g = photoOf(o), m = menuOf(it) || {};
    const os = hasFoodMenu(it) ? orderStats(sk, it) : null, src = srcs((o.sources || []).concat(m.sources || []));
    const maps = typeof o.lat === "number" ? mapsAt(o.lat, o.lng) : D.places[o.p] ? placeUrl(o.p) : "";
    infoId = id; infoOpt = oid;
    const box = F("info").querySelector(".in");
    box.innerHTML = `<div class="gh"><span class="c k-${raw.t}">${I(raw.t)}${LABEL[raw.t]} · Pilihan ${v.idx + 1} dari ${vs.rows.length}</span><button class="ix btn" aria-label="Close">${I("x")}</button></div>
      <h3>${esc(o.name)}</h3>
      <p class="when">${esc(raw.title)}</p>
      ${credit(o)}
      ${g ? `<button type="button" class="opp wide" data-oph="${esc(o.p)}" aria-label="Foto ${esc(o.name)}">${picImg(g, o.name)}</button>` : ""}
      ${o.why ? `<p>${esc(o.why)}</p>` : ""}
      ${os ? pickBtn(id, os.totalN ? `${os.foodN} makanan · ${os.drinkN} minuman dipilih` : "Pilih menu dulu dari HP sebelum sampai", os.totalN, oid) : ""}
      ${o.price ? `<h4>Price</h4><p>${esc(o.price)}</p>` : ""}
      ${o.area ? `<h4>Area</h4><p>${esc(o.area)}</p>` : ""}
      ${o.hours ? `<h4>Hours</h4><p>${esc(o.hours)}</p>` : ""}
      ${menuHtml(it)}
      ${src ? `<h4>Sources</h4><p>${src}</p>` : ""}
      <div class="acts2"><button type="button" class="vbtn${v.my ? " on" : ""}" data-vpick="${esc(oid)}" data-id="${esc(id)}">${v.my ? "✓ Vote" : "+ Vote"} · <i>${v.n}</i></button>${maps ? `<a class="btn" href="${maps}" target="_blank" rel="noopener">${I("info")}Maps</a>` : ""}</div>`;
    fillPics(box);
    F("info").hidden = false;
  }
  function openInfo(id) {
    const day = D.days[dayIx], c = calc(day), r = c.rows.find(x => x.it.id === id); if (!r) return;
    const it = r.it, cat = it.snack ? "snack" : it.t, Q = it.p && D.places[it.p];
    const hr = rainOf(r), w = it.p ? wxFor(it.p, dayIx) : null, tp = Q && D.temp && D.temp[Q[3]] && D.temp[Q[3]][dayIx];
    const dk = it.dk || it.p;
    infoId = id; infoOpt = null;
    const sk = orderKey(day, it);
    let topFoodBtns = "";
    if (hasRestoPicks(it)) {
      const vs = voteStats(it.sug);
      const sub = vs.lead ? `Unggul: ${vs.lead.x.name} (${vs.lead.n} vote)` : `${vs.rows.length} pilihan tempat — tap untuk vote`;
      topFoodBtns += `<button type="button" class="pfb" data-openpick="vote" data-id="${esc(it.id)}"><span class="pfi">${I("vote")}</span><span class="pft"><b>Vote restaurant</b><span>${esc(sub)}</span></span><span class="pfp">${vs.totalVotes ? vs.totalVotes + " vote ›" : "Vote ›"}</span></button>`;
    }
    if (hasFoodMenu(it)) {
      const os = orderStats(sk, it);
      const sub = choices(it) && !winner(it) ? "Vote restorannya dulu" : os.totalN ? `${os.foodN} makanan · ${os.drinkN} minuman dipilih` : "Pilih menu dulu dari HP sebelum sampai";
      topFoodBtns += pickBtn(it.id, sub, os.totalN);
    }
    F("info").querySelector(".in").innerHTML = `<div class="gh"><span class="c k-${cat}">${I(cat === "snack" ? "snack" : it.t)}${LABEL[cat]}</span><button class="ix btn" aria-label="Close">${I("x")}</button></div>
      <h3>${esc(it.title)}</h3>
      <p class="when"><b>${fmt(r.start)}${it.d ? " to " + fmt(r.end) : ""}</b>${Q ? ` · ${esc(Q[0])}` : ""}</p>
      ${topFoodBtns}
      ${w || tp ? `<div class="wx">${w ? `${I(w.i)}<span>${hr ? hr.p : w.p}% rain</span>` : ""}${tp ? `<span>${Math.round(tp[1])} to ${Math.round(tp[0])}°C</span>` : ""}</div>` : ""}
      ${it.note ? `<p>${esc(it.note)}</p>` : ""}
      ${detHtml(dk)}${Q && Q[3] === "k" ? detHtml(D.regionDet && D.regionDet.k) : ""}
      ${sugHtml(it.sug)}
      ${menuHtml(it)}
      <div class="acts2">${Q ? `<a class="btn" href="${placeUrl(it.p)}" target="_blank" rel="noopener">${I("info")}Maps</a>` : ""}${galCount(it) ? `<button class="btn" data-g="${esc(it.id)}">${I("images")}Photos</button>` : ""}${pbFor(it).length ? `<button class="btn" data-pb="${esc(it.id)}">${I("rain")}Plan B</button>` : ""}<button class="btn" data-share="${esc(it.id)}">${I("share")}Share</button><button class="btn" data-edit="${esc(it.id)}">${I("pencil")}Edit</button></div>`;
    F("info").hidden = false;
  }
  function closeInfo() { F("info").hidden = true; F("info").classList.remove("over"); infoId = infoOpt = null; }

  let pickState = null; // { id, mode: "food" | "vote", oid, di }: oid and di as for target()
  let cleared = null; // { sk, order }: what Clear list took away, until the sheet closes or the order changes
  function openPick(id, mode, oid) {
    const T = target(id, oid); if (!T) return;
    if (oid == null && choices(T.it) && !winner(T.it)) mode = "vote"; // no restaurant yet, so no menu to pick from
    cleared = null;
    pickState = { id, mode, oid, di: dayIx, who: authInfo().me, show: "all" };
    if (F("info").classList.contains("over")) closeInfo(); // it sits above the sheet that is about to show
    drawPick();
    F("pick").hidden = false;
  }
  function closePick() { F("pick").hidden = true; pickState = null; cleared = null; }

  const pickWho = () => pickState && pickState.who != null ? pickState.who : authInfo().me; // whose portions the buttons change
  function drawDishRow(m, os) {
    const me = pickWho(), myQty = Math.max(0, parseInt((os.perAcc[me] || {})[m.id], 10) || 0);
    const tags = ORD.map(i => {
      const q = Math.max(0, parseInt((os.perAcc[i] || {})[m.id], 10) || 0);
      return q > 0 ? `<span class="vtag${i === me ? " me" : ""}">${esc(os.A.nm(i))} ${q}</span>` : "";
    }).filter(Boolean).join(" ");
    const ph = m.ph && m.ph.f;
    return `<div class="prow"><div style="min-width:0;flex:1"${ph ? ` data-dph="${esc(ph)}" role="button" tabindex="0"` : ""}><div style="font-size:13.5px;font-weight:600;color:var(--ink)">${esc(m.n)}${ph ? " " + I("photo", "dph") : ""}${m.tag ? `<span class="ptag">${esc(m.tag)}</span>` : ""}</div><div class="pmeta"><span>${m.p == null ? "Custom" : rp(m.p)}</span>${tags ? `<span>·</span>${tags}` : ""}</div></div><div class="qbox${myQty > 0 ? " on" : ""}"><button type="button" class="qbtn" data-q="${esc(m.id)}" data-alt="${esc(m.alt)}" data-d="-1"${myQty === 0 ? " disabled" : ""} aria-label="Kurangi">−</button><span class="qnum">${myQty}</span><button type="button" class="qbtn pl" data-q="${esc(m.id)}" data-alt="${esc(m.alt)}" data-d="1" aria-label="Tambah">+</button></div></div>`;
  }

  function drawPick() {
    if (!pickState) return;
    const T = target(pickState.id, pickState.oid, pickState.di); if (!T) return closePick();
    const { it } = T;
    const { sk } = T, Q = it.p && D.places[it.p];
    if (pickState.mode === "vote" && hasRestoPicks(it)) {
      const vs = voteStats(it.sug);
      F("pick").querySelector(".in").innerHTML = `<div class="gh"><span class="c k-food">${I("vote")}Vote · ${esc(vs.A.nm(vs.A.me))}</span><button type="button" class="px btn" aria-label="Close">${I("x")}</button></div>
        <h3>Vote restaurant</h3>
        <p class="when">${esc(it.title)} · pilih dari HP masing-masing</p>
        <div>${vs.rows.map(r => {
          const isLead = vs.maxN > 0 && r.n === vs.maxN;
          const names = r.voters.map(i => `<span class="vtag${i === vs.A.me ? " me" : ""}">${esc(vs.A.nm(i))}</span>`).join(" ");
          return `<div class="vcrd${isLead ? " lead" : ""}" data-opt="${esc(r.id)}"><div class="pk-h" style="align-items:flex-start"><div style="min-width:0;flex:1"><b>${r.idx + 1}. ${esc(r.x.name)}</b>${isLead ? `<span class="ptag" style="background:var(--hl);color:var(--acc2)">Unggul</span>` : ""}<p style="margin:3px 0;font-size:12.5px;color:var(--mute)">${esc(r.x.why || "")}</p>${credit(r.x)}<div class="pk-m">${r.x.area ? `<span>${esc(r.x.area)}</span>` : ""}${r.x.price ? `<span>${esc(r.x.price)}</span>` : ""}<a href="${mapsAt(r.x.lat, r.x.lng)}" target="_blank" rel="noopener">Maps</a></div></div><button type="button" class="vbtn${r.my ? " on" : ""}" data-vpick="${esc(r.id)}">${r.my ? "✓ Vote" : "+ Vote"} · <i>${r.n}</i></button></div>${names ? `<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:7px">${names}</div>` : ""}</div>`;
        }).join("")}</div>${winner(it) ? `<button type="button" class="btn big" data-openpick="food" data-id="${esc(it.id)}" style="margin-top:12px">Buka menu ${esc(winner(it).name)}</button>` : ""}`;
      return;
    }

    const os = orderStats(sk, it), who = pickWho(), me = os.A.me, cat = pickState.show || "all";
    const recapBtn = !os.totalN
      ? `<button type="button" class="ordb" data-openrecap="1"><div class="ordh"><b>Rekap Pesanan Meja</b><em style="color:var(--mute);font-weight:500">Kosong</em></div><div class="ords"><span style="color:var(--mute)">Tekan + pada makanan atau minuman di bawah.</span></div></button>`
      : `<button type="button" class="ordb" data-openrecap="1"><div class="ordh"><b>Rekap Pesanan Meja</b><em>Lihat daftar besar ›</em></div><div class="ords"><span>${os.foodN} Makanan · ${os.drinkN} Minuman</span><i>${os.totalRp ? "Est. " + rp(os.totalRp) : ""}</i></div></button>`;

    F("pick").querySelector(".in").innerHTML = `<div class="gh"><span class="c k-food">${I("food")}${esc(os.A.nm(who))}</span><button type="button" class="px btn" aria-label="Close">${I("x")}</button></div>
      <h3>Pick your food</h3>
      <p class="when">${esc(it.rest || (Q ? Q[0] : it.title))} · pesan dulu dari HP</p>
      <button type="button" class="msp" data-share="${esc(it.id)}">${I("share")}Share</button>
      ${choices(it) ? `<button type="button" class="msp" data-openpick="vote" data-id="${esc(it.id)}">Ganti vote</button>` : ""}
      <div class="msfor"><span>Pilih untuk</span>${[me, ...ORD.filter(i => i !== me)].map(i => `<button type="button" class="msp${i === who ? " on" : ""}" data-who="${i}" aria-pressed="${i === who}">${esc(os.A.nm(i))}</button>`).join("")}</div>
      ${recapBtn}
      ${Object.keys(os.perAcc[who]).length ? `<button type="button" class="msp" data-clear>Kosongkan ${who === me ? "pilihanku" : "pilihan " + esc(os.A.nm(who))}</button>` : cleared && cleared.sk === sk && cleared.who === who ? `<p class="mnote">${who === me ? "Pilihanmu" : "Pilihan " + esc(os.A.nm(who))} dikosongkan. <button type="button" class="msp" data-unclear>Urungkan</button></p>` : ""}
      <div class="pflt" role="group" aria-label="Kategori">${[["all", "Semua"], ["food", "Makanan"], ["drink", "Minuman"]].map(([k, t]) => `<button type="button" class="msp${k === cat ? " on" : ""}" data-pf="${k}" aria-pressed="${k === cat}">${t}</button>`).join("")}</div>
      ${cat === "drink" ? "" : `<div class="psec"><div class="psech"><b style="color:var(--food)">Makanan</b><span>Porsi ${esc(os.A.nm(who))}</span></div>${os.cat.foods.length ? os.cat.foods.map(m => drawDishRow(m, os)).join("") : `<p class="mnote" style="margin:4px 0">Belum ada daftar makanan. Tambahkan di kolom bawah.</p>`}</div>`}
      ${cat === "food" ? "" : `<div class="psec"><div class="psech"><b style="color:var(--spot)">Minuman</b><span>Porsi ${esc(os.A.nm(who))}</span></div>${os.cat.drinks.length ? os.cat.drinks.map(m => drawDishRow(m, os)).join("") : `<p class="mnote" style="margin:4px 0">Belum ada daftar minuman. Tambahkan di kolom bawah.</p>`}</div>`}
      <form class="pcust" id="f-pcust"><input name="n" type="text" maxlength="70" placeholder="Tulis menu tambahan…" aria-label="Nama menu tambahan" required>${(cat === "drink" ? ["drink", "food"] : ["food", "drink"]).map(k => `<button type="submit" class="msp on" name="k" value="${k}">+ ${k === "food" ? "Makanan" : "Minuman"}</button>`).join("")}</form>`;
  }

  function openRecap() {
    if (!pickState) return;
    drawRecap();
    F("recap").hidden = false;
  }
  function closeRecap() { F("recap").hidden = true; if (F("pick").hidden) pickState = null; } // opened from the report
  function drawRecap() {
    if (!pickState) return;
    const T = target(pickState.id, pickState.oid, pickState.di); if (!T) return closeRecap();
    const { it } = T;
    const os = orderStats(T.sk, it), Q = it.p && D.places[it.p];
    const grp = (title, col, L, cnt) => `<div class="rcgrp"><div class="psech" style="margin-bottom:6px"><b style="font-size:14px;color:${col}">${title}</b><span>${cnt ? "Total " + cnt + " porsi" : "Belum ada"}</span></div>${L.map(e => `<div class="rcline"><div style="min-width:0;flex:1"><div style="font-size:15px;font-weight:600;line-height:1.3">${esc(e.item.n)}</div><div style="font-size:12px;color:var(--mute);margin-top:2px">${esc(e.who)}${typeof e.item.p === "number" ? " · @" + rp(e.item.p) : ""}</div></div><span class="rcqty">${e.sum}×</span></div>`).join("")}</div>`;
    F("recap").querySelector(".in").innerHTML = `<div class="gh"><span class="c k-food">${I("food")}Tunjukkan ke Pelayan</span><button type="button" class="rx btn" aria-label="Close">${I("x")}</button></div>
      <h3>Rekap Pesanan Meja</h3>
      <p class="when">${esc(it.rest || (Q ? Q[0] : it.title))} · Semua akun</p>
      ${grp("Makanan", "var(--food)", os.foods, os.foodN)}
      ${grp("Minuman", "var(--spot)", os.drinks, os.drinkN)}
      ${os.totalRp ? `<div style="display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;padding-top:10px;border-top:1.5px dashed var(--line)"><span style="font-size:13px;color:var(--mute)">Estimasi total (belum tax/service)</span><b style="font-size:17px;font-weight:700">${rp(os.totalRp)}</b></div>` : ""}
      <div style="margin-top:14px"><button type="button" class="btn big rx" style="margin:0">${F("pick").hidden ? "Tutup" : "Kembali ke Menu"}</button></div>`;
  }

  function currentOrder() { return [...document.querySelectorAll("#list .item")].map(e => e.dataset.id); }
  function saveOrder(ids) {
    const day = D.days[dayIx], items = getItems(day), slots = [];
    items.forEach((it, k) => { if (ids.includes(it.id)) slots.push(k); });
    const byId = {}; items.forEach(it => byId[it.id] = it);
    const out = items.slice(); ids.forEach((id, n) => { out[slots[n]] = byId[id]; });
    saveItems(day, out);
  }

  // edit sheet + Google Maps place search / link paste
  let editId = null, delArmed = false, mpHits = [], mpTimer = null, mpSeq = 0;
  const F = id => document.getElementById(id);
  function fillPlaces() {
    syncCustomPlaces();
    const opts = Object.keys(D.places).filter(k => !k.startsWith("o_")).map(k => [k, D.places[k][0]]).sort((a, b) => a[1].localeCompare(b[1]));
    F("f-place").innerHTML = `<option value="">No place (no travel time)</option>` + opts.map(o => `<option value="${o[0]}">${esc(o[1])}</option>`).join("");
  }
  function prevStopPlace() {
    const day = D.days[dayIx], items = viewItems(day);
    if (editId) {
      const idx = items.findIndex(x => x.id === editId);
      for (let i = idx - 1; i >= 0; i--) if (items[i].p && D.places[items[i].p]) return items[i].p;
      return day.from;
    }
    const endIdx = items.length && items[items.length - 1].lock ? items.length - 2 : items.length - 1;
    for (let i = endIdx; i >= 0; i--) if (items[i].p && D.places[items[i].p]) return items[i].p;
    return day.from;
  }
  function showPlaceLeg(pKey) {
    const el = F("f-mleg"); if (!el) return;
    if (!pKey || !D.places[pKey]) { el.hidden = true; el.innerHTML = ""; return; }
    const day = D.days[dayIx], prev = prevStopPlace(), L = prev ? leg(prev, pKey, day.car) : null;
    if (!L) { el.hidden = false; el.innerHTML = `${I("info")}<span>Lokasi tersimpan di peta (${D.places[pKey][1].toFixed(4)}, ${D.places[pKey][2].toFixed(4)})</span>`; return; }
    const fr = fare(L);
    el.hidden = false;
    el.innerHTML = `${I(L.mode)}<span>~${dur(L.plan)} (${km1(L.km)} km) dari ${esc(D.places[prev][0])}${fr ? " · Grab " + rpk(fr) : ""}</span>`;
  }
  function resetMapsBox() {
    mpHits = []; clearTimeout(mpTimer); mpSeq++;
    if (F("f-mq")) F("f-mq").value = "";
    if (F("mp-st")) F("mp-st").textContent = "";
    if (F("f-mres")) { F("f-mres").hidden = true; F("f-mres").innerHTML = ""; }
    if (F("f-mleg")) { F("f-mleg").hidden = true; F("f-mleg").innerHTML = ""; }
  }
  async function searchMaps(now) {
    const q = (F("f-mq") && F("f-mq").value || "").trim();
    const st = F("mp-st"), box = F("f-mres"); if (!box) return;
    const seq = ++mpSeq; // also drops an older answer when the box is cleared
    if (!q || q.length < 2) { box.hidden = true; box.innerHTML = ""; if (st) st.textContent = ""; return; }
    const isUrl = /^https?:\/\//i.test(q) || /^(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps)\//i.test(q);
    if (st) st.textContent = isUrl ? "Membaca link Maps…" : "Mencari…";
    const out = [];
    // 1. Match existing Bali Trip places locally first (instant & offline-ready)
    if (!isUrl) {
      const ql = q.toLowerCase();
      Object.keys(D.places).forEach(k => {
        const P0 = D.places[k];
        if (P0 && !k.startsWith("o_") && String(P0[0]).toLowerCase().includes(ql)) out.push({ key: k, name: P0[0], area: "Sudah ada di daftar tempat", lat: P0[1], lng: P0[2], cat: D.menus && D.menus[k] ? "food" : "spot" });
      });
    }
    // 2. Query backend findPlace (handles Google Maps shortlinks + Bali OSM/Photon search)
    let remoteDone = false;
    if (window.TRIP && TRIP.api) {
      const r = await TRIP.api({ api: "findPlace", q });
      if (seq !== mpSeq) return;
      if (r && r.ok && r.result && Array.isArray(r.result.places)) {
        remoteDone = true;
        r.result.places.forEach(p => {
          if (!out.some(e => e.name.toLowerCase() === String(p.name).toLowerCase() && Math.hypot(e.lat - p.lat, e.lng - p.lng) < 0.003)) out.push(p);
        });
      } else if (isUrl && r && !r.ok) {
        if (st) st.textContent = r.error || "Link tidak terbaca.";
      }
    }
    // 3. Direct Photon fallback for text queries if offline from backend or dev mode
    if (!remoteDone && !isUrl) {
      try {
        const pr = await fetch("https://photon.komoot.io/api/?q=" + encodeURIComponent(q) + "&lat=-8.58&lon=115.22&bbox=114.4,-8.92,115.75,-8.05&limit=6");
        if (seq !== mpSeq) return;
        if (pr.ok) {
          const pj = await pr.json();
          (pj.features || []).forEach(f => {
            const p = f.properties || {}, g = (f.geometry || {}).coordinates || [], la = +g[1], lo = +g[0];
            if (!p.name || isNaN(la) || isNaN(lo) || la < -9 || la > -8 || lo < 114.3 || lo > 115.8) return;
            const t = (p.osm_key + " " + p.osm_value + " " + p.name).toLowerCase();
            const cat = /cafe|coffee|bakery|gelato|ice_cream|dessert|kopi/.test(t) ? "snack" : /restaurant|fast_food|bar|warung|resto|seafood/.test(t) ? "food" : /hotel|resort|villa|hostel/.test(t) ? "stay" : /park|zoo|spa|massage|surf|atv/.test(t) ? "act" : "spot";
            const area = [p.street, p.district || p.city, p.county].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "Bali";
            if (!out.some(e => e.name.toLowerCase() === p.name.toLowerCase() && Math.hypot(e.lat - la, e.lng - lo) < 0.003)) out.push({ name: p.name, area, lat: +la.toFixed(6), lng: +lo.toFixed(6), cat });
          });
        }
      } catch (e) {}
    }
    if (seq !== mpSeq) return;
    mpHits = out.slice(0, 6);
    if (!mpHits.length) {
      if (st && !isUrl) st.textContent = "Tidak ketemu — coba kata lain / paste link Maps";
      else if (st && st.textContent === "Membaca link Maps…") st.textContent = "Link belum terbaca. Cek sinyal, lalu coba lagi.";
      box.hidden = true; box.innerHTML = ""; return;
    }
    if (st) st.textContent = mpHits.length + " hasil";
    box.hidden = false;
    box.innerHTML = mpHits.map((p, i) => `<button type="button" class="mpit" data-mpix="${i}"><div style="min-width:0;flex:1"><b>${esc(p.name)} <span class="c k-${esc(p.cat || "spot")}" style="padding:1px 7px;font-size:10.5px;margin-left:3px">${esc(LABEL[p.cat] || "Spot")}</span></b><small>${esc(p.area || "Bali")}</small></div><span style="font-size:12px;font-weight:700;color:var(--acc);flex:none">Pilih</span></button>`).join("");
    if (isUrl && mpHits.length === 1 && now) pickMapsHit(0);
  }
  function pickMapsHit(idx) {
    const p = mpHits[idx]; if (!p) return;
    let key = p.key;
    if (!key) {
      // Reuse existing place if coordinates & name match closely, otherwise register shared custom place
      key = Object.keys(D.places).find(k => !k.startsWith("o_") && D.places[k][0].toLowerCase() === p.name.toLowerCase() && Math.hypot(D.places[k][1] - p.lat, D.places[k][2] - p.lng) < 0.003);
      if (!key) {
        key = "m_" + Math.abs(Math.round(p.lat * 1e4)) + "_" + Math.abs(Math.round(p.lng * 1e4));
        const reg = nearestReg(p.lat, p.lng);
        const all = Object.assign({}, store.get(mine("items.places")) || {});
        all[key] = [p.name.slice(0, 70), +p.lat.toFixed(6), +p.lng.toFixed(6), reg];
        store.set(mine("items.places"), all);
        fillPlaces();
      }
    }
    // Auto-fill fields, while keeping every single field (Name, Category, Duration, etc.) 100% editable by user!
    F("f-title").value = p.name;
    if (p.cat && LABEL[p.cat]) F("f-cat").value = p.cat;
    if (!editId) F("f-dur").value = p.cat === "food" ? 90 : p.cat === "snack" ? 45 : p.cat === "act" ? 120 : 60;
    F("f-place").value = key;
    document.querySelectorAll("#f-mres .mpit").forEach((b, i) => b.classList.toggle("on", i === idx));
    showPlaceLeg(key);
  }

  function openEdit(id) {
    fillPlaces();
    resetMapsBox();
    const day = D.days[dayIx], items = getItems(day), it = items.find(x => x.id === id) || { t: "food", title: "", p: "", d: 60 };
    editId = id; delArmed = false;
    F("e-title").textContent = id ? "Edit stop" : "Add stop";
    F("f-title").value = it.title || ""; F("f-cat").value = it.snack ? "snack" : it.t; F("f-place").value = it.p || "";
    F("f-day").innerHTML = D.days.map((d, i) => { const q = dparts(d); return `<option value="${i}">${q.w} ${q.n} ${q.m}</option>`; }).join("");
    F("f-day").value = dayIx; F("f-day").disabled = !!it.lock;
    F("f-dur").value = it.d == null ? 60 : it.d; F("f-fix").value = it.fix || ""; F("f-by").value = it.by || "";
    F("f-note").value = it.note || ""; F("f-kid").checked = !!it.kid; F("f-out").checked = !!it.out;
    F("f-del").hidden = !id || !!it.lock; F("f-del").textContent = "Delete";
    if (it.p) showPlaceLeg(it.p);
    F("edit").hidden = false;
    if (!id && F("f-mq")) F("f-mq").focus(); else F("f-title").focus();
  }
  function closeEdit() { F("edit").hidden = true; editId = null; }
  function saveEdit(e) {
    e.preventDefault();
    const day = D.days[dayIx], items = getItems(day);
    let it = editId ? items.find(x => x.id === editId) : null;
    if (!it) { it = { id: "u" + Date.now() }; const gg = grpOf(day); if (gg) it.g = gg; const lastLocked = items.length && items[items.length - 1].lock; items.splice(lastLocked ? items.length - 1 : items.length, 0, it); }
    const cat = F("f-cat").value;
    it.title = F("f-title").value.trim() || "New stop";
    it.t = cat === "snack" ? "food" : cat; if (cat === "snack") it.snack = 1; else delete it.snack;
    it.p = F("f-place").value || undefined; if (!it.p) delete it.p;
    it.d = Math.max(0, Math.min(720, parseInt(F("f-dur").value, 10) || 0));
    const fx = F("f-fix").value; if (fx) it.fix = fx.slice(0, 5); else delete it.fix;
    const by = F("f-by").value.trim(); if (by) it.by = by; else delete it.by;
    const nt = F("f-note").value.trim(); if (nt) it.note = nt; else delete it.note;
    if (F("f-kid").checked) it.kid = 1; else delete it.kid;
    if (F("f-out").checked) it.out = 1; else delete it.out;
    const to = D.days[+F("f-day").value], moved = to && to !== day && !it.lock;
    closeEdit();
    if (moved) moveStop(day, to, items, it); else saveItems(day, items);
  }
  function moveStop(day, to, items, it) {
    putOnDay(day, to, it); saveItems(day, items.filter(x => x !== it));
    const q = dparts(to); toast(`Moved to ${q.w} ${q.n} ${q.m}`); if (tab === "map") renderMap();
  }
  function putOnDay(from, to, it) { // before the last fixed stops of that day, for both groups
    const L = getItems(to), x = clone(it), key = stopKey(from, it); delete x.g;
    if (L.some(y => y.id === x.id)) x.id = "u" + Date.now();
    if (key === to.id + "." + x.id) delete x.sk; else x.sk = key;
    let at = L.length; while (at && L[at - 1].lock) at--;
    L.splice(at, 0, x); saveItems(to, L);
  }
  function delEdit() {
    if (!delArmed) { delArmed = true; F("f-del").textContent = "Tap again to delete"; return; }
    const day = D.days[dayIx]; saveItems(day, getItems(day).filter(x => x.id !== editId)); closeEdit();
  }

  // ----- while a stop is dragged: push it all the way to the left or right edge to move it to the day before or after -----
  let edge = null, downX = 0;
  const xOf = e => e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
  ["touchstart", "pointerdown"].forEach(n => document.addEventListener(n, e => { downX = xOf(e); }, { capture: true, passive: true }));
  function edgeMove(e) {
    if (!edge) return; const x = xOf(e); if (typeof x !== "number" || e.type === "dragover" && !x && !e.clientY) return;
    const W = document.documentElement.clientWidth, stay = edge.to ? 16 : 0, // a finger rarely gets closer than 30px to the edge; once lit, a small slip keeps it lit
      d = x <= 60 + stay && downX - x >= 20 ? -1 : x >= W - 46 - stay && x - downX >= 14 - stay / 2 ? 1 : 0, to = D.days[dayIx + d] ? d : 0;
    if (to === edge.to) return;
    edge.to = to; if (to) buzz();
    F("edge").querySelectorAll("span").forEach(s => s.classList.toggle("on", +s.dataset.d === to));
  }
  const EDGE_EV = ["touchmove", "pointermove", "dragover"];
  function edgeStart() {
    edge = { to: 0 };
    F("edge").innerHTML = [-1, 1].map(d => { const t = D.days[dayIx + d], q = t && dparts(t); return t ? `<span data-d="${d}">${d < 0 ? "‹" : "›"}<b>${q.w.slice(0, 3)}</b>${q.n}</span>` : ""; }).join("");
    F("edge").hidden = false; EDGE_EV.forEach(n => document.addEventListener(n, edgeMove, { capture: true, passive: true }));
  }
  function edgeEnd(e) {
    setTimeout(() => document.body.click()); // Sortable swallows the first click after a drag, which on a phone would be the tap on Undo
    const to = edge ? edge.to : 0; edge = null; F("edge").hidden = true; EDGE_EV.forEach(n => document.removeEventListener(n, edgeMove, { capture: true }));
    const day = D.days[dayIx], items = getItems(day), it = to && items.find(x => x.id === (e.item.matches(".item") ? e.item : e.item.querySelector(".item")).dataset.id);
    if (it && !it.lock) moveStop(day, D.days[dayIx + to], items, it); else saveOrder(currentOrder());
  }

  function initSort() {
    document.body.classList.toggle("nosort", !window.Sortable);
    if (sortable) { sortable.destroy(); sortable = null; }
    if (!window.Sortable) return;
    sortable = window.Sortable.create($("#list"), {
      handle: ".grip", draggable: ">:not(.leg)", filter: ".locked", preventOnFilter: false, animation: 160, // preventOnFilter would eat taps and scrolls on locked cards
      delay: 200, delayOnTouchOnly: true, touchStartThreshold: 5, // a swipe that starts on the grip scrolls the page; press and hold drags
      onMove: e => !e.related.classList.contains("locked"),
      onStart: edgeStart, onEnd: edgeEnd
    });
  }

  let zoom = "day";
  function renderMap() {
    const day = D.days[dayIx], c = calc(day);
    const stops = [], byP = {}, seq = [], nomap = [];
    let n = 0, last = null;
    const legs = [], order = [];
    const add = (p, L, title) => { n++; if (!byP[p]) { byP[p] = { p, nums: [] }; stops.push(byP[p]); } byP[p].nums.push(n); seq.push(p); if (n > 1) legs.push(L); order.push({ n, p, title }); last = p; };
    add(day.from, null, "Start");
    c.rows.forEach(r => { if (!r.it.p || !D.places[r.it.p]) { nomap.push(r.it.title); return; } if (r.it.p !== last) add(r.it.p, r.leg, r.it.title); });
    const legTxt = L => L ? `${km1(L.km)} km · ${dur(L.plan)}${L.est ? " est." : ""}` : "";
    const cx = Math.cos(8.45 * Math.PI / 180), W = 340;
    let lo0, lo1, la0, la1, H;
    if (zoom === "all") { lo0 = 114.40; lo1 = 115.74; la0 = -8.87; la1 = -8.04; H = Math.round(W * (la1 - la0) / ((lo1 - lo0) * cx)); }
    else {
      const los = seq.map(p => D.places[p][2]), las = seq.map(p => D.places[p][1]);
      lo0 = Math.min(...los); lo1 = Math.max(...los); la0 = Math.min(...las); la1 = Math.max(...las);
      const ml = Math.max(lo1 - lo0, 0.06), mb = Math.max(la1 - la0, 0.05), clo = (lo0 + lo1) / 2, cla = (la0 + la1) / 2;
      lo0 = clo - ml * 0.64; lo1 = clo + ml * 0.64; la0 = cla - mb * 0.66; la1 = cla + mb * 0.66; H = 270;
    }
    const s = Math.min(W / ((lo1 - lo0) * cx), H / (la1 - la0)), clo = (lo0 + lo1) / 2, cla = (la0 + la1) / 2;
    const X = lo => W / 2 + (lo - clo) * cx * s, Y = la => H / 2 - (la - cla) * s, f = v => v.toFixed(1);
    const coast = D.coast.map(poly => poly.map((q, i) => (i ? "L" : "M") + f(X(q[0])) + "," + f(Y(q[1]))).join("") + "Z").join("");
    const areas = [["Kuta", -8.715, 115.18], ["Seminyak", -8.682, 115.168], ["Canggu", -8.638, 115.14], ["Sanur", -8.69, 115.25], ["Ubud", -8.505, 115.262], ["Bedugul", -8.30, 115.16], ["Kintamani", -8.24, 115.33], ["Uluwatu", -8.80, 115.10], ["Gianyar", -8.54, 115.33], ["Tanah Lot", -8.60, 115.10], ["Denpasar", -8.655, 115.215], ["Nusa Penida", -8.73, 115.545], ["Singaraja", -8.13, 115.09], ["Jimbaran", -8.775, 115.175]];
    // pins: start at the true spot, then push apart so numbers stay readable
    const pins = stops.map(st => { const x = X(D.places[st.p][2]), y = Y(D.places[st.p][1]), t = st.nums.join(","); return { st, ax: x, ay: y, x, y, t, w: Math.max(26, t.length * 8 + 14) }; });
    for (let k = 0; k < 60; k++) for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) {
      const A = pins[i], B = pins[j]; let dx = B.x - A.x, dy = B.y - A.y; const need = (A.w + B.w) / 2 + 4, needY = 30;
      if (Math.abs(dx) < need && Math.abs(dy) < needY) {
        if (!dx && !dy) { dx = j - i; dy = 1; }
        const d = Math.hypot(dx, dy) || 1, push = 1.6;
        A.x -= dx / d * push; A.y -= dy / d * push; B.x += dx / d * push; B.y += dy / d * push;
      }
    }
    pins.forEach(q => { q.x = Math.max(q.w / 2 + 2, Math.min(W - q.w / 2 - 2, q.x)); q.y = Math.max(15, Math.min(H - 15, q.y)); });
    // area names: skip any that would sit on a pin or another name
    const boxes = pins.map(q => [q.x - q.w / 2 - 2, q.y - 15, q.x + q.w / 2 + 2, q.y + 15]).concat(pins.map(q => [q.ax - 4, q.ay - 4, q.ax + 4, q.ay + 4]));
    const big = { Singaraja: 1, Kintamani: 1, Bedugul: 1, Ubud: 1, "Tanah Lot": 1, Denpasar: 1, Uluwatu: 1, "Nusa Penida": 1 };
    const labels = [];
    areas.filter(a => (zoom !== "all" || big[a[0]]) && a[2] > lo0 && a[2] < lo1 && a[1] > la0 && a[1] < la1).forEach(a => {
      const x = X(a[2]), y = Y(a[1]), w = a[0].length * 6.2, bx = [x - w / 2, y - 10, x + w / 2, y + 3];
      if (bx[0] < 0 || bx[2] > W || boxes.some(o => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1])) return;
      boxes.push(bx); labels.push({ x, y, t: a[0] });
    });
    const legLabels = [];
    if (zoom !== "all") legs.forEach((L, i) => {
      if (!L) return;
      const a = D.places[seq[i]], b = D.places[seq[i + 1]], x = (X(a[2]) + X(b[2])) / 2, y = (Y(a[1]) + Y(b[1])) / 2, t = legTxt(L), w = t.length * 5.4;
      const bx = [x - w / 2, y - 8, x + w / 2, y + 4];
      if (Math.hypot(X(a[2]) - X(b[2]), Y(a[1]) - Y(b[1])) < 50 || bx[0] < 0 || bx[2] > W || boxes.some(o => bx[0] < o[2] && bx[2] > o[0] && bx[1] < o[3] && bx[3] > o[1])) return;
      boxes.push(bx); legLabels.push({ x, y, t });
    });
    const line = seq.map(p => f(X(D.places[p][2])) + "," + f(Y(D.places[p][1]))).join(" ");
    $("#mapbox").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of Bali with today's stops">
      <defs><clipPath id="lc"><path d="${coast}"/></clipPath></defs>
      <rect width="${W}" height="${H}" class="sea"/><path d="${coast}" class="land"/>
      <g clip-path="url(#lc)">${(D.terrain || []).filter(t => zoom !== "all" || t.all).map(t => `<image href="img/${t.f}.jpg" x="${f(X(t.lo0))}" y="${f(Y(t.top))}" width="${f(X(t.lo1) - X(t.lo0))}" height="${f(Y(t.bot) - Y(t.top))}" preserveAspectRatio="none"/>`).join("")}</g>
      <path d="${coast}" class="coastl"/>
      ${labels.map(a => `<text x="${f(a.x)}" y="${f(a.y)}" class="al">${a.t}</text>`).join("")}
      <polyline points="${line}" class="rt"/>
      ${legLabels.map(a => `<text x="${f(a.x)}" y="${f(a.y)}" class="lg">${a.t}</text>`).join("")}
      ${pins.map(q => Math.hypot(q.x - q.ax, q.y - q.ay) > 3 ? `<line x1="${f(q.ax)}" y1="${f(q.ay)}" x2="${f(q.x)}" y2="${f(q.y)}" class="ld"/><circle cx="${f(q.ax)}" cy="${f(q.ay)}" r="3" class="an"/>` : "").join("")}
      ${pins.map(q => `<g class="pin" data-p="${q.st.p}" tabindex="0" role="button" aria-label="${esc(D.places[q.st.p][0])}"><rect x="${f(q.x - q.w / 2)}" y="${f(q.y - 13)}" width="${q.w}" height="26" rx="13" class="pn"/><text x="${f(q.x)}" y="${f(q.y + 4.5)}" class="pt">${q.t}</text></g>`).join("")}
    </svg>`;
    $("#maplist").innerHTML = order.map((o, i) => (i && legs[i - 1] ? `<li class="hop">${I(legs[i - 1].mode)}<span>${o.n - 1} to ${o.n}: ${legTxt(legs[i - 1])}</span></li>` : "") + `<li data-p="${o.p}"><span class="n">${o.n}</span><span class="pl">${esc(D.places[o.p][0])}</span><a href="${placeUrl(o.p)}" target="_blank" rel="noopener">Maps</a></li>`).join("")
      + nomap.map(t => `<li class="off"><span class="n">?</span><span class="pl">${esc(t)}<small>No place set, so it's not on the map</small></span></li>`).join("");
    document.querySelectorAll("#zoom button").forEach(b => b.setAttribute("aria-pressed", b.dataset.z === zoom));
    const dp = dparts(day);
    $("#mapday").textContent = dp.w + " " + dp.n + " " + dp.m;
    const q = p => D.places[p][1] + "," + D.places[p][2];
    const mid = seq.slice(1, -1).slice(0, 9);
    $("#route").href = "https://www.google.com/maps/dir/?api=1&origin=" + q(seq[0]) + "&destination=" + q(seq[seq.length - 1]) + (mid.length ? "&waypoints=" + mid.map(q).join("%7C") : "") + "&travelmode=driving";
  }
  function flashPlace(p) {
    const li = document.querySelector(`#maplist li[data-p="${p}"]`); if (!li) return;
    document.querySelectorAll("#maplist li.on").forEach(x => x.classList.remove("on"));
    li.classList.add("on"); if (li.scrollIntoView) li.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }

  function show(t) {
    tab = t; store.set("tab", t);
    document.querySelectorAll(".panel").forEach(p => p.hidden = p.id !== "p-" + t);
    document.querySelectorAll("#nav [data-t]").forEach(b => b.setAttribute("aria-current", b.dataset.t === t ? "page" : "false"));
    moveInd();
    $("#dates").parentElement.hidden = !(t === "itin" || t === "map");
    $("#trip").hidden = t !== "itin";
    $(".top .kick").hidden = t !== "itin";
    if (t === "map") renderMap();
    if (t === "exp") { renderOrders(); if (window.MS) MS.render(); }
    window.scrollTo(0, 0);
  }

  document.addEventListener("click", e => {
    const d = e.target.closest(".dt");
    if (d) { dayIx = +d.dataset.i; store.set("day", dayIx); renderDates(); renderDay(); if (tab === "map") renderMap(); return; }
    const z = e.target.closest("#zoom button");
    if (z) { zoom = z.dataset.z; renderMap(); return; }
    const pin = e.target.closest(".pin");
    if (pin) { flashPlace(pin.dataset.p); return; }
    const n = e.target.closest("#nav [data-t]");
    if (n) { buzz(); if (tab !== n.dataset.t) show(n.dataset.t); return; }
    if (e.target.closest("#scan")) { buzz(); if (window.MS) MS.openScan(); else $("#sheet").hidden = false; return; }
    if (e.target.closest("#close")) { $("#sheet").hidden = true; return; }
    if (e.target.closest("[data-undo]")) { buzz(); undo(); return; }
    if (e.target.id === "reset") { track(); const id = D.days[dayIx].id; store.del("order." + id); store.del("items." + id); renderDay(); return; }
    if (e.target.closest("#add")) { openEdit(null); return; }
    if (e.target.id === "f-cancel") { closeEdit(); return; }
    if (e.target.id === "f-del") { delEdit(); return; }
    if (e.target.id === "edit") { closeEdit(); return; }
    const pb = e.target.closest("[data-pb],[data-pbu],[data-pbx],[data-pbswap],[data-pbinfo],.pbt");
    if (pb) {
      const w = pb.closest(".pbw"), id = pb.dataset.pb || pb.dataset.pbu || pb.dataset.id || (w && w.dataset.pbw), v = pb.dataset;
      if (v.pb) { closeInfo(); openPb(id); } else if (v.pbu) { const day = D.days[dayIx]; saveItems(day, pbBack(getItems(day), id)); if (tab === "map") renderMap(); }
      else if (v.pbswap) doSwap(id, +v.pbswap); else if (v.pbinfo) pbInfo(id, +v.pbinfo); else if ("pbx" in v) closePb(id);
      else pbGo(w, +pb.closest(".pbc").dataset.pbo);
      return;
    }
    const dot = e.target.closest("#list .dot");
    if (dot) {
      const day = D.days[dayIx], s = doneSet(day), id = dot.closest(".item").dataset.id;
      if (s.has(id)) s.delete(id); else s.add(id);
      if (s.size) store.set("done." + day.id, [...s]); else store.del("done." + day.id);
      renderDay(); return;
    }
    const mv = e.target.closest(".up,.dn2");
    if (mv) {
      const ids = currentOrder(), id = mv.closest(".item").dataset.id, i = ids.indexOf(id), j = i + (mv.classList.contains("up") ? -1 : 1);
      const items = getItems(D.days[dayIx]), lockAt = k => { const it = items.find(x => x.id === ids[k]); return !it || it.lock; };
      if (j > 0 && j < ids.length - 1 && !lockAt(j)) { ids.splice(i, 1); ids.splice(j, 0, id); saveOrder(ids); }
      return;
    }
    const pen = e.target.closest("#list .pen");
    if (pen) { openEdit(pen.closest(".item").dataset.id); return; }
    const sh = e.target.closest("[data-share]");
    if (sh) { share(sh.dataset.share); return; }
    const op = e.target.closest("[data-openpick]");
    if (op) { openPick(op.dataset.id, op.dataset.openpick, op.dataset.opt); return; }
    if (e.target.closest("#pick .px") || e.target.id === "pick") { closePick(); return; }
    if (e.target.closest("[data-openrecap]")) { openRecap(); return; }
    const od = e.target.closest("[data-order]");
    if (od) { openOrder(+od.dataset.order); return; }
    if (e.target.closest("#recap .rx") || e.target.id === "recap") { closeRecap(); return; }
    const qb = e.target.closest("[data-q]");
    if (qb && pickState) {
      const T = target(pickState.id, pickState.oid, pickState.di);
      if (T) { cleared = null; setDishQty(pickWho(), T.sk, qb.dataset.q, +qb.dataset.d, qb.dataset.alt); buzz(); drawPick(); if (!F("recap").hidden) drawRecap(); if (infoId === T.raw.id) reInfo(); renderDay(); }
      return;
    }
    const cl = e.target.closest("[data-clear],[data-unclear]");
    if (cl && pickState) {
      const T = target(pickState.id, pickState.oid, pickState.di); if (!T) return;
      const { sk } = T;
      const who = pickWho();
      if ("clear" in cl.dataset) { cleared = { who, sk, order: orderOf(who, sk) }; writeOrder(who, sk, null); }
      else if (cleared && cleared.sk === sk && cleared.who === who) { writeOrder(who, sk, cleared.order); cleared = null; }
      buzz(); drawPick(); if (infoId === T.raw.id) reInfo(); renderDay(); return;
    }
    const pf = e.target.closest("[data-pf]");
    if (pf && pickState) { pickState.show = pf.dataset.pf; buzz(); drawPick(); return; }
    const wb = e.target.closest("[data-who]");
    if (wb && pickState) { pickState.who = +wb.dataset.who; buzz(); drawPick(); return; }
    const dp = e.target.closest("[data-dph]");
    if (dp) { openDish(dp.dataset.dph); return; }
    const vb = e.target.closest("[data-vpick]");
    if (vb) {
      const it = stopById(vb.dataset.id || (pickState && pickState.id)); if (!it || !it.sug) return;
      const before = winner(it);
      togglePickVote(it.sug, vb.dataset.vpick); buzz(); renderDay();
      if (pickState) drawPick();
      if (infoId === it.id) reInfo();
      const now = winner(stopById(it.id));
      if (now && (!before || optId(before) !== optId(now)) && (infoOpt == null || optId(now) === infoOpt)) openPick(it.id, "food"); // a restaurant has just been chosen: its menu opens
      return;
    }
    const oc = e.target.closest(".opc,.vcrd");
    if (oc && !e.target.closest("button,a")) {
      const w = oc.closest(".pbw"); openOpt(w ? w.dataset.pbw : pickState.id, oc.dataset.opt);
      F("info").classList.toggle("over", !w); F("info").querySelector(".in").scrollTop = 0; return;
    }
    const oph = e.target.closest("[data-oph]");
    if (oph) { const p = oph.dataset.oph; showPhotos({ title: D.places[p] ? D.places[p][0] : "", p }, D.gal[p]); return; }
    if (e.target.id === "f-mgo") { searchMaps(true); return; }
    const mp = e.target.closest("[data-mpix]");
    if (mp) { pickMapsHit(+mp.dataset.mpix); return; }
    const ed = e.target.closest("[data-edit]");
    if (ed) { closeInfo(); openEdit(ed.dataset.edit); return; }
    if (e.target.closest("#info .ix") || e.target.id === "info") { closeInfo(); return; }
    const gb = e.target.closest("[data-grp]");
    if (gb) { setGrp(gb.dataset.grp); return; }
    const g = e.target.closest("[data-g]");
    if (g) { openGallery(g.dataset.g); return; }
    if (e.target.closest("#gal .gx") || e.target.id === "gal") { closeGallery(); return; }
    if (e.target.closest("#gal .gp")) { galStep(-1); return; }
    if (e.target.closest("#gal .gn")) { galStep(1); return; }
    const cardEl = e.target.closest("#list .item");
    if (cardEl && !e.target.closest("button,a,.pbs,.opc")) { openInfo(cardEl.dataset.id); return; }
  });
  document.addEventListener("keydown", e => { const pk = e.target.closest && e.target.closest(".pin"); if (pk && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); flashPlace(pk.dataset.p); return; } if (e.key === "Escape") { $("#sheet").hidden = true; closeEdit(); if (gal) closeGallery(); else if (!F("recap").hidden) closeRecap(); else if (F("info").classList.contains("over")) closeInfo(); else if (!F("pick").hidden) closePick(); else if (infoId) closeInfo(); } if (e.key === "Enter" && e.target.dataset && e.target.dataset.order) openOrder(+e.target.dataset.order); if (e.key === "Enter" && e.target.dataset && e.target.dataset.dph) openDish(e.target.dataset.dph); if (gal && e.key === "ArrowLeft") galStep(-1); if (gal && e.key === "ArrowRight") galStep(1); });
  F("form").addEventListener("submit", saveEdit);
  document.addEventListener("submit", e => {
    if (e.target && e.target.id === "f-pcust" && pickState) {
      e.preventDefault();
      const T = target(pickState.id, pickState.oid, pickState.di);
      if (T) { cleared = null; const kind = (e.submitter && e.submitter.value) || "food"; if (pickState.show && pickState.show !== "all") pickState.show = kind; addCustomMenuItem(pickWho(), T.sk, kind, e.target.n.value); drawPick(); if (infoId === T.raw.id) reInfo(); renderDay(); }
    }
  });
  if (F("f-mq")) {
    F("f-mq").addEventListener("input", () => { clearTimeout(mpTimer); mpTimer = setTimeout(() => searchMaps(false), 320); });
    F("f-mq").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); clearTimeout(mpTimer); searchMaps(true); } });
    F("f-mq").addEventListener("paste", () => { clearTimeout(mpTimer); mpTimer = setTimeout(() => searchMaps(true), 60); });
  }
  if (F("f-place")) F("f-place").addEventListener("change", () => showPlaceLeg(F("f-place").value));
  // haptic: Android vibrates; on iPhone the tap on a label tied to a switch checkbox gives a light tick (iOS 18+), nothing else works there
  const hapL = (() => { const l = document.createElement("label"), c = document.createElement("input"); c.type = "checkbox"; c.setAttribute("switch", ""); l.appendChild(c); l.setAttribute("aria-hidden", "true"); l.className = "hap"; document.body.appendChild(l); return l; })();
  function buzz() { try { if (navigator.vibrate) navigator.vibrate(8); else hapL.click(); } catch (e) { } }
  function moveInd() {
    const ind = $("#nav .ind"), b = $(`#nav [data-t="${tab}"]`); if (!ind || !b) return;
    const w = Math.max(0, Math.min(b.offsetWidth - 8, 88)); ind.style.width = w + "px"; ind.style.transform = "translateX(" + (b.offsetLeft + (b.offsetWidth - w) / 2) + "px)";
  }
  window.addEventListener("resize", moveInd);
  function setGrp(id) {
    const day = D.days[dayIx]; if (!day.groups || grpOf(day) === id) return;
    const dir = day.groups.findIndex(x => x.id === id) > day.groups.findIndex(x => x.id === grpOf(day)) ? 1 : -1;
    store.set("grp." + day.id, id); renderDay(); if (tab === "map") renderMap();
    const L = $("#list"); L.classList.remove("in-l", "in-r"); void L.offsetWidth; L.classList.add(dir > 0 ? "in-r" : "in-l");
  }
  $("#list").addEventListener("scroll", e => { const w = e.target; if (w.dataset && w.dataset.pbw) { const k = D.days[dayIx].id + "." + w.dataset.pbw; if (w.scrollLeft > 10) pbAt[k] = w.scrollLeft; else delete pbAt[k]; } }, true);
  let gx = null, gy = 0; // swipe sideways through the photos
  F("gal").addEventListener("touchstart", e => { gx = e.touches.length === 1 && e.target.closest(".gi") ? e.touches[0].clientX : null; gy = e.touches[0].clientY; }, { passive: true });
  F("gal").addEventListener("touchend", e => { if (gx == null) return; const dx = e.changedTouches[0].clientX - gx, dy = e.changedTouches[0].clientY - gy; gx = null; if (gal && gal.L.length > 1 && Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); galStep(dx < 0 ? 1 : -1); } });
  fillPlaces();

  useWx(store.get("wx"));
  renderTrip(); renderDates(); renderDay(); renderCredits(); renderContacts(); renderLaundry(); show(tab);
  // ----- share a stop: the link names only the day and the stop; items.ask also takes the other phones there -----
  const foodMode = raw => { const it = chosen(raw); return hasFoodMenu(it) && !(choices(it) && !winner(it)) ? "food" : "info"; };
  const findStop = (d, id) => { const di = D.days.findIndex(x => x.id === d), it = di < 0 ? null : getItems(D.days[di]).find(x => x.id === id); return it ? { di, it } : null; };
  function share(id) {
    const day = D.days[pickState ? pickState.di : dayIx], f = findStop(day.id, id); if (!f) return;
    const it = chosen(f.it), m = foodMode(f.it), name = it.rest || (D.places[it.p] || [])[0] || it.title;
    const url = location.origin + location.pathname + "#a=" + day.id + "." + id;
    const text = (m === "food" ? "Yuk pilih menu di " + name : "Cek " + it.title + " ya") + ". Buka app Bali Trip dari home screen, nanti langsung ke sini.";
    store.set("items.ask", { d: day.id, id, m, by: authInfo().me, at: Date.now() });
    if (navigator.share) navigator.share({ text, url }).catch(() => { });
    else Promise.resolve().then(() => navigator.clipboard.writeText(text + " " + url)).then(() => toast("Link disalin"), () => toast("Tidak bisa menyalin link"));
  }
  function openStop(f, m) {
    const day = D.days[f.di], id = f.it.id;
    closeInfo(); closePick();
    if (f.it.g && grpOf(day) !== f.it.g) store.set("grp." + day.id, f.it.g);
    dayIx = f.di; store.set("day", dayIx); show("itin"); renderDates(); renderDay();
    if (m === "food") openPick(id, "food"); else openInfo(id);
  }
  function fromLink() {
    const h = /^#a=([\w-]+)\.([\w-]+)$/.exec(location.hash), f = h && findStop(h[1], h[2]); if (!f) return; // not there yet: tried again after the next update
    history.replaceState(null, "", location.pathname + location.search);
    const a = store.get("items.ask"); if (a && a.d === h[1] && a.id === h[2]) store.set("askSeen", a.at);
    openStop(f, foodMode(f.it));
  }
  const BUSY = ["sheet", "info", "gal", "edit", "pick", "recap", "msb", "msf", "mscat", "msask"].map(x => "#" + x + ":not([hidden])").concat(".ctadd[open]").join();
  function checkAsk() {
    const a = store.get("items.ask");
    if (document.hidden || !a || a.by === authInfo().me || !(Date.now() - a.at < 108e5) || store.get("askSeen") === a.at) return;
    const f = findStop(a.d, a.id); if (!f) return;
    store.set("askSeen", a.at);
    const el = document.activeElement;
    if (!(el && el.matches("input,textarea,select")) && !document.querySelector(BUSY)) return openStop(f, a.m);
    let bar = F("askbar"); if (!bar) { bar = document.createElement("button"); bar.id = "askbar"; bar.type = "button"; document.body.append(bar); }
    bar.textContent = authInfo().nm(a.by) + " ajak lihat " + f.it.title + " · Buka";
    bar.onclick = () => { bar.hidden = true; const now = findStop(a.d, a.id); if (now) openStop(now, a.m); };
    bar.hidden = false; clearTimeout(checkAsk.t); checkAsk.t = setTimeout(() => bar.hidden = true, 15000);
  }
  const arrive = () => { fromLink(); checkAsk(); };
  addEventListener("hashchange", fromLink); document.addEventListener("visibilitychange", checkAsk);

  window.APP = { suggest: suggestFor, orders, showBillPhotos, billShown, refresh() { fillPlaces(); renderDates(); renderDay(); if (tab === "map") renderMap(); if (!$("#x-contacts .ctadd[open]")) renderContacts(); if (infoId && !F("info").hidden) reInfo(); if (pickState && !F("pick").hidden && !(document.activeElement && document.activeElement.closest("#f-pcust"))) drawPick(); if (pickState && !F("recap").hidden) drawRecap(); arrive(); } };
  freshWx(); setInterval(freshWx, 6e5); document.addEventListener("visibilitychange", freshWx); addEventListener("online", freshWx);
  window.addEventListener("load", initSort);
  setTimeout(arrive);
}
}
