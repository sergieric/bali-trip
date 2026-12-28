// Bali Trip online: sign in, load the private trip data, keep it on the phone,
// and share itinerary edits (items.* and order.*) with the other phones.
// The backend address comes from config.js (not in the repo); see config.example.js.
(function () {
  const URL_ = (window.BALI_BACKEND_URL || "").trim();
  const K = { trip: "bali.trip", auth: "bali.ms.auth", queue: "bali.trip.queue" };
  const SHARED = /^bali\.((items|order)\.[a-z0-9_-]{1,24})$/i;
  const raw = { set: Storage.prototype.setItem, del: Storage.prototype.removeItem };
  const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
  const put = (k, v) => { try { raw.set.call(localStorage, k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const $ = id => document.getElementById(id);
  let trip = get(K.trip), auth = get(K.auth), queue = get(K.queue) || {}, applying = false, started = false, pushing = false;

  async function api(body, ms = 30000) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(auth && auth.token && body.api !== "login" ? { ...body, token: auth.token } : body), signal: ctl.signal });
      return await r.json();
    } catch (e) { return { ok: false, net: true, error: "No connection." }; } finally { clearTimeout(t); }
  }
  function signOut() { try { ["bali.trip", "bali.ms.auth", "bali.ms.list", "bali.trip.queue"].forEach(k => raw.del.call(localStorage, k)); indexedDB.deleteDatabase("bali-pics"); } catch (e) {} location.reload(); }
  function toast(t) { const e = $("mstoast"); if (!e) return; e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 4000); }

  // ----- trip page text that lives with the data -----
  function fillText(h) {
    if (!h) return;
    if (h.load) { const s = document.querySelectorAll("#load .ld-t span"); s[0] && (s[0].textContent = h.load[0]); s[1] && (s[1].textContent = h.load[1] || ""); }
    if (h.title) $("t-title").textContent = h.title;
    if (h.dates) $("t-dates").textContent = h.dates;
  }
  fillText(trip && trip.html);

  // ----- private photos: served by the backend after sign-in, then kept on the phone -----
  let pdb = null; const live = {}; // name -> data address, for this visit
  const pics = () => pdb = pdb || new Promise((res, rej) => { const r = indexedDB.open("bali-pics", 1); r.onupgradeneeded = () => r.result.createObjectStore("p"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const pstore = async (mode, f) => { try { const d = await pics(); return await new Promise((res, rej) => { const q = f(d.transaction("p", mode).objectStore("p")); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } catch (e) { return null; } };
  function pic(name) {
    return live[name] = live[name] || (async () => {
      let d = await pstore("readonly", s => s.get(name));
      if (!d) { const j = await api({ api: "pic", name }); d = j.ok && j.result.data; if (d) pstore("readwrite", s => s.put(d, name)); }
      if (!d) { delete live[name]; return null; }
      return "data:image/jpeg;base64," + d;
    })();
  }

  // ----- shared edits -----
  function applyEdits(edits) {
    let n = 0; applying = true;
    for (const key in edits) {
      if (queue[key]) continue; // a local change still waits to be sent
      const e = edits[key]; trip.edits[key] = e;
      try { if (e.value == null) raw.del.call(localStorage, "bali." + key); else raw.set.call(localStorage, "bali." + key, JSON.stringify(e.value)); n++; } catch (x) {}
    }
    applying = false; return n;
  }
  function watch() {
    Storage.prototype.setItem = function (k, v) { raw.set.call(this, k, v); const m = this === localStorage && !applying && SHARED.exec(k); if (m) mark(m[1], JSON.parse(v)); };
    Storage.prototype.removeItem = function (k) { raw.del.call(this, k); const m = this === localStorage && !applying && SHARED.exec(k); if (m) mark(m[1], null); };
  }
  // "from" is what the phone had before its first unsent change, to know which dishes it changed
  function mark(key, value) { const e = trip.edits[key] || {}; queue[key] = { value, base: e.v || 0, from: queue[key] ? queue[key].from : e.value }; put(K.queue, queue); clearTimeout(mark.t); mark.t = setTimeout(push, 800); }
  // two phones changed one person's order: keep theirs, then put this phone's changed dishes on top
  function mergeOrders(from, mine, theirs) {
    from = from || {}; mine = mine || {}; const out = JSON.parse(JSON.stringify(theirs || {}));
    for (const sk of new Set([...Object.keys(from), ...Object.keys(mine)])) {
      const a = from[sk] || {}, b = mine[sk] || {};
      for (const d of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (a[d] === b[d]) continue;
        out[sk] = out[sk] || {}; if (b[d]) out[sk][d] = b[d]; else delete out[sk][d];
      }
      if (out[sk] && !Object.keys(out[sk]).length) delete out[sk];
    }
    return Object.keys(out).length ? out : null;
  }
  async function push() {
    if (pushing) return; pushing = true;
    try {
      for (const key of Object.keys(queue)) {
        const q = queue[key];
        const j = await api({ api: "saveEdit", key, value: q.value, base: q.base });
        if (j.net) break;
        if (j.auth) return signOut();
        const newer = queue[key] !== q; // changed again while this was on its way
        if (!newer) { delete queue[key]; put(K.queue, queue); }
        const cur = j.ok && j.result.conflict ? j.result.current : null;
        if (cur && /^items\.ord_[0-3]$/.test(key)) {
          const merged = mergeOrders(q.from, (newer ? queue[key] : q).value, cur.value);
          delete queue[key]; applyEdits({ [key]: cur });
          if (JSON.stringify(merged) !== JSON.stringify(cur.value)) {
            queue[key] = { value: merged, base: cur.v, from: cur.value };
            try { if (merged) raw.set.call(localStorage, "bali." + key, JSON.stringify(merged)); else raw.del.call(localStorage, "bali." + key); } catch (e) {}
            clearTimeout(mark.t); mark.t = setTimeout(push, 800);
          }
          put(K.queue, queue); window.APP && APP.refresh(); continue;
        }
        // "look at this" from a share: the newest one wins, so send it again on top of the other
        if (cur && key === "items.ask") { queue[key] = { value: newer ? queue[key].value : q.value, base: cur.v }; put(K.queue, queue); clearTimeout(mark.t); mark.t = setTimeout(push, 800); continue; }
        // a conflict holding what we sent means an earlier try was saved and only the answer got lost
        if (cur && JSON.stringify(cur.value) !== JSON.stringify(q.value)) { delete queue[key]; put(K.queue, queue); applyEdits({ [key]: cur }); window.APP && APP.refresh(); toast("Someone else changed this day first. Showing their version."); }
        else if (j.ok) {
          const v = cur ? cur.v : j.result.v; trip.edits[key] = { value: q.value, v };
          if (!cur) trip.rev = Math.max(trip.rev || 0, j.result.rev || 0);
          if (newer) { queue[key].base = v; queue[key].from = q.value; put(K.queue, queue); clearTimeout(mark.t); mark.t = setTimeout(push, 800); }
        }
        else toast(j.error || "Could not save the change.");
      }
      put(K.trip, trip);
    } finally { pushing = false; }
  }
  async function pull() {
    if (!auth || document.hidden) return;
    await push();
    const j = await api({ api: "edits", since: trip.rev || 0 });
    if (j.auth) return signOut();
    if (!j.ok) return;
    const n = applyEdits(j.result.edits || {}); trip.rev = j.result.rev; put(K.trip, trip);
    if (n && window.APP) APP.refresh();
  }

  // ----- start the app once the data is here -----
  function load(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.body.append(s); }); }
  async function start() {
    if (started) return; started = true;
    shown = JSON.stringify([trip.data, trip.html]);
    window.BALI = JSON.parse(shown)[0]; fillText(trip.html); // the app gets its own copy: what it adds is never saved as trip data
    $("x-info").innerHTML = trip.html.info || ""; // trusted: comes from the owner's own backend
    applyEdits(trip.edits || {}); watch();
    $("signin").hidden = true; document.body.classList.remove("locked");
    await load("app.js"); await load("mrsplit.js");
    setInterval(pull, 20000);
    document.addEventListener("visibilitychange", pull); addEventListener("online", pull);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) freshen(); }); // an app left in the background is resumed, not started
    pull(); if (fresh) checked = Date.now(); else freshen();
  }
  let fresh = false, shown = "", checked = 0, due = false; // fresh: the trip text came from the server in this visit
  async function freshen() { // newer trip text is saved, then the page reloads once to show it
    if (Date.now() - checked < 60000) return; checked = Date.now(); // not on every quick app switch
    const j = await api({ api: "trip" }, 45000); if (!j.ok) { checked = 0; return; } // failed: try at the next open
    const changed = JSON.stringify([j.result.data, j.result.html]) !== shown;
    trip.data = j.result.data; trip.html = j.result.html;
    if (put(K.trip, trip) && changed && !due) { due = true; reloadWhenFree(); }
  }
  // never under somebody's hands: not while a window is open, a field is in use, a receipt is being sent or an edit is unsent
  const OPEN = ["sheet", "info", "gal", "edit", "pick", "recap", "msb", "msf", "mscat", "msask"].map(id => "#" + id + ":not([hidden])").concat(".ctadd[open]").join();
  function reloadWhenFree() {
    const a = document.activeElement;
    if (Object.keys(queue).length || pushing || (window.MS && MS.busy()) || (a && a.matches("input,textarea,select")) || document.querySelector(OPEN)) return setTimeout(reloadWhenFree, 1000);
    try { sessionStorage.setItem("bali.fresh", "1"); } catch (e) { return; } // without this mark a reload could repeat, so wait for the next open
    location.reload();
  }
  try { fresh = !!sessionStorage.getItem("bali.fresh"); sessionStorage.removeItem("bali.fresh"); } catch (e) {}
  async function fetchTrip() {
    const j = await api({ api: "trip" }, 45000);
    if (j.auth) { signOut(); return false; }
    if (!j.ok) return false;
    fresh = true; trip = { data: j.result.data, html: j.result.html, edits: j.result.edits || {}, rev: j.result.rev || 0 };
    if (!put(K.trip, trip)) toast("Phone storage is full. The trip will need signal next time.");
    return true;
  }

  // ----- sign-in screen -----
  function showSignin(msg) {
    document.body.classList.add("locked"); $("signin").hidden = false;
    const err = $("si-err"); err.textContent = msg || ""; err.hidden = !msg;
    // an iPhone opens shared links in Safari, which does not share the home screen app's sign-in
    if (/^#a=/.test(location.hash) && /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone && !$("si-link")) {
      const p = document.createElement("p"); p.id = "si-link"; p.className = "msnote"; p.textContent = "Sudah ada Bali Trip di home screen? Buka dari sana, nanti langsung ke sini. Kalau belum, masuk di bawah.";
      $("si-form").before(p);
    }
  }
  // right after the code: where should people pay you? Skipped when this person already saved an account.
  async function askBank() {
    const j = await api({ api: "list" }); if (!j.ok || j.result.account !== null) return;
    put("bali.ms.asked", 1);
    $("si-form").hidden = $("si-note").hidden = true; $("si-bank").hidden = false; $("sb-bank").focus();
    await new Promise(done => {
      const err = t => { $("sb-err").textContent = t; $("sb-err").hidden = !t; };
      $("sb-skip").onclick = done;
      $("si-bank").onsubmit = async e => {
        e.preventDefault(); const go = $("sb-go"), bank = $("sb-bank").value.trim(), number = $("sb-no").value.trim(), holder = $("sb-who").value.trim(); if (go.disabled) return;
        if (!bank || !number || !holder) return err("Isi bank, nomor, dan nama dulu.");
        if (!/^[\d\s-]+$/.test(number)) return err("Nomor rekening hanya boleh angka.");
        go.disabled = true; err(""); const r = await api({ api: "saveAccount", bank, number, holder }); go.disabled = false;
        if (r.ok) done(); else err(r.net ? "Tidak ada sinyal. Belum tersimpan, coba lagi." : r.error);
      };
    });
    $("si-bank").reset(); $("si-bank").hidden = true; $("si-form").hidden = $("si-note").hidden = false;
  }
  $("si-form").addEventListener("submit", async e => {
    e.preventDefault(); const inp = $("si-code"), btn = $("si-go"); if (!inp.value.trim()) return;
    btn.disabled = true; $("si-err").hidden = true;
    const j = await api({ api: "login", code: inp.value }); // never retried automatically
    if (!j.ok) { btn.disabled = false; return showSignin(j.net ? "No connection. Try again when there is signal." : j.error); }
    auth = j.result; put(K.auth, auth); inp.value = "";
    if (await fetchTrip()) { await askBank(); start(); } else { btn.disabled = false; showSignin("Signed in, but the trip could not load. Try again."); }
  });

  if ("serviceWorker" in navigator && location.protocol === "https:" || location.hostname === "127.0.0.1") navigator.serviceWorker && navigator.serviceWorker.register("sw.js").catch(() => {});
  window.TRIP = { pull, push, signOut, pic, api };
  if (!URL_) { showSignin("This copy is not set up yet."); $("si-go").disabled = true; return; }
  if (trip && trip.data && auth) { start(); }
  else if (auth) { fetchTrip().then(ok => ok ? start() : showSignin("Could not load the trip. Check the signal and try again.")); }
  else showSignin();
})();
