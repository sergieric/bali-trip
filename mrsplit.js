// Mr. Split in the Bali Trip app: Scan, bills, ticks, Add expenses.
// The backend address is supplied by the owner at build time as window.BALI_BACKEND_URL.
// Without it the app shows made-up sample bills (BALI.msDemo) through MSMock.
(function () {
  const URL_ = (window.BALI_BACKEND_URL || "").trim();
  const LIVE = !!URL_;
  const mock = !LIVE && window.MSMock && window.BALI && BALI.msDemo ? MSMock(BALI.msDemo) : null;
  const K = { auth: "bali.ms.auth", list: "bali.ms.list", pend: "bali.ms.pending" };
  const ls = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }, del(k) { try { localStorage.removeItem(k); } catch (e) {} } };
  const rp = n => "Rp" + Math.round(n || 0).toLocaleString("id-ID");
  const num = v => +String(v).replace(/[^\d-]/g, "") || 0;
  function money(el, neg) { // thousand separators while typing; the server gets plain numbers via num()
    const f = () => { const v = el.value, m = neg && v.trim().startsWith("-"), d = v.replace(/\D/g, "").replace(/^0+(?=\d)/, ""); el.value = (m ? "-" : "") + (d ? (+d).toLocaleString("id-ID") : ""); };
    el.addEventListener("input", f); f(); return el;
  }
  const jobId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
  function h(tag, a, ...kids) {
    const e = document.createElement(tag);
    for (const k in a || {}) { const v = a[k]; if (v == null || v === false) continue; if (k === "text") e.textContent = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "html") e.innerHTML = v; else e.setAttribute(k, v === true ? "" : v); }
    kids.flat().forEach(c => c != null && e.append(c.nodeType ? c : String(c)));
    return e;
  }
  const face = () => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("class", "rf"); s.setAttribute("aria-hidden", "true"); const u = document.createElementNS("http://www.w3.org/2000/svg", "use"); u.setAttribute("href", "#mrf"); s.append(u); return s; };

  let auth = LIVE ? ls.get(K.auth) : { token: "sample", me: BALI.msDemo.me, names: BALI.msDemo.names };
  let photoData = null, delAsk = false;
  let L = ls.get(K.list) && LIVE ? ls.get(K.list) : null, offline = false, seq = 0, busy = 0, openId = null, bill = null, tickFor = null, memPend = null;
  const names = () => (L && L.names) || (auth && auth.names) || ["1", "2", "3", "4"];
  const nm = i => names()[i] || "?";

  async function api(body, ms = 45000, onSlow) {
    if (!LIVE) { await new Promise(r => setTimeout(r, 120)); return mock.handle(JSON.parse(JSON.stringify({ ...body, token: auth && auth.token }))); }
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms), slow = setTimeout(() => onSlow && onSlow(), 8000);
    try {
      const res = await fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(auth && auth.token && body.api !== "login" ? { ...body, token: auth.token } : body), signal: ctl.signal });
      const j = await res.json(); offline = false; return j;
    } catch (e) { offline = true; return { ok: false, error: "No connection. Showing the last saved bills.", net: true }; }
    finally { clearTimeout(t); clearTimeout(slow); }
  }
  function onAuth(j) { if (j && j.auth) { ls.del(K.auth); auth = null; render(); return true; } return false; }

  // ---------- Expenses: bills box ----------
  function box() {
    let b = document.getElementById("msbills");
    if (!b) { b = h("div", { class: "box", id: "msbills" }); const p = document.getElementById("p-exp"); (p.querySelector(":scope > .lead") || p.querySelector(":scope > h2")).after(b); }
    return b;
  }
  function render() {
    const b = box(); b.replaceChildren();
    const chip = !LIVE ? h("span", { class: "mschip", text: "Sample" }) : offline ? h("span", { class: "mschip off", text: "Offline" }) : null;
    b.append(h("div", { class: "mshd" }, h("h3", { text: "Bills" }), chip, LIVE && auth ? h("button", { class: "msbtn ghost", "aria-label": "Refresh", onclick: () => refresh(true), text: "Refresh" }) : null));
    if (!LIVE) b.append(h("p", { class: "msnote", text: "Contoh bill buatan, belum tersambung ke Mr. Split. Coba centang item atau Scan." }));
    if (LIVE && !auth) { b.append(h("p", { class: "msnote", text: "Masukkan kode akses sekali di HP ini." }), h("button", { class: "btn big", onclick: openLogin, text: "Enter access code" })); return; }
    if (!L) { b.append(h("p", { class: "msnote", text: "Loading bills…" })); return; }
    const me = L.me, bal = L.balance[me] || 0;
    b.append(h("div", { class: "mssum" },
      h("div", null, h("span", { text: "Group total" }), h("b", { text: rp(L.total) })),
      h("div", null, h("span", { text: bal >= 0 ? "You get" : "You owe" }), h("b", { class: bal >= 0 ? "pos" : "neg", text: rp(Math.abs(bal)) }))));
    if (L.pays.length) b.append(h("div", { class: "rows" }, L.pays.map(p => h("div", null, h("span", { text: nm(p.from) }), h("b", { text: "Pays " + nm(p.to) + " " + rp(p.amount) })))));
    b.append(h("button", { class: "btn big", onclick: openManual, text: "Add" }));
    if (!L.receipts.length) { b.append(h("p", { class: "msnote", text: "No bills yet. Scan a receipt to start." })); return; }
    b.append(h("ul", { class: "recent" }, L.receipts.map(r => h("li", { class: "msrow", role: "button", tabindex: "0", onclick: () => openBill(r.id), onkeydown: e => e.key === "Enter" && openBill(r.id) },
      face(), h("div", null, h("b", { text: r.merchant }), h("span", { text: (r.date || "") + " · paid by " + nm(r.payer) }),
        r.final ? h("span", { class: "msdone", text: "Done · yours " + rp(r.mine) }) : h("em", { text: r.open + " item" + (r.open > 1 ? "s" : "") + " not picked yet" })),
      h("b", { text: rp(r.total) })))));
  }
  async function refresh(force) {
    if (LIVE && !auth) return render();
    if (!force && (document.hidden || busy || formOpen())) return;
    const my = ++seq;
    if (openId) { const j = await api({ api: "get", id: openId }); if (my !== seq || busy) return; if (j.ok) { bill = j.result; drawBill(); } else if (!onAuth(j) && !j.net) msg(j.error); }
    const j = await api({ api: "list" }); if (my !== seq) return;
    if (j.ok) { L = j.result; if (LIVE) ls.set(K.list, L); } else onAuth(j);
    render();
  }
  const formOpen = () => !document.getElementById("msf").hidden || !document.getElementById("sheet").hidden && !!document.querySelector("#sheet form");

  // ---------- bill sheet ----------
  async function openBill(id) {
    openId = id; bill = null; photoData = null; delAsk = false; const m = document.getElementById("msb"); m.hidden = false; drawBill();
    const j = await api({ api: "get", id }); if (openId !== id) return;
    if (j.ok) { bill = j.result; drawBill(); } else if (!onAuth(j)) msg(j.error);
  }
  function closeBill() { document.getElementById("msb").hidden = true; openId = null; bill = null; }
  function drawBill() {
    const inn = document.querySelector("#msb .in"); inn.replaceChildren();
    inn.append(h("div", { class: "gh" }, h("b", { text: bill ? bill.merchant : "Loading…" }), h("button", { class: "gx btn", "aria-label": "Close", onclick: closeBill, text: "×" })));
    if (!bill) return;
    const me = auth.me, c = bill.calc, admin = me === 0 && LIVE;
    const who = tickFor == null ? me : tickFor;
    if (pend.length) inn.append(h("p", { class: "mssaving", text: "Saving…" }));
    inn.append(h("p", { class: "msnote", text: (bill.date || "") + " · paid by " + nm(bill.payer) + " · " + rp(bill.total) }));
    const owner = me === 0 || bill.by === me;
    inn.append(h("div", { class: "msact" },
      bill.photo ? h("button", { class: "msp", onclick: showPhoto, text: photoData ? "Hide photo" : "Photo" }) : null,
      owner ? h("button", { class: "msp", onclick: () => openEdit(), text: "Edit" }) : null,
      owner ? h("button", { class: "msp del", onclick: () => { delAsk = true; drawBill(); }, text: "Delete" }) : null));
    if (delAsk) inn.append(h("div", { class: "msconf" }, h("p", { text: "Hapus bill ini untuk semua orang? Tidak bisa dibatalkan." }),
      h("button", { class: "btn big del", onclick: removeBill, text: "Yes, delete" }), h("button", { class: "btn", onclick: () => { delAsk = false; drawBill(); }, text: "Cancel" })));
    if (photoData) inn.append(h("img", { class: "msphoto", alt: "Receipt photo", src: "data:image/jpeg;base64," + photoData }));
    if (bill.subtotal && Math.abs(bill.subtotal - c.base) > 1) inn.append(h("p", { class: "unc", text: "Item prices add up to " + rp(c.base) + ", the receipt says " + rp(bill.subtotal) + ". Check the photo." }));
    if (admin || !LIVE) inn.append(h("div", { class: "msfor" }, h("span", { text: "Tick for" }), [0, 1, 2].map(i => h("button", { class: "msp" + (who === i ? " on" : ""), onclick: () => { tickFor = i; drawBill(); }, text: nm(i) }))));
    inn.append(h("p", { class: "msnote", text: "Tap your items. Two people on one item split it equally." }));
    bill.items.forEach((it, ii) => {
      const row = h("div", { class: "msit" }, h("div", { class: "msith" }, h("b", { text: it.name + (it.qty > 1 ? " ×" + it.qty : "") }), h("span", { text: it.price > 0 ? rp(it.price) : rp(it.price) + " (discount)" })));
      if (it.price > 0) row.append(h("div", { class: "msus" }, it.units.map((u, ui) => {
        const mine = u.who.includes(who), label = u.all ? "All 3" : u.who.length ? u.who.map(nm).join(" + ") : "Not picked";
        return h("div", { class: "msu" },
          h("button", { class: "mst" + (mine ? " on" : "") + (u.all ? " all" : "") + (!u.all && !u.who.length ? " open" : ""), disabled: u.all ? true : null, "aria-pressed": mine ? "true" : "false", onclick: () => sendTick({ api: "tick", id: bill.id, item: ii, unit: ui, name: it.name, on: !mine, ...(who !== me ? { person: who } : {}) }) },
            it.units.length > 1 ? (ui + 1) + ". " : "", label),
          h("button", { class: "ms3" + (u.all ? " on" : ""), "aria-pressed": u.all ? "true" : "false", onclick: () => sendTick({ api: "splitAll", id: bill.id, item: ii, unit: ui, name: it.name, on: !u.all }), text: "Split by 3" }));
      })));
      inn.append(row);
    });
    const extra = c.total - c.base;
    inn.append(h("div", { class: "rows msfoot" },
      extra ? h("div", null, h("span", { text: "Tax, service, discount" }), h("b", { text: rp(extra) })) : null,
      [0, 1, 2].map(i => h("div", null, h("span", { text: nm(i) }), h("b", { text: rp(c.shares[i]) }))),
      h("div", null, h("span", { text: c.final ? "Status" : "Not picked yet" }), h("b", { class: c.final ? "pos" : "", text: c.final ? "Done, everything is picked" : c.open + " · " + rp(c.openAmount) }))));
  }
  // ticks and Split by 3 change at once; the calls go to the server one after another
  let confirmed = null, pend = [], running = false;
  const clone = o => JSON.parse(JSON.stringify(o));
  function applyLocal(r, op) {
    const u = r.items[op.item] && r.items[op.item].units[op.unit]; if (!u) return;
    if (op.api === "splitAll") { u.all = !!op.on; return; }
    const p = op.person !== undefined ? op.person : auth.me; u.who = u.who.filter(x => x !== p); if (op.on) u.who.push(p);
  }
  function sendTick(op) {
    if (!confirmed || confirmed.id !== op.id) confirmed = clone(bill);
    pend.push(op); applyLocal(bill, op); drawBill(); run();
  }
  async function run() {
    if (running) return; running = true; busy++; seq++;
    while (pend.length) {
      const op = pend[0], j = await api(op);
      if (!j.ok) {
        pend = []; if (openId === op.id && confirmed) { bill = clone(confirmed); drawBill(); }
        confirmed = null;
        if (onAuth(j)) { closeBill(); break; }
        msg(j.net ? "No connection. Your last tick was not saved." : j.error);
        if (/changed/.test(j.error || "")) openBill(op.id);
        break;
      }
      pend.shift(); confirmed = j.result;
      if (openId === op.id) { bill = clone(confirmed); pend.forEach(o => applyLocal(bill, o)); drawBill(); }
    }
    if (!pend.length) confirmed = null;
    running = false; busy--; if (openId) drawBill(); refresh(true);
  }
  async function showPhoto() {
    if (photoData) { photoData = null; return drawBill(); }
    const j = await api({ api: "photo", id: bill.id });
    if (j.ok) { photoData = j.result.data; drawBill(); } else if (!onAuth(j)) msg(j.error);
  }
  async function removeBill() {
    const id = bill.id; busy++; const j = await api({ api: "remove", id }); busy--;
    if (j.ok || /not found/i.test(j.error || "")) { closeBill(); msg("Bill deleted."); refresh(true); return; }
    if (!onAuth(j)) msg(j.net ? "No connection. The bill was not deleted." : j.error);
  }

  // ---------- Edit bill (owner: name, payer; admin also total and items) ----------
  function openEdit() {
    const f = document.getElementById("msf"), inn = f.querySelector(".in"), me = auth.me, admin = me === 0, b0 = bill;
    inn.replaceChildren();
    const name = h("input", { type: "text", maxlength: "60", "aria-label": "Bill name", value: b0.merchant });
    const tot = money(h("input", { type: "text", inputmode: "numeric", "aria-label": "Total", value: String(b0.total) }));
    let payer = b0.payer; const pay = h("div", { class: "msfor" });
    const drawP = () => pay.replaceChildren(h("span", { text: "Paid by" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (payer === i ? " on" : ""), onclick: () => { payer = i; drawP(); }, text: nm(i) })));
    drawP();
    const err = h("p", { class: "unc", hidden: true }); const show = t => { err.textContent = t; err.hidden = !t; };
    const go = h("button", { class: "btn big", type: "submit", text: "Save" });
    const items = h("div", { class: "msedit" });
    const done = r => { bill = r; drawBill(); refresh(true); };
    function drawItems() {
      items.replaceChildren(h("h3", { text: "Edit item" }));
      const rows = bill.items.concat([{ name: "", qty: 1, price: "", _new: true }]);
      rows.forEach((it, i) => {
        const n = h("input", { type: "text", maxlength: "60", "aria-label": "Item name", value: it.name, placeholder: it._new ? "New item" : "" });
        const q = h("input", { type: "text", inputmode: "numeric", "aria-label": "Qty", value: String(it.qty) });
        const pr = money(h("input", { type: "text", inputmode: "numeric", "aria-label": "Price", value: String(it.price), placeholder: "Price" }), true);
        let ask = false; const rm = it._new ? null : h("button", { type: "button", class: "msp del", text: "Remove" });
        const sv = h("button", { type: "button", class: "msp", text: it._new ? "Add" : "Save" });
        sv.onclick = async () => {
          sv.disabled = true; show("");
          const j = await api({ api: "edit", id: bill.id, itemEdit: { index: i, name: n.value.trim(), qty: +q.value.replace(/\D/g, "") || 1, price: num(pr.value) } }); sv.disabled = false;
          if (j.ok) { done(j.result); drawItems(); } else if (!onAuth(j)) show(j.net ? "No connection. Nothing saved." : j.error);
        };
        if (rm) rm.onclick = async () => {
          if (!ask) { ask = true; rm.textContent = "Tap again to remove"; return; }
          rm.disabled = true; show("");
          const j = await api({ api: "edit", id: bill.id, itemEdit: { index: i, remove: true } });
          if (j.ok) { done(j.result); drawItems(); return; }
          if (onAuth(j)) return;
          // never repeat a removal: reload the bill first, then let the person decide
          const g = await api({ api: "get", id: bill.id }); if (g.ok) { done(g.result); drawItems(); }
          show((j.net ? "No connection. " : (j.error || "") + " ") + "Check the list before removing again.");
        };
        items.append(h("div", { class: "msei" }, n, h("div", { class: "msein" }, h("label", null, "Qty", q), h("label", null, "Price (Rp)", pr)), h("div", { class: "msact" }, sv, rm)));
      });
    }
    inn.append(h("form", { onsubmit: async e => {
      e.preventDefault(); go.disabled = true; show("");
      const body = { api: "edit", id: bill.id }; if (name.value.trim() !== bill.merchant) body.merchant = name.value.trim(); if (payer !== bill.payer) body.payer = payer;
      const t = num(tot.value); if (admin && t !== bill.total) body.total = t;
      if (Object.keys(body).length === 2) { go.disabled = false; f.hidden = true; return; }
      const j = await api(body); go.disabled = false;
      if (j.ok) { done(j.result); f.hidden = true; } else if (!onAuth(j)) show(j.net ? "No connection. Nothing saved." : j.error);
    } }, h("h3", { text: "Edit bill" }), h("label", null, "Name", name), pay, admin ? h("label", null, "Total on receipt (Rp)", tot) : null, err, go,
      admin ? items : null, h("button", { class: "btn", type: "button", onclick: () => f.hidden = true, text: "Close" })));
    if (admin) drawItems();
    f.hidden = false;
  }
  function msg(t) { const e = document.getElementById("mstoast"); e.textContent = t; e.hidden = false; clearTimeout(msg.t); msg.t = setTimeout(() => e.hidden = true, 4000); }

  // ---------- sign in ----------
  function openLogin() {
    const f = document.getElementById("msf"), inn = f.querySelector(".in"); inn.replaceChildren();
    const inp = h("input", { id: "msc-code", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", "aria-label": "Access code" });
    const err = h("p", { class: "unc", hidden: true });
    const go = h("button", { class: "btn big", type: "submit", text: "Sign in" });
    inn.append(h("form", { onsubmit: async e => {
      e.preventDefault(); if (!inp.value.trim()) return; go.disabled = true; err.hidden = true;
      const j = await api({ api: "login", code: inp.value }); go.disabled = false;
      if (j.ok) { auth = j.result; ls.set(K.auth, auth); inp.value = ""; f.hidden = true; refresh(true); }
      else { err.textContent = j.error; err.hidden = false; }
    } }, h("h3", { text: "Access code" }), h("p", { class: "msnote", text: "Sekali saja di HP ini. Kodenya tidak disimpan." }), inp, err, go, h("button", { class: "btn", type: "button", onclick: () => f.hidden = true, text: "Cancel" })));
    f.hidden = false; inp.focus();
  }

  // ---------- Add expenses ----------
  function openManual() {
    if (LIVE && !auth) return openLogin();
    const f = document.getElementById("msf"), inn = f.querySelector(".in"); inn.replaceChildren();
    const job = jobId();
    const name = h("input", { type: "text", maxlength: "60", "aria-label": "Name", placeholder: "Parkir, bensin, tiket…" });
    const amt = money(h("input", { type: "text", inputmode: "numeric", "aria-label": "Amount", placeholder: "30.000" }));
    const cat = h("select", { "aria-label": "Category" }, ["Food", "Transport", "Hotel + Villa", "Flights", "Others"].map(c => h("option", { text: c })));
    let payer = auth.me; const who = new Set([0, 1, 2]);
    const pay = h("div", { class: "msfor" }); const shr = h("div", { class: "msfor" });
    const drawP = () => { pay.replaceChildren(h("span", { text: "Paid by" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (payer === i ? " on" : ""), onclick: () => { payer = i; drawP(); }, text: nm(i) }))); shr.replaceChildren(h("span", { text: "Shared by" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (who.has(i) ? " on" : ""), "aria-pressed": who.has(i) ? "true" : "false", onclick: () => { who.has(i) ? who.delete(i) : who.add(i); drawP(); }, text: nm(i) }))); };
    drawP();
    const err = h("p", { class: "unc", hidden: true }); const go = h("button", { class: "btn big", type: "submit", text: "Save" });
    inn.append(h("form", { onsubmit: async e => {
      e.preventDefault(); go.disabled = true; err.hidden = true;
      const j = await api({ api: "manual", job, name: name.value.trim(), amount: num(amt.value), category: cat.value, payer, who: [...who].sort() }); go.disabled = false;
      if (j.ok) { f.hidden = true; refresh(true); } else if (!onAuth(j)) { err.textContent = j.error; err.hidden = false; }
    } }, h("h3", { text: "Add expenses" }), h("label", null, "Name", name), h("label", null, "Amount (Rp)", amt), h("label", null, "Category", cat), pay, shr, err, go, h("button", { class: "btn", type: "button", onclick: () => f.hidden = true, text: "Cancel" })));
    f.hidden = false;
  }

  // ---------- Scan ----------
  function scanSheet() { return document.querySelector("#sheet .in"); }
  function openScan() {
    const s = document.getElementById("sheet"); s.hidden = false;
    const inn = scanSheet(); inn.replaceChildren();
    const close = h("button", { class: "btn", id: "close", type: "button", text: "Close" });
    if (LIVE && !auth) { inn.append(h("h3", { text: "Scan receipt" }), h("p", { text: "Masukkan kode akses dulu." }), h("button", { class: "btn big", onclick: () => { s.hidden = true; openLogin(); }, text: "Enter access code" }), close); return; }
    const pend = ls.get(K.pend) || memPend;
    if (pend) { inn.append(h("h3", { text: "Unsent photo" }), h("p", { text: "Satu foto belum terkirim." }), h("button", { class: "btn big", onclick: () => upload(pend), text: "Retry upload" }), h("button", { class: "btn", onclick: () => { ls.del(K.pend); memPend = null; openScan(); }, text: "Discard" }), close); return; }
    let payer = auth.me; const pay = h("div", { class: "msfor" });
    const drawP = () => pay.replaceChildren(h("span", { text: "Who paid?" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (payer === i ? " on" : ""), onclick: () => { payer = i; drawP(); }, text: nm(i) })));
    drawP();
    const file = h("input", { type: "file", accept: "image/*", capture: "environment", class: "msfile", id: "msfile", onchange: async () => { const f0 = file.files[0]; if (!f0) return; status("Preparing photo…"); try { const image = await shrink(f0); const p = { job: jobId(), payer, image }; if (!ls.set(K.pend, p)) { memPend = p; msg("Phone storage is full. Keep this page open until it is sent."); } upload(p); } catch (e) { status("Photo is too big or broken. Take it again."); } } });
    inn.append(h("h3", { text: "Scan receipt" }), !LIVE ? h("p", { class: "msnote", text: "Mode contoh: foto tidak dikirim ke mana pun, hasilnya bill contoh." }) : null, pay,
      h("label", { class: "btn big", for: "msfile" }, "Take photo"), file, h("p", { class: "msnote", id: "msst" }), close);
  }
  function status(t) { const e = document.getElementById("msst"); if (e) e.textContent = t; }
  async function upload(p) {
    const inn = scanSheet(); inn.replaceChildren(h("h3", { text: "Reading receipt" }), h("p", { class: "msnote", id: "msst", text: "Sending photo…" }));
    let j;
    for (let i = 0; i < 21; i++) {
      j = await api({ api: "scan", job: p.job, payer: p.payer, image: p.image }, 120000, () => status("Slow connection. Still working, please wait."));
      if (j.ok && j.result && j.result.pending) { status("Still reading…"); await new Promise(r => setTimeout(r, 5000)); continue; }
      break;
    }
    if (j.ok && j.result && j.result.id) { ls.del(K.pend); memPend = null; document.getElementById("sheet").hidden = true; refresh(true); openBill(j.result.id); return; }
    if (onAuth(j)) { document.getElementById("sheet").hidden = true; return; }
    inn.replaceChildren(h("h3", { text: "Not sent" }), h("p", { text: j.net ? "No connection. The photo is saved on this phone, retry when there is signal." : (j.error || "Could not read the receipt.") }), h("button", { class: "btn big", onclick: () => upload(p), text: "Retry upload" }), h("button", { class: "btn", onclick: () => { ls.del(K.pend); memPend = null; openScan(); }, text: "Discard" }), h("button", { class: "btn", id: "close", text: "Close" }));
  }
  function shrink(file) {
    return new Promise((res, rej) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(u); const k = Math.min(1, 1600 / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height);
        let q = 0.75, d; do { d = c.toDataURL("image/jpeg", q).split(",")[1]; q -= 0.1; } while (d.length > 900000 && q > 0.2); d.length > 3e6 ? rej() : res(d); };
      img.onerror = () => { URL.revokeObjectURL(u); rej(); }; img.src = u;
    });
  }

  // ---------- wiring ----------
  document.body.append(h("div", { id: "msb", hidden: true, onclick: e => e.target.id === "msb" && closeBill() }, h("div", { class: "in", role: "dialog", "aria-label": "Bill" })),
    h("div", { id: "msf", hidden: true }, h("div", { class: "in", role: "dialog", "aria-label": "Form" })),
    h("div", { id: "mstoast", role: "status", hidden: true }));
  document.addEventListener("keydown", e => { if (e.key === "Escape") { closeBill(); document.getElementById("msf").hidden = true; } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  setInterval(() => { if (!document.getElementById("p-exp").hidden || openId) refresh(); }, 15000);
  window.MS = { openScan, render: () => { render(); refresh(true); }, live: LIVE };
  render(); refresh(true);
})();
