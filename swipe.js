// Swipe down closes any window that slides up from the bottom. The Close buttons keep working.
(function () {
  const CLOSE = { sheet: "#close", info: ".ix", gal: ".gx", edit: "#f-cancel", pick: ".px", recap: ".rx", msb: ".gx", mscat: ".gx", msf: null };
  const $ = id => document.getElementById(id);
  let d = null; // the drag in progress
  const dirty = {}, asked = {};
  function toast(t) { const e = $("mstoast"); if (!e) return; e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => e.hidden = true, 4000); }
  function win(t) { const w = t.closest && t.closest(Object.keys(CLOSE).map(k => "#" + k).join(",")); return w && !w.hidden ? w : null; }
  const canClose = w => w.id === "msf" || !!w.querySelector(CLOSE[w.id]); // no Close button while a receipt is being sent
  function reset(w, n) { n.style.transition = n.style.transform = ""; }
  function back(w, n) { n.style.transition = "transform .2s ease-out"; n.style.transform = ""; setTimeout(() => { if (!d || d.n !== n) n.style.transition = ""; }, 220); }
  function shut(w, n) {
    if (document.activeElement && w.contains(document.activeElement)) document.activeElement.blur();
    n.style.transition = "transform .18s ease-in"; n.style.transform = "translateY(105%)";
    setTimeout(() => { if (w.id === "msf") w.hidden = true; else { const b = w.querySelector(CLOSE[w.id]); if (b) b.click(); } reset(w, n); }, 180);
  }
  document.addEventListener("touchstart", e => {
    d = null; if (e.touches.length !== 1) return;
    const w = win(e.target), n = w && w.querySelector(".in");
    if (!n || !n.contains(e.target) || n.scrollTop > 0 || e.target.closest("input:not([type=checkbox]),select,textarea")) return;
    const t = e.touches[0]; d = { w, n, x: t.clientX, y: t.clientY, at: Date.now(), dy: 0, on: false, py: t.clientY, pt: e.timeStamp, v: 0 };
  }, { passive: true });
  document.addEventListener("touchmove", e => {
    if (!d) return;
    if (e.touches.length !== 1) { if (d.on) back(d.w, d.n); d = null; return; }
    const t = e.touches[0], dx = t.clientX - d.x, dy = t.clientY - d.y;
    if (!d.on) {
      if (Math.abs(dx) < 4 && Math.abs(dy) < 4) return;
      if (dy <= 0 || Math.abs(dx) > dy) { d = null; return; } // scrolling up the list or moving sideways
      d.on = true; d.n.style.transition = "none";
    }
    if (e.cancelable) e.preventDefault();
    // The first move has to be claimed at once, so a finger that dips a little and then swipes up lands here too.
    // The browser will not take that gesture back, so scroll the window by hand, or it cannot be scrolled at all.
    d.n.scrollTop = Math.max(0, -dy);
    d.v = (d.py - t.clientY) / Math.max(1, e.timeStamp - d.pt); d.py = t.clientY; d.pt = e.timeStamp;
    d.dy = Math.max(0, dy); d.n.style.transform = "translateY(" + (canClose(d.w) ? d.dy : d.dy / 5) + "px)";
  }, { passive: false });
  function end(e) {
    const g = d; d = null; if (!g || !g.on) return;
    if (g.n.scrollTop > 0 && g.v > 0.3 && e.type === "touchend") g.n.scrollBy({ top: g.v * 250, behavior: "smooth" }); // keep gliding, as a normal flick does
    const fast = g.dy > 40 && g.dy / Math.max(1, Date.now() - g.at) > 0.5;
    if (e.type === "touchcancel" || !canClose(g.w) || !(fast || g.dy > Math.min(140, g.n.offsetHeight * 0.35 || 140))) return back(g.w, g.n);
    const id = g.w.id;
    if (dirty[id] && !asked[id]) { asked[id] = true; back(g.w, g.n); toast("Not saved yet. Swipe down again to discard."); return; }
    shut(g.w, g.n);
  }
  document.addEventListener("touchend", end); document.addEventListener("touchcancel", end);
  // typed text in a form: the first swipe only warns
  document.addEventListener("input", e => { const w = win(e.target); if (w && (w.id === "edit" || w.id === "msf") && e.target.id !== "msc-code") { dirty[w.id] = true; asked[w.id] = false; } });
  new MutationObserver(L => L.forEach(m => { if (m.target.id in CLOSE && m.target.hidden) dirty[m.target.id] = asked[m.target.id] = false; })).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
})();
