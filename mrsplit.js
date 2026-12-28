// Mr. Split in the Bali Trip app: Scan, bills, ticks, Add expenses.
// The backend address is supplied by the owner at build time as window.BALI_BACKEND_URL.
// Without it the app shows made-up sample bills (BALI.msDemo) through MSMock.
(function () {
  const URL_ = (window.BALI_BACKEND_URL || "").trim();
  const LIVE = !!URL_;
  const mock = !LIVE && window.MSMock && window.BALI && BALI.msDemo ? MSMock(BALI.msDemo) : null;
  const K = { auth: "bali.ms.auth", list: "bali.ms.list", pend: "bali.ms.pending", nosug: "bali.ms.nosug" };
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
  let photoData = null, delAsk = false, pctAsk = false, payAsk = false;
  // the photo is one element kept across redraws, so an enlarged photo stays enlarged; drawn: what the open window shows
  let photoEl = null, drawn = "";
  const sig = b => JSON.stringify([b, window.APP && APP.suggest ? APP.suggest(b) : null]);
  let L = ls.get(K.list) && LIVE ? ls.get(K.list) : null, offline = false, seq = 0, busy = 0, openId = null, bill = null, tickFor = null;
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
    const wait = queueList(); if (wait) b.append(wait);
    if (!L) { b.append(h("p", { class: "msnote", text: "Loading bills…" })); return; }
    const me = L.me, bal = L.balance[me] || 0;
    b.append(h("div", { class: "mssum" },
      h("button", { type: "button", class: "mstot", onclick: openCats, "aria-label": "Group total " + rp(L.total) + ", see details" }, h("span", { text: "Group total" }), h("b", { text: rp(L.total) }), h("em", { text: "See details ›" })),
      h("button", { type: "button", class: "mstot", onclick: openMine, "aria-label": (bal >= 0 ? "You get " : "You owe ") + rp(Math.abs(bal)) + ", see details" }, h("span", { text: bal >= 0 ? "You get" : "You owe" }), h("b", { class: bal >= 0 ? "pos" : "neg", text: rp(Math.abs(bal)) }), h("em", { text: "See details ›" }))));
    if (L.pays.length) b.append(h("div", { class: "rows" }, L.pays.map(p => h("div", null, h("span", { text: nm(p.from) }), h("b", { text: "Pays " + nm(p.to) + " " + rp(p.amount) })))));
    b.append(h("div", { class: "msact" }, h("button", { class: "msp", onclick: openSettle, text: "Settle up" }),
      L.openItems && L.openItems.length ? h("button", { class: "msp warnb", onclick: openUnpicked, text: "Not picked yet (" + L.openItems.length + ")" }) : null));
    b.append(h("button", { class: "btn big", onclick: openManual, text: "Add" }));
    if (!L.receipts.length) { b.append(h("p", { class: "msnote", text: "No bills yet. Scan a receipt to start." })); return; }
    b.append(h("ul", { class: "recent" }, L.receipts.map(r => h("li", { class: "msrow", role: "button", tabindex: "0", onclick: () => openBill(r.id), onkeydown: e => e.key === "Enter" && e.target === e.currentTarget && openBill(r.id) },
      h("button", { type: "button", class: "msph", "aria-label": "Photos of " + r.merchant, onclick: e => { e.stopPropagation(); openPhotos(r); } }, thumb(r)), h("div", null, h("b", { text: r.merchant }), h("span", { text: (r.date || "") + " · paid by " + nm(r.payer) }),
        r.final ? h("span", { class: "msdone", text: "Done · yours " + rp(r.mine) }) : h("em", { text: r.open + " item" + (r.open > 1 ? "s" : "") + " not picked yet" })),
      h("b", { text: rp(r.total) })))));
  }
  async function refresh(force) {
    if (LIVE && !auth) return render();
    if (!force && (document.hidden || busy || formOpen())) return;
    const my = ++seq;
    if (openId) { const j = await api({ api: "get", id: openId }); if (my !== seq || busy) return; if (j.ok) { if (!bill || sig(j.result) !== drawn) { bill = j.result; drawBill(); } } else if (!onAuth(j) && !j.net) msg(j.error); }
    const j = await api({ api: "list" }); if (my !== seq) return;
    if (j.ok) setList(j.result); else onAuth(j);
    render(); askAccount();
  }
  function setList(l) { // bank account numbers stay in memory only, never in the copy kept on the phone
    L = l; if (LIVE) ls.set(K.list, { ...l, account: undefined, pays: l.pays.map(p => ({ ...p, account: undefined })) });
  }
  const formOpen = () => !document.getElementById("msf").hidden || !document.getElementById("sheet").hidden && !!document.querySelector("#sheet form");

  // ---------- where the group total went ----------
  const CAT = { "Hotel + Villa": "#2e6b3f", Flights: "#2f7fb5", Transport: "#c98a14", Food: "#d9583b", Activities: "#3a9c93", Others: "#7a5fa8" }, MORE = ["#b0487c", "#6b7280"];
  const CATS = ["Food", "Transport", "Hotel + Villa", "Flights", "Activities", "Others"];
  function groups() { // cats and rows come from the backend; sheetRows alone is used only when it covers the whole total
    const spend = (L.rows || L.sheetRows || []).filter(r => !r.transfer);
    let cats = L.cats;
    if (!cats) { const m = {}; spend.forEach(r => m[r.category] = (m[r.category] || 0) + r.total); cats = Object.keys(m).map(name => ({ name, total: m[name] })); }
    cats = cats.filter(c => c.total > 0).sort((a, b) => b.total - a.total);
    let k = 0;
    return { ok: Math.abs(cats.reduce((a, c) => a + c.total, 0) - L.total) < 10, cats: cats.map(c => ({ ...c, col: CAT[c.name] || MORE[k++ % MORE.length], rows: spend.filter(r => r.category === c.name) })) };
  }
  function rings(cats) {
    const N = "http://www.w3.org/2000/svg", R = document.createElementNS(N, "svg"), n = Math.min(cats.length, 6), w = Math.min(15, 62 / n - 3);
    R.setAttribute("viewBox", "0 0 160 160"); R.setAttribute("role", "img"); R.setAttribute("aria-label", cats.map(c => c.name + " " + pct(c.total)).join(", "));
    cats.slice(0, n).forEach((c, i) => {
      const r = 80 - w / 2 - i * (w + 3), len = 2 * Math.PI * r, part = Math.max(0.004, c.total / L.total);
      [["0.16", null], ["1", part * len + " " + len]].forEach(([o, da]) => { const e = document.createElementNS(N, "circle"); for (const [k, v] of [["cx", 80], ["cy", 80], ["r", r], ["stroke", c.col], ["opacity", o], ["style", "stroke-width:" + w], ["stroke-dasharray", da]]) if (v != null) e.setAttribute(k, v); R.append(e); });
    });
    return R;
  }
  function catView(cats) { // rings or bars; each phone keeps its own choice
    const box = h("div"), seg = h("div", { class: "seg mseg", role: "group", "aria-label": "View" });
    const set = v => {
      ls.set("bali.ms.catview", v);
      [...seg.children].forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === v)));
      box.replaceChildren(v === "bars"
        ? h("div", { class: "cbars" }, cats.map(c => h("div", null, h("span", { text: c.name }), h("b", { text: pct(c.total) }), h("div", { class: "cbar" }, h("i", { style: "background:" + c.col + ";width:" + Math.max(1, c.total / L.total * 100) + "%" })))))
        : h("div", { class: "rings" }, rings(cats), h("div", { class: "rg" }, cats.map(c => h("div", null, h("i", { style: "background:" + c.col }), h("b", { text: pct(c.total) }), h("span", { text: c.name }))))));
    };
    [["rings", "Rings"], ["bars", "Bars"]].forEach(([v, t]) => seg.append(h("button", { type: "button", "data-v": v, onclick: () => set(v), text: t })));
    set(ls.get("bali.ms.catview") === "bars" ? "bars" : "rings");
    return h("div", null, seg, box);
  }
  const pct = v => { const p = L.total ? v / L.total * 100 : 0; return p > 0 && p < 1 ? "<1%" : Math.round(p) + "%"; };
  function win(title, ...kids) { // one window for Group total, Settle up and Not picked yet
    const w = document.getElementById("mscat"), inn = w.querySelector(".in");
    inn.replaceChildren(h("div", { class: "gh" }, h("b", { text: title }), h("button", { class: "gx btn", "aria-label": "Close", onclick: () => w.hidden = true, text: "×" })), ...kids.filter(Boolean));
    inn.scrollTop = 0; w.hidden = false; return inn;
  }
  function openCats() {
    const g = groups(), inn = win("Group total",
      h("p", { class: "mscsum" }, h("b", { text: rp(L.total) }), h("span", { text: "Your share " + rp(L.spent && L.spent[L.me]) })));
    if (!g.cats.length) inn.append(h("p", { class: "msnote", text: "No spending yet." }));
    else if (!g.ok) inn.append(h("p", { class: "msnote", text: "The breakdown is not complete yet. Tap Refresh and open this again." }));
    else inn.append(catView(g.cats),
      ...g.cats.map(c => h("details", { class: "mn" }, h("summary", null, h("i", { class: "mscd", style: "background:" + c.col }), h("span", { text: c.name }), h("b", { text: rp(c.total) })),
        c.rows.map(r => h("div", { class: "mi" }, h("span", null, r.name, h("small", { text: "paid by " + (typeof r.payer === "number" ? nm(r.payer) : r.payer) })), h("b", { text: rp(r.total) }))))));
    const open = L.receipts.filter(r => !r.final).length;
    if (open) inn.append(h("p", { class: "msnote", text: open + (open > 1 ? " bills are" : " bill is") + " not counted yet, because some items are not picked." }));
  }

  // ---------- what my own balance is made of: every amount comes from the server ----------
  function openMine() {
    const y = L.mine, bal = y ? y.balance : L.balance[L.me] || 0, title = bal >= 0 ? "You get" : "You owe";
    const inn = win(title, h("p", { class: "mscsum" }, h("b", { class: bal >= 0 ? "pos" : "neg", text: rp(Math.abs(bal)) }), y ? h("span", { text: "My total expense " + rp(y.share) }) : null));
    if (!y) return inn.append(h("p", { class: "msnote", text: "Tap Refresh and open this again." }));
    const minus = v => (v < 0 ? "−" : "") + rp(Math.abs(v));
    // the table: one row per place, sorted the way this phone was last set
    const cats = {}; y.rows.forEach(r => cats[r.category] = (cats[r.category] || 0) + r.share);
    const order = Object.keys(cats).sort((a, b) => cats[b] - cats[a]);
    let k = 0; const col = {}; order.forEach(c => col[c] = CAT[c] || MORE[k++ % MORE.length]);
    const day = r => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(r.date || ""); return m ? +m[3] * 1e4 + +m[2] * 100 + +m[1] : 0; };
    const short = r => { const d = day(r); return d ? d % 100 + " " + "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[Math.floor(d / 100) % 100 - 1] : "–"; };
    const by = { // dir 1 = earliest or cheapest first; rows without a date always come last
      date: d => (a, b) => (!day(a) - !day(b)) || d * (day(a) - day(b)),
      amount: d => (a, b) => d * (a.share - b.share) };
    const row = r => h("details", { class: "mst-r" }, h("summary", null,
      h("span", { class: "mst-cat" }, h("i", { class: "mscd", style: "background:" + col[r.category] }), h("span", { text: r.category })),
      h("span", { class: "mst-date", text: short(r) }), h("span", { class: "mst-name", text: r.name }), h("b", { text: minus(r.share) })), mineDetail(r, minus));
    // tap Category to group or not, tap Date or Amount to sort, tap again to turn the order around
    const old = ls.get("bali.ms.minetable") || {}, S = { group: old.group !== false, key: old.key === "amount" ? "amount" : "date", dir: old.dir === 1 ? 1 : -1 };
    const head = h("div", { class: "mst-h" }), body = h("div");
    // drawn, not typed: iPhones show the up-down arrow character as an emoji
    const svg = d => `<svg viewBox="0 0 12 12"><path d="${d}"/></svg>`, ico = { up: svg("M6 10.5v-9M2.5 5 6 1.5 9.5 5"), down: svg("M6 1.5v9M2.5 7 6 10.5 9.5 7"), both: svg("M3.5 10.5v-9M1.2 3.8l2.3-2.3 2.3 2.3M8.5 1.5v9M6.2 8.2l2.3 2.3 2.3-2.3"), check: svg("M1.8 6.4 4.8 9.4 10.4 2.8") };
    const draw = () => {
      ls.set("bali.ms.minetable", S);
      const tap = (t, on, mark, label, f) => h("button", { type: "button", "aria-pressed": String(on), "aria-label": label, onclick: () => { f(); draw(); } }, h("span", { text: t }), h("i", { "aria-hidden": "true", html: ico[mark] || "" }));
      const sort = (t, key, up, down) => { const on = S.key === key; return tap(t, on, on ? (S.dir > 0 ? "up" : "down") : "both", t + (on ? ", " + (S.dir > 0 ? up : down) + " first" : "") + ", tap to sort", () => { S.dir = on ? -S.dir : 1; S.key = key; }); };
      head.replaceChildren(tap("Category", S.group, S.group ? "check" : "", "Group by category", () => S.group = !S.group),
        sort("Date", "date", "earliest", "latest"), h("span", { text: "Item" }), sort("Amount", "amount", "cheapest", "most expensive"));
      const cmp = by[S.key](S.dir), names = S.key === "amount" && S.dir > 0 ? order.slice().reverse() : order;
      body.className = S.group ? "grp" : "";
      body.replaceChildren(...(!S.group ? y.rows.slice().sort(cmp).map(row)
        : names.flatMap(c => [h("div", { class: "mst-g" }, h("i", { class: "mscd", style: "background:" + col[c] }), h("span", { text: c }), h("b", { text: minus(cats[c]) })),
          ...y.rows.filter(r => r.category === c).sort(cmp).map(row)])));
    };
    if (y.rows.length) {
      draw();
      inn.append(h("div", { class: "mst-t" }, head, body, h("div", { class: "mst-s all" }, h("span", { text: "My total expense" }), h("b", { text: minus(y.share) }))));
    }
    if (!y.rows.length) inn.append(h("p", { class: "msnote", text: "Nothing in your share yet." }));
    const open = L.receipts.filter(r => !r.final);
    if (open.length) inn.append(h("h4", { class: "mscat-h" }, h("span", { text: "Not counted yet" })), ...open.map(r =>
      h("button", { type: "button", class: "msopen", onclick: () => { document.getElementById("mscat").hidden = true; openBill(r.id); } },
        h("span", { class: "mi" }, h("span", null, r.merchant, h("small", { text: (r.date || "") + " · " + r.open + " item" + (r.open > 1 ? "s" : "") + " not picked" })), h("b", { text: rp(r.total) })))));
  }
  function mineDetail(r, minus) {
    const line = (t, v, sub, cls) => h("div", { class: "mi" + (cls || "") }, h("span", null, t, sub ? h("small", { text: sub }) : null), h("b", { text: v }));
    const who = "Paid by " + r.payer;
    if (r.items) return h("div", { class: "msdet" },
      r.items.map(i => line(i.name, rp(i.mine), i.by > 1 ? "1/" + i.by + " of " + rp(i.price) : "")),
      r.rest ? line(r.extra ? "Tax, service, discount" : "Rounding", minus(r.rest)) : null,
      line("My total", minus(r.share), "", " mstotal"), line("Bill total", rp(r.total), who));
    const p = r.parts, n = p.filter(v => v).length;
    const even = n > 1 && p.every(v => !v || Math.abs(v - r.total / n) <= 1);
    const split = r.pct ? "Split: " + pctText(r.pct) : even ? "Split equally by " + n : n > 1 ? "Split: " + p.map((v, i) => v ? nm(i) + " " + rp(v) : "").filter(Boolean).join(", ") : "All for one person";
    return h("div", { class: "msdet" }, line("Total", rp(r.total), split), line("My part", minus(r.share), "", " mstotal"), h("p", { class: "msnote", text: who }));
  }

  // ---------- items nobody has ticked ----------
  function openUnpicked() {
    const by = new Map(); (L.openItems || []).forEach(o => { if (!by.has(o.id)) by.set(o.id, []); by.get(o.id).push(o); });
    win("Not picked yet", h("p", { class: "msnote", text: "A bill counts only when every item is picked. Tap a bill to pick yours." }),
      ...[...by].map(([id, items]) => h("button", { type: "button", class: "msopen", onclick: () => { document.getElementById("mscat").hidden = true; openBill(id); } }, h("b", { text: items[0].merchant }),
        items.map(o => h("span", { class: "mi" }, h("span", { text: o.name }), h("b", { text: rp(o.price) }))))));
  }

  // ---------- settle up ----------
  const setJobs = {}; // one job id per transfer, reused on a retry so it is never written twice
  function openSettle() { drawSettle(); }
  function drawSettle(err) {
    const me = L.me, can = "account" in L && L.account !== undefined, admin = me === 0;
    const open = L.receipts.filter(r => !r.final).length;
    win("Settle up", L.pays.length ? h("p", { class: "msnote", text: "What each person owes the other directly, after transfers already made." }) : h("p", { class: "msnote", text: "Everyone is even. Nothing to transfer." }),
      open ? h("p", { class: "unc", text: open + (open > 1 ? " bills are" : " bill is") + " not counted yet. Pick every item first, or these amounts will change." }) : null,
      err ? h("p", { class: "unc", text: err }) : null,
      ...L.pays.map(p => {
        const key = p.from + "-" + p.to + "-" + p.amount, a = p.account;
        return h("div", { class: "mspay" }, h("div", { class: "msith" }, h("b", { text: nm(p.from) + " → " + nm(p.to) }), h("b", { text: rp(p.amount) })),
          p.from === me ? (a ? h("div", { class: "msacc" }, h("span", { text: a.bank + (a.holder ? " · " + a.holder : "") }), h("b", { text: a.number })) : can ? h("p", { class: "msnote", text: nm(p.to) + " has not added an account number yet." }) : null) : null,
          h("div", { class: "msact" },
            p.from === me && a ? h("button", { class: "msp", onclick: () => copy(a.number.replace(/[\s-]/g, ""), "Account number copied."), text: "Copy number" }) : null,
            p.from === me ? h("button", { class: "msp", onclick: () => copy(String(p.amount), "Amount copied."), text: "Copy amount" }) : null,
            L.openItems && (p.from === me || p.to === me || admin) ? h("button", { class: "msp", onclick: () => askPaid(p, key), text: "Mark as paid" }) : null));
      }),
      (L.transfers || []).length ? h("div", { class: "mspay" }, h("b", { text: "Already paid" }), ...L.transfers.map(p => h("div", { class: "msith msund" }, h("span", { text: nm(p.from) + " → " + nm(p.to) + " · " + rp(p.amount) + (p.date ? " · " + p.date : "") }),
        p.from === me || p.to === me || admin ? h("button", { class: "msp", onclick: () => askUndo(p), text: "Undo" }) : null))) : null,
      can ? h("div", { class: "mspay" }, h("div", { class: "msith" }, h("b", { text: "My account" }), h("button", { class: "msp", onclick: () => openAccount(), text: L.account ? "Edit" : "Add" })),
        L.account ? h("div", { class: "msacc" }, h("span", { text: L.account.bank + (L.account.holder ? " · " + L.account.holder : "") }), h("b", { text: L.account.number })) : null,
        h("p", { class: "msnote", text: "Only the person who has to pay you can see it." })) : null);
  }
  function askUndo(p) { // takes back one Mark as paid
    const w = document.getElementById("msask"), inn = w.querySelector(".in"), shut = () => w.hidden = true;
    const yes = h("button", { type: "button", class: "btn big", text: "Ya, batalkan", onclick: async () => {
      if (yes.disabled) return; yes.disabled = no.disabled = true; yes.textContent = "Menyimpan…"; busy++; seq++;
      const j = await api({ api: "undoSettle", job: p.job }); busy--; shut();
      if (j.ok) { setList(j.result); render(); drawSettle(); msg("Undone."); } else if (!onAuth(j)) drawSettle(j.net ? "No connection. Nothing changed. Try Undo again when there is signal." : j.error);
    } });
    const no = h("button", { type: "button", class: "btn", text: "Tidak", onclick: shut });
    inn.replaceChildren(h("h3", { text: "Batalkan tanda lunas ini?" }), h("p", { class: "mswho", text: nm(p.from) + " → " + nm(p.to) }), h("b", { class: "msamt", text: rp(p.amount) }),
      h("p", { class: "msnote", text: "Tagihannya muncul lagi untuk semua orang. Uang yang sudah ditransfer tidak ikut kembali." }), no, yes);
    w.hidden = false; no.focus();
  }
  function askPaid(p, key) { // nothing is written until "Ya, sudah" is tapped here
    const w = document.getElementById("msask"), inn = w.querySelector(".in"), shut = () => w.hidden = true;
    const yes = h("button", { type: "button", class: "btn big", text: "Ya, sudah", onclick: async () => { if (yes.disabled) return; yes.disabled = no.disabled = true; yes.textContent = "Menyimpan…"; await settle(p, key); shut(); } });
    const no = h("button", { type: "button", class: "btn", text: "Belum", onclick: shut });
    inn.replaceChildren(h("h3", { text: "Sudah benar-benar ditransfer?" }), h("p", { class: "mswho", text: nm(p.from) + " → " + nm(p.to) }), h("b", { class: "msamt", text: rp(p.amount) }),
      h("p", { class: "msnote", text: "Kalau Ya, tagihan ini dicatat lunas untuk semua orang. Cek dulu uangnya sudah terkirim." }), no, yes);
    w.hidden = false; no.focus();
  }
  async function settle(p, key) {
    const job = setJobs[key] = setJobs[key] || jobId(); busy++; seq++;
    const j = await api({ api: "settle", job, from: p.from, to: p.to, amount: p.amount }); busy--;
    if (j.ok) { delete setJobs[key]; setList(j.result); render(); drawSettle(); msg("Marked as paid."); return; }
    if (onAuth(j)) return;
    if (!j.net) { delete setJobs[key]; const g = await api({ api: "list" }); if (g.ok) { setList(g.result); render(); } }
    if (!document.getElementById("mscat").hidden) drawSettle(j.net ? "No connection. Tap Mark as paid again when there is signal." : j.error);
  }
  async function copy(t, done) {
    try { await navigator.clipboard.writeText(t); msg(done); } catch (e) { msg("Could not copy. Hold the number to copy it."); }
  }
  function openAccount(first) {
    const f = document.getElementById("msf"), inn = f.querySelector(".in"), a = L.account || {}; inn.replaceChildren();
    const bank = h("input", { type: "text", maxlength: "30", placeholder: "BCA, GoPay, OVO…", value: a.bank || "" }), no = h("input", { type: "text", inputmode: "numeric", maxlength: "30", autocomplete: "off", value: a.number || "" }), who = h("input", { type: "text", maxlength: "60", value: a.holder || "" });
    const err = h("p", { class: "unc", hidden: true }), go = h("button", { class: "btn big", type: "submit", text: "Save" });
    const save = async body => {
      go.disabled = true; err.hidden = true; const j = await api({ api: "saveAccount", ...body }); go.disabled = false;
      if (j.ok) { L.account = body.number ? body : null; f.hidden = true; msg(body.number ? "Account saved." : "Account removed."); if (!document.getElementById("mscat").hidden) drawSettle(); }
      else if (!onAuth(j)) { err.textContent = j.net ? "No connection. Nothing saved." : j.error; err.hidden = false; }
    };
    inn.append(h("form", { onsubmit: e => {
      e.preventDefault(); const number = no.value.trim(); if (!number || !bank.value.trim() || !who.value.trim()) { err.textContent = "Fill in the bank, the number and the name."; err.hidden = false; return; }
      save({ bank: bank.value.trim(), number, holder: who.value.trim() });
    } }, h("h3", { text: first ? "Where should people pay you?" : "My account" }), h("p", { class: "msnote", text: "For Settle up at the end of the trip. Only the person who has to pay you can see it." }),
      h("label", null, "Bank or e-wallet", bank), h("label", null, "Account number", no), h("label", null, "Name on the account", who), err, go,
      L.account ? h("button", { class: "btn", type: "button", onclick: () => save({ bank: "", number: "", holder: "" }), text: "Remove" }) : null,
      h("button", { class: "btn", type: "button", onclick: () => f.hidden = true, text: first ? "Skip for now" : "Cancel" })));
    f.hidden = false;
  }
  function askAccount() { // the sign-in screen asks first (boot.js); this is for phones that signed in before that
    if (!LIVE || !auth || !L || L.account !== null || ls.get("bali.ms.asked") || document.querySelector("#sheet:not([hidden]),#pick:not([hidden]),#recap:not([hidden]),#info:not([hidden]),#gal:not([hidden]),#edit:not([hidden]),#msb:not([hidden]),#msf:not([hidden]),#mscat:not([hidden]),#msask:not([hidden])")) return;
    ls.set("bali.ms.asked", 1); openAccount(true);
  }

  // ---------- bill sheet ----------
  async function openPhotos(r) { // the picture on a row: photos of the food or place; the rest of the row opens the bill
    if (!window.APP || !APP.showBillPhotos) return openBill(r.id);
    const info = { id: r.id, merchant: r.merchant, date: r.date, own: r.pic && thumbs[r.id] ? thumbs[r.id].data : null };
    APP.showBillPhotos(info); // the place is known at once; dishes and a newer own photo follow
    const [j, p] = await Promise.all([api({ api: "get", id: r.id }), r.pic && !(thumbs[r.id] && thumbs[r.id].v === r.pic) ? api({ api: "billPic", id: r.id }) : null]);
    if (p && p.ok) info.own = p.result.data;
    if (j.ok) info.items = j.result.items;
    if ((j.ok || p && p.ok) && APP.billShown(r.id)) APP.showBillPhotos(info);
  }
  async function openBill(id) {
    openId = id; bill = null; photoData = null; photoEl = null; delAsk = false; picAsk = false; pctAsk = false; payAsk = false; const m = document.getElementById("msb"); m.hidden = false; drawBill();
    const j = await api({ api: "get", id }); if (openId !== id) return;
    if (j.ok) { bill = j.result; drawBill(); loadPhoto(id); } else if (!onAuth(j)) msg(j.error);
  }
  async function loadPhoto(id) { // the original receipt, shown under the bill's name
    if (!bill.photo) return; if (!photos[id]) { const j = await api({ api: "photo", id }); if (j.ok) photos[id] = j.result.data; }
    if (openId === id && photos[id] && bill) { photoData = photos[id]; drawBill(); }
  }
  const photos = {}; // for this visit only
  function closeBill() { document.getElementById("msb").hidden = true; openId = null; bill = null; }
  function drawBill() {
    const inn = document.querySelector("#msb .in"), top = inn.scrollTop; inn.replaceChildren();
    inn.append(h("div", { class: "gh" }, h("b", { text: bill ? bill.merchant : "Loading…" }), h("button", { class: "gx btn", "aria-label": "Close", onclick: closeBill, text: "×" })));
    if (!bill) return;
    const me = auth.me, c = bill.calc, admin = me === 0 && LIVE;
    const who = tickFor == null ? me : tickFor;
    if (pend.length) inn.append(h("p", { class: "mssaving", text: "Saving…" }));
    inn.append(h("p", { class: "msnote", text: (bill.date || "") + " · paid by " + nm(bill.payer) + " · " + rp(bill.total) }));
    const owner = me === 0 || bill.by === me;
    inn.append(h("div", { class: "msact" },
      bill.photo ? h("button", { class: "msp", onclick: showPhoto, text: photoData ? "Hide photo" : "Show photo" }) : null,
      owner ? h("button", { class: "msp", onclick: () => openEdit(), text: "Edit" }) : null,
      owner ? h("button", { class: "msp", onclick: () => { payAsk = !payAsk; drawBill(); }, text: "Change payer" }) : null,
      h("button", { class: "msp", disabled: picBusy, onclick: () => { picAsk = !picAsk; picFor = bill.id; drawBill(); }, text: picBusy ? "Saving photo…" : "Change photo" }),
      owner ? h("button", { class: "msp" + (bill.pct ? " on" : ""), onclick: () => { pctAsk = !pctAsk; drawBill(); }, text: "Split by %" }) : null,
      owner ? h("button", { class: "msp del", onclick: () => { delAsk = true; drawBill(); }, text: "Delete" }) : null));
    if (picAsk && !picBusy) inn.append(h("div", { class: "msact mspic" }, thumb(bill),
      h("label", { class: "msp", for: "msbcam" }, "Take photo"), h("label", { class: "msp", for: "msbgal" }, "Choose from gallery"),
      bill.pic ? h("button", { class: "msp", onclick: () => savePic(bill.id, ""), text: "Use Mr. Split" }) : null));
    if (payAsk) {
      const id = bill.id, save = async (b, payer) => {
        if (payer === bill.payer) { payAsk = false; return drawBill(); }
        b.disabled = true; busy++; seq++; const j = await api({ api: "edit", id, payer }); busy--; b.disabled = false;
        if (j.ok) { if (openId === id) { bill = j.result; payAsk = false; drawBill(); } refresh(true); } else if (!onAuth(j)) msg(j.net ? "No connection. Nothing saved." : j.error);
      };
      inn.append(h("div", { class: "msfor" }, h("span", { text: "Paid by" }), [0, 1, 2].map(i => h("button", { class: "msp" + (bill.payer === i ? " on" : ""), onclick: e => save(e.currentTarget, i), text: nm(i) }))));
    }
    if (delAsk) inn.append(h("div", { class: "msconf" }, h("p", { text: "Hapus bill ini untuk semua orang? Tidak bisa dibatalkan." }),
      h("button", { class: "btn big del", onclick: removeBill, text: "Yes, delete" }), h("button", { class: "btn", onclick: () => { delAsk = false; drawBill(); }, text: "Cancel" })));
    if (pctAsk) {
      const pc = pctBox(() => bill.total, bill.pct), id = bill.id;
      const save = async (b, pct) => {
        if (pct === undefined) return; b.disabled = true; busy++; seq++; const j = await api({ api: "pct", id, pct }); busy--; b.disabled = false;
        if (j.ok) { if (openId === id) { bill = j.result; pctAsk = false; drawBill(); } refresh(true); } else if (!onAuth(j)) msg(j.net ? "No connection. Nothing saved." : j.error);
      };
      inn.append(h("div", { class: "mspctw" }, pc.box, h("button", { class: "btn big", onclick: e => save(e.currentTarget, pc.value() || undefined), text: "Save split" }),
        bill.pct ? h("button", { class: "btn", onclick: e => save(e.currentTarget, null), text: "Pick items instead" }) : null));
    }
    if (photoData) inn.append(photoEl = photoEl || h("img", { class: "msphoto", alt: "Receipt photo", src: "data:image/jpeg;base64," + photoData, onclick: e => e.currentTarget.classList.toggle("full") }));
    if (bill.subtotal && Math.abs(bill.subtotal - c.base) > 1) inn.append(h("p", { class: "unc", text: "Item prices add up to " + rp(c.base) + ", the receipt says " + rp(bill.subtotal) + ". Check the photo." }));
    if (bill.pct) inn.append(h("p", { class: "msnote", text: "Split by percent: " + pctText(bill.pct) + ". Items are not picked one by one." }));
    else if (admin || !LIVE) inn.append(h("div", { class: "msfor" }, h("span", { text: "Tick for" }), [0, 1, 2].map(i => h("button", { class: "msp" + (who === i ? " on" : ""), onclick: () => { tickFor = i; drawBill(); }, text: nm(i) }))));
    if (!bill.pct) inn.append(h("p", { class: "msnote", text: "Tap your items. Two people on one item split it equally." }));
    // filled in from the food pre-order: shown here only, nothing is sent until Save or a tap
    const sug = !bill.pct && !bill.calc.final && window.APP && APP.suggest ? APP.suggest(bill) : null, no = new Set(ls.get(K.nosug) || []);
    const hint = (ii, ui) => { const u = bill.items[ii].units[ui]; return !sug || u.all ? [] : (sug.by[ii + "." + ui] || []).filter(p => !u.who.includes(p) && !(p === 3 && u.who.length) && !no.has([bill.id, ii, ui, p].join("."))); };
    const todo = [];
    bill.items.forEach((it, ii) => it.units.forEach((u, ui) => { const s = hint(ii, ui), op = { id: bill.id, item: ii, unit: ui, name: it.name, on: true }; if (s.includes(3)) todo.push({ api: "splitAll", ...op }); else if (s.includes(who)) todo.push({ api: "tick", ...op, ...(who !== me ? { person: who } : {}) }); }));
    if (sug && (sug.hit || sug.missing.length)) inn.append(h("div", { class: "mssug" },
      h("p", { text: "Matched to the food pre-order at " + sug.name + ". Suggestions are not saved until you tap Save. Tap a suggested item to remove it." }),
      todo.length ? h("button", { class: "btn big", onclick: () => todo.forEach(sendTick), text: (todo.some(o => o.api === "splitAll") ? "Save picks" : who === me ? "Save my picks" : "Save picks for " + nm(who)) + " (" + todo.length + ")" }) : null,
      sug.missing.length ? h("p", { class: "unc", text: "Pre-ordered but not on this receipt: " + sug.missing.map(x => x.n + " ×" + x.q).join(", ") }) : null));
    bill.items.forEach((it, ii) => {
      const row = h("div", { class: "msit" }, h("div", { class: "msith" }, h("b", { text: it.name + (it.qty > 1 ? " ×" + it.qty : "") }), h("span", { text: it.price > 0 ? rp(it.price) : rp(it.price) + " (discount)" })));
      if (sug && sug.hit && sug.unknown[ii]) row.append(h("em", { class: "msnopre", text: "Not in the pre-order" }));
      if (it.price > 0 && !bill.pct) row.append(h("div", { class: "msus" }, it.units.map((u, ui) => {
        const mine = u.who.includes(who), s = hint(ii, ui), pm = s.includes(3), asked = pm || s.includes(who); // 3: Papa Mama, saved as Split by 3
        const label = (u.all ? "All 3" : u.who.length ? u.who.map(nm).join(" + ") : s.length ? "" : "Not picked") + (s.length ? (u.who.length ? " · " : "") + "Suggested: " + s.map(p => p === 3 ? "Papa Mama, split by 3" : nm(p)).join(" + ") : "");
        const forget = () => ls.set(K.nosug, [...no, [bill.id, ii, ui, pm ? 3 : who].join(".")].slice(-300));
        return h("div", { class: "msu" },
          h("button", { class: "mst" + (mine ? " on" : "") + (u.all || u.who.length ? " got" : "") + (asked ? " sug" : !u.all && !u.who.length ? " open" : ""), disabled: u.all ? true : null, "aria-pressed": mine ? "true" : "false", onclick: () => { if (asked) { forget(); return drawBill(); } if (mine) forget(); sendTick({ api: "tick", id: bill.id, item: ii, unit: ui, name: it.name, on: !mine, ...(who !== me ? { person: who } : {}) }); } },
            u.all || u.who.length ? "✓ " : "", it.units.length > 1 ? (ui + 1) + ". " : "", label),
          h("button", { class: "ms3" + (u.all ? " on" : pm ? " sug" : ""), "aria-pressed": u.all ? "true" : "false", onclick: () => sendTick({ api: "splitAll", id: bill.id, item: ii, unit: ui, name: it.name, on: !u.all }), text: "Split by 3" }));
      })));
      inn.append(row);
    });
    const extra = c.total - c.base;
    inn.append(h("div", { class: "rows msfoot" },
      extra ? h("div", null, h("span", { text: "Tax, service, discount" }), h("b", { text: rp(extra) })) : null,
      [0, 1, 2].map(i => h("div", null, h("span", { text: nm(i) + (bill.pct ? " " + String(bill.pct[i]).replace(".", ",") + "%" : "") }), h("b", { text: rp(c.shares[i]) }))),
      h("div", null, h("span", { text: c.final ? "Status" : "Not picked yet" }), h("b", { class: c.final ? "pos" : "", text: c.final ? bill.pct ? "Done, split by percent" : "Done, everything is picked" : c.open + " · " + rp(c.openAmount) }))));
    inn.scrollTop = top; drawn = sig(bill);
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
    if (photoData) { photoData = photoEl = null; return drawBill(); }
    const id = bill.id, j = photos[id] ? { ok: true, result: { data: photos[id] } } : await api({ api: "photo", id });
    if (j.ok) { photos[id] = photoData = j.result.data; drawBill(); } else if (!onAuth(j)) msg(j.error);
  }
  async function removeBill() {
    const id = bill.id; busy++; const j = await api({ api: "remove", id }); busy--;
    if (j.ok || /not found/i.test(j.error || "")) { closeBill(); msg("Bill deleted."); refresh(true); return; }
    if (!onAuth(j)) msg(j.net ? "No connection. The bill was not deleted." : j.error);
  }

  // ---------- a custom photo per bill, in place of the Mr. Split face ----------
  // The list carries only r.pic, which changes with the photo. The image itself is kept on the phone.
  const thumbs = {}, loading = {};
  let picAsk = false, picBusy = false;
  function thumb(r) {
    if (!r.pic) return face();
    const t = thumbs[r.id];
    if (!t || t.v !== r.pic) loadThumb(r.id, r.pic);
    return t ? h("img", { class: "rf", alt: "", src: "data:image/jpeg;base64," + t.data }) : face(); // an older copy is better than none
  }
  async function picStore(mode, f) { // the same phone database as the place photos, so signing out clears both
    try {
      const d = await new Promise((res, rej) => { const q = indexedDB.open("bali-pics", 1); q.onupgradeneeded = () => q.result.createObjectStore("p"); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      return await new Promise((res, rej) => { const q = f(d.transaction("p", mode).objectStore("p")); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    } catch (e) { return null; }
  }
  const keepThumb = (id, t) => { thumbs[id] = t; picStore("readwrite", s => s.put(t, "bill:" + id)); };
  async function loadThumb(id, v) {
    if (loading[id]) return; loading[id] = true;
    const had = thumbs[id], kept = had || await picStore("readonly", s => s.get("bill:" + id));
    if (kept) thumbs[id] = kept;
    if (!kept || kept.v !== v) { const j = await api({ api: "billPic", id }); if (j.ok) keepThumb(id, { v: j.result.pic, data: j.result.data }); }
    delete loading[id];
    if (thumbs[id] !== had) { render(); if (openId === id && bill) drawBill(); } // nothing new: no redraw, or it would ask again at once
  }
  function square(file) { // centred square, small
    return new Promise((res, rej) => {
      const img = new Image(), u = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(u); const side = Math.min(img.width, img.height), c = document.createElement("canvas"); c.width = c.height = 240;
        const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, 240, 240); x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 240, 240);
        res(c.toDataURL("image/jpeg", 0.8).split(",")[1]); };
      img.onerror = () => { URL.revokeObjectURL(u); rej(); }; img.src = u;
    });
  }
  // the file inputs live outside the bill window, which is redrawn while the camera is open
  let picFor = null;
  async function pickedPic(e) {
    const input = e.target, f0 = input.files[0], id = picFor; if (!f0 || !id) return;
    let data; try { data = await square(f0); } catch (x) { input.value = ""; return msg("Could not use this photo. Try another one."); }
    input.value = ""; savePic(id, data);
  }
  async function savePic(id, data) { // "" goes back to Mr. Split
    if (picBusy) return;
    picBusy = true; picAsk = false; busy++; seq++; if (openId === id && bill) drawBill();
    const j = navigator.onLine === false ? { ok: false, net: true } : await api({ api: "putBillPic", id, data });
    picBusy = false; busy--;
    if (j.ok) {
      const v = j.result.pic || undefined, r = L.receipts.find(x => x.id === id);
      if (v) keepThumb(id, { v, data }); else { delete thumbs[id]; picStore("readwrite", s => s.delete("bill:" + id)); }
      if (r) r.pic = v; if (bill && bill.id === id) bill.pic = v;
      setList(L); render(); msg(v ? "Photo changed." : "Back to Mr. Split.");
    } else if (onAuth(j)) return closeBill();
    else msg(j.net ? "No connection. The photo was not changed." : j.error);
    if (openId === id && bill) drawBill();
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
    const cat = L.transfers && b0.category ? h("select", { "aria-label": "Category" }, CATS.map(c => h("option", { text: c, selected: c === b0.category }))) : null;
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
      const body = { api: "edit", id: bill.id }; if (name.value.trim() !== bill.merchant) body.merchant = name.value.trim(); if (payer !== bill.payer) body.payer = payer; if (cat && cat.value !== bill.category) body.category = cat.value;
      const t = num(tot.value); if (admin && t !== bill.total) body.total = t;
      if (Object.keys(body).length === 2) { go.disabled = false; f.hidden = true; return; }
      const j = await api(body); go.disabled = false;
      if (j.ok) { done(j.result); f.hidden = true; } else if (!onAuth(j)) show(j.net ? "No connection. Nothing saved." : j.error);
    } }, h("h3", { text: "Edit bill" }), h("label", null, "Name", name), cat ? h("label", null, "Category", cat) : null, pay, admin ? h("label", null, "Total on receipt (Rp)", tot) : null, err, go,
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
      if (j.ok) { auth = j.result; ls.set(K.auth, auth); inp.value = ""; f.hidden = true; refresh(true); sendScans(); }
      else { err.textContent = j.error; err.hidden = false; }
    } }, h("h3", { text: "Access code" }), h("p", { class: "msnote", text: "Sekali saja di HP ini. Kodenya tidak disimpan." }), inp, err, go, h("button", { class: "btn", type: "button", onclick: () => f.hidden = true, text: "Cancel" })));
    f.hidden = false; inp.focus();
  }

  // ---------- split by percent: type yours, empty fields share what is left ----------
  function pctBox(total, init) {
    const box = h("div", { class: "mspct" });
    const f = [0, 1, 2].map(i => h("input", { type: "text", inputmode: "decimal", maxlength: "5", "aria-label": nm(i) + " percent", value: init ? String(init[i]).replace(".", ",") : "", oninput: () => draw() }));
    const amt = f.map(() => h("small")), note = h("p", { class: "msnote" });
    const typed = () => f.map(e => e.value.trim() === "" ? null : +e.value.trim().replace(",", "."));
    function value() { // three percents that add up to 100, or null
      const v = typed(), empty = v.filter(x => x === null).length, sum = v.reduce((a, x) => a + (x || 0), 0), left = Math.round((100 - sum) * 100) / 100;
      if (v.some(x => x !== null && !(x >= 0 && x <= 100)) || left < 0 || (!empty && left)) return null;
      let e = empty, rest = left; // the last empty field takes the rounding
      return v.map(x => { if (x !== null) return Math.round(x * 100) / 100; const y = e === 1 ? Math.round(rest * 100) / 100 : Math.round(left / empty * 100) / 100; e--; rest -= y; return y; });
    }
    function draw() {
      const v = value(), t = total(), sum = typed().reduce((a, x) => a + (x || 0), 0);
      f.forEach((e, i) => { e.placeholder = v ? String(v[i]).replace(".", ",") : "0"; amt[i].textContent = v && t ? rp(Math.round(t * v[i] / 100)) : ""; });
      note.className = v ? "msnote" : "unc"; note.textContent = v ? "Type one or more. Empty fields share what is left." : isNaN(sum) ? "Numbers only, for example 20 or 12,5." : "Must add up to 100%. Now " + String(Math.round(sum * 100) / 100).replace(".", ",") + "%.";
    }
    box.append(...f.map((e, i) => h("label", null, h("span", { text: nm(i) }), h("span", { class: "mspcti" }, e, "%"), amt[i])), note);
    draw();
    return { box, value, draw };
  }
  const pctText = p => p.map((v, i) => v ? nm(i) + " " + String(v).replace(".", ",") + "%" : "").filter(Boolean).join(", ");

  // ---------- Add expenses ----------
  function openManual() {
    if (LIVE && !auth) return openLogin();
    const f = document.getElementById("msf"), inn = f.querySelector(".in"); inn.replaceChildren();
    const job = jobId();
    const name = h("input", { type: "text", maxlength: "60", "aria-label": "Name", placeholder: "Parkir, bensin, tiket…" });
    const amt = money(h("input", { type: "text", inputmode: "numeric", "aria-label": "Amount", placeholder: "30.000" }));
    const cat = h("select", { "aria-label": "Category" }, CATS.map(c => h("option", { text: c })));
    let payer = auth.me; const who = new Set([0, 1, 2]);
    const pay = h("div", { class: "msfor" }); const shr = h("div", { class: "msfor" });
    const drawP = () => { pay.replaceChildren(h("span", { text: "Paid by" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (payer === i ? " on" : ""), onclick: () => { payer = i; drawP(); }, text: nm(i) }))); shr.replaceChildren(h("span", { text: "Shared by" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (who.has(i) ? " on" : ""), "aria-pressed": who.has(i) ? "true" : "false", onclick: () => { who.has(i) ? who.delete(i) : who.add(i); drawP(); }, text: nm(i) }))); };
    drawP();
    let byPct = false; const pc = pctBox(() => num(amt.value)), mode = h("div", { class: "msfor" });
    amt.addEventListener("input", () => pc.draw());
    const drawM = () => { mode.replaceChildren(h("span", { text: "Split" }), ...["Equally", "By %"].map((t, i) => h("button", { type: "button", class: "msp" + (byPct === !!i ? " on" : ""), "aria-pressed": byPct === !!i ? "true" : "false", onclick: () => { byPct = !!i; drawM(); }, text: t }))); shr.hidden = byPct; pc.box.hidden = !byPct; };
    drawM();
    let image = null, reading = false; const ph = h("div", { class: "msact mspic" });
    const pickPh = async e => { const f0 = e.target.files[0]; e.target.value = ""; if (!f0) return; reading = true; drawPh(); try { image = await shrink(f0); } catch (x) { msg("Photo is too big or broken. Try another photo."); } reading = false; drawPh(); };
    const cam = h("input", { type: "file", accept: "image/*", capture: "environment", class: "msfile", id: "msmcam", "aria-label": "Take receipt photo", onchange: pickPh }), gal = h("input", { type: "file", accept: "image/*", class: "msfile", id: "msmgal", "aria-label": "Choose receipt photo", onchange: pickPh });
    const drawPh = () => ph.replaceChildren(...(reading ? [h("span", { class: "msnote", text: "Preparing photo…" })] : [image ? h("img", { class: "rf", alt: "Receipt photo", src: "data:image/jpeg;base64," + image }) : null, h("label", { class: "msp", for: "msmcam" }, "Take photo"), h("label", { class: "msp", for: "msmgal" }, "Choose from gallery"), image ? h("button", { type: "button", class: "msp del", onclick: () => { image = null; drawPh(); }, text: "Remove" }) : null].filter(Boolean)));
    drawPh();
    const err = h("p", { class: "unc", hidden: true }); const go = h("button", { class: "btn big", type: "submit", text: "Save" });
    inn.append(h("form", { onsubmit: async e => {
      e.preventDefault(); const pct = byPct ? pc.value() : null; if (byPct && !pct || reading) return; go.disabled = true; go.textContent = "Saving…"; err.hidden = true;
      const j = await api({ api: "manual", job, name: name.value.trim(), amount: num(amt.value), category: cat.value, payer, ...(pct ? { pct, who: [0, 1, 2].filter(i => pct[i]) } : { who: [...who].sort() }), ...(image ? { image } : {}) }, image ? 90000 : undefined); go.disabled = false; go.textContent = "Save";
      if (j.ok) { f.hidden = true; refresh(true); } else if (!onAuth(j)) { err.textContent = j.error; err.hidden = false; }
    } }, h("h3", { text: "Add expenses" }), h("label", null, "Name", name), h("label", null, "Amount (Rp)", amt), h("label", null, "Category", cat), pay, mode, shr, pc.box, h("div", null, h("span", { class: "msnote", text: "Receipt photo (optional)" }), cam, gal, ph), err, go, h("button", { class: "btn", type: "button", onclick: () => f.hidden = true, text: "Cancel" })));
    f.hidden = false;
  }

  // ---------- Scan ----------
  function scanSheet() { return document.querySelector("#sheet .in"); }
  function openScan() {
    const s = document.getElementById("sheet"); s.hidden = false;
    const inn = scanSheet(); inn.replaceChildren();
    const close = h("button", { class: "btn", id: "close", type: "button", text: "Close" });
    if (LIVE && !auth) { inn.append(h("h3", { text: "Scan receipt" }), h("p", { text: "Masukkan kode akses dulu." }), h("button", { class: "btn big", onclick: () => { s.hidden = true; openLogin(); }, text: "Enter access code" }), close); return; }
    let payer = auth.me; const pay = h("div", { class: "msfor" });
    const drawP = () => pay.replaceChildren(h("span", { text: "Who paid?" }), ...[0, 1, 2].map(i => h("button", { type: "button", class: "msp" + (payer === i ? " on" : ""), onclick: () => { payer = i; drawP(); }, text: nm(i) })));
    drawP();
    const picked = async e => {
      const file = e.target, f0 = file.files[0]; if (!f0) return; status("Saving photo…");
      let image; try { image = await shrink(f0); } catch (e) { file.value = ""; return status("Photo is too big or broken. Try another photo."); }
      const kept = await addScan({ job: jobId(), payer, image, at: Date.now() });
      s.hidden = true; msg(!kept ? "Phone storage is full. Keep the app open until the receipt is sent." : navigator.onLine === false ? "Receipt saved. It will be read when there is signal." : "Receipt saved. Reading it in the background.");
    };
    const file = h("input", { type: "file", accept: "image/*", capture: "environment", class: "msfile", id: "msfile", onchange: picked });
    const gal = h("input", { type: "file", accept: "image/*", class: "msfile", id: "msgal", onchange: picked });
    inn.append(h("h3", { text: "Scan receipt" }), !LIVE ? h("p", { class: "msnote", text: "Mode contoh: foto tidak dikirim ke mana pun, hasilnya bill contoh." }) : null, pay,
      h("label", { class: "btn big", for: "msfile" }, "Take photo"), file, h("label", { class: "btn", for: "msgal" }, "Choose from gallery"), gal, h("p", { class: "msnote", id: "msst" }), close);
  }
  function status(t) { const e = document.getElementById("msst"); if (e) e.textContent = t; }

  // ---------- receipts waiting to be read ----------
  // The photo is stored on the phone first and sent afterwards, so nobody waits for the reading.
  // The same job id goes with every retry, so a repeat never makes a second bill.
  let scans = [], sending = null, dbp = null;
  function db() {
    return dbp = dbp || new Promise((res, rej) => { const r = indexedDB.open("bali-scans", 1); r.onupgradeneeded = () => r.result.createObjectStore("q", { keyPath: "job" }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  async function store(mode, fn) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction("q", mode), r = fn(t.objectStore("q")); t.oncomplete = () => res(r.result); t.onerror = t.onabort = () => rej(t.error); }); }
  async function addScan(p) {
    let kept = true; try { await store("readwrite", q => q.put(p)); } catch (e) { kept = false; }
    scans.push(p); render(); sendScans(); return kept;
  }
  async function dropScan(p) { scans = scans.filter(x => x !== p); render(); try { await store("readwrite", q => q.delete(p.job)); } catch (e) {} }
  async function loadScans() {
    try { const old = await store("readonly", q => q.getAll()); scans = old.filter(x => !scans.some(y => y.job === x.job)).concat(scans).sort((a, b) => a.at - b.at); } catch (e) {}
    const p = ls.get(K.pend); // a photo left by the earlier version
    if (p && p.job) { p.at = p.at || Date.now(); if (scans.some(x => x.job === p.job) || await addScan(p)) ls.del(K.pend); }
    if (scans.length) render(); sendScans();
  }
  async function sendScans() {
    if (sending || (LIVE && !auth)) return;
    let p, polls = 0;
    while ((p = scans.find(x => !x.error))) {
      if (LIVE && navigator.onLine === false) break;
      sending = p.job; render();
      const j = await api({ api: "scan", job: p.job, payer: p.payer, image: p.image }, 120000);
      if (j.ok && j.result && j.result.id) { await dropScan(p); msg(j.result.merchant + " is ready. Pick your items in Expenses."); polls = 0; refresh(true); continue; }
      if (j.ok && j.result && j.result.pending) { if (++polls > 20) break; await new Promise(r => setTimeout(r, 5000)); continue; }
      if (onAuth(j) || j.net) break; // kept on the phone, sent again later
      p.error = j.error || "Could not read the receipt."; polls = 0;
      try { await store("readwrite", q => q.put(p)); } catch (e) {}
      msg("One receipt could not be read. See Expenses.");
    }
    sending = null; render();
  }
  function queueList() {
    if (!scans.length) return null;
    return h("ul", { class: "recent msq" }, scans.map(p => {
      const on = sending === p.job, t = new Date(p.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
      return h("li", null, h("img", { class: "msqi", alt: "", src: "data:image/jpeg;base64," + p.image }),
        h("div", null, h("b", { text: "Receipt " + t }), h("span", { text: "paid by " + nm(p.payer) }), h("em", { text: p.error || (on ? "Reading…" : navigator.onLine === false ? "Saved, waiting for signal" : "Saved, waiting to be read") }),
          p.error ? h("div", { class: "msact" }, h("button", { class: "msp", text: "Try again", onclick: () => { delete p.error; store("readwrite", q => q.put(p)).catch(() => {}); render(); sendScans(); } }),
            h("button", { class: "msp del", text: p.ask ? "Tap again to discard" : "Discard", onclick: () => { if (!p.ask) { p.ask = true; render(); return; } dropScan(p); } })) : null));
    }));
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
  document.body.append(h("input", { type: "file", accept: "image/*", capture: "environment", class: "msfile", id: "msbcam", onchange: pickedPic }),
    h("input", { type: "file", accept: "image/*", class: "msfile", id: "msbgal", onchange: pickedPic }));
  document.body.append(h("div", { id: "msb", hidden: true, onclick: e => e.target.id === "msb" && closeBill() }, h("div", { class: "in", role: "dialog", "aria-label": "Bill" })),
    h("div", { id: "mscat", hidden: true, onclick: e => { if (e.target.id === "mscat") e.target.hidden = true; } }, h("div", { class: "in", role: "dialog", "aria-label": "Group total" })),
    h("div", { id: "msask", hidden: true }, h("div", { class: "in", role: "alertdialog", "aria-modal": "true", "aria-label": "Confirm payment" })),
    h("div", { id: "msf", hidden: true }, h("div", { class: "in", role: "dialog", "aria-label": "Form" })),
    h("div", { id: "mstoast", role: "status", hidden: true }));
  document.addEventListener("keydown", e => { if (e.key === "Escape") { const a = document.getElementById("msask"); if (!a.hidden) { if (!a.querySelector(".btn").disabled) a.hidden = true; return; } closeBill(); document.getElementById("msf").hidden = document.getElementById("mscat").hidden = true; } });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { refresh(); sendScans(); } });
  addEventListener("online", sendScans); addEventListener("offline", () => scans.length && render());
  setInterval(() => { if (!document.hidden) sendScans(); }, 20000);
  setInterval(() => { if (!document.getElementById("p-exp").hidden || openId) refresh(); }, 15000);
  window.MS = { openScan, busy: () => !!sending, render: () => { render(); refresh(true); }, live: LIVE };
  render(); refresh(true); loadScans();
})();
