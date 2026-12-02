(() => {
  // ---------- Réglages ----------
  const MIN_W = 0.2, MAX_W = 5, OK_F = 0.5, PASS_F = 1.6, RECOVER = 0.15, HIST_MAX = 300;
  const COLORS = ["#FF6B4A","#22B8A7","#FFC93C","#6C5CE7","#FF8FB1","#4EA8F5","#9BD36A","#F59E4E"];

  const $ = s => document.querySelector(s);
  const clone = o => JSON.parse(JSON.stringify(o));
  const emptyState = () => ({ students: [], history: [], undo: null });
  const uid = () => Math.random().toString(36).slice(2, 10);

  const STORAGE_KEY = "roue-promo:state";

  let state = emptyState();
  let pending = null, spinning = false;
  let sound = true;
  try { sound = localStorage.getItem("roue-sound") !== "off"; } catch (e) {}

  // ---------- Données ----------
  function normalize(s) {
    s = s && typeof s === "object" ? s : {};
    const out = { students: [], history: [], undo: s.undo || null };
    (Array.isArray(s.students) ? s.students : []).forEach(x => {
      if (!x || typeof x.name !== "string") return;
      out.students.push({
        id: String(x.id || uid()), name: x.name.slice(0, 60),
        weight: clampW(Number(x.weight) || 1), present: x.present !== false,
        ok: Number(x.ok) || 0, pass: Number(x.pass) || 0
      });
    });
    (Array.isArray(s.history) ? s.history : []).forEach(h => { if (h && h.sid) out.history.push(h); });
    return out;
  }
  const clampW = w => Math.min(MAX_W, Math.max(MIN_W, Math.round(w * 1000) / 1000));

  // ---------- Stockage ----------
  // Tout le stockage passe par ces deux fonctions : pour héberger avec un
  // serveur plus tard, il suffira de les remplacer par des appels fetch().
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalize(JSON.parse(raw)) : emptyState();
    } catch (e) {
      return emptyState();
    }
  }

  function saveState(s) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
      setSync("ok");
    } catch (e) {
      setSync("err");
      toast("Impossible d'enregistrer dans ce navigateur (navigation privée ?).");
    }
  }

  function commit(next) {
    state = next;
    render();
    saveState(state);
  }

  function setSync(kind) {
    const el = $("#sync"), dot = el.querySelector(".dot"), txt = el.querySelector("span:last-child");
    const map = {
      ok: ["ok", "Enregistré sur ce navigateur"],
      err: ["err", "Non enregistré"]
    };
    const [c, t] = map[kind] || map.ok;
    dot.className = "dot " + c; txt.textContent = t;
  }

  // ---------- Export / import ----------
  function exportState() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `roue-promo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function importState(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = normalize(JSON.parse(reader.result));
        if (!data.students.length) throw new Error("vide");
        pending = null;
        data.undo = null;
        commit(data);
        closeModal();
        toast(`Import réussi : ${data.students.length} apprenants, ${data.history.length} tirages.`);
      } catch (e) {
        toast("Fichier invalide : choisis un export de la Roue de la Promo.");
      }
    };
    reader.readAsText(file);
  }

  // ---------- Tirage ----------
  const pool = () => state.students.filter(s => s.present);
  function weightedPick(arr) {
    const total = arr.reduce((a, s) => a + s.weight, 0);
    let r = Math.random() * total;
    for (const s of arr) { r -= s.weight; if (r <= 0) return s; }
    return arr[arr.length - 1];
  }

  function spin() {
    const p = pool();
    if (!p.length || spinning || pending) return;
    unlockAudio();
    spinning = true; render();
    const total = p.reduce((a, s) => a + s.weight, 0);
    const winner = weightedPick(p);
    const items = [];
    const n = 30 + Math.floor(Math.random() * 8);
    for (let i = 0; i < n; i++) items.push(p[Math.floor(Math.random() * p.length)].name);
    items.push(winner.name);

    const inner = $("#reelInner");
    inner.style.transition = "none"; inner.style.transform = "translateY(0)";
    inner.innerHTML = "";
    items.forEach(nm => { const d = document.createElement("div"); d.className = "reel-item"; d.textContent = nm; inner.appendChild(d); });
    const H = inner.firstChild.offsetHeight;
    void inner.offsetHeight;
    inner.style.transition = "transform 3.6s cubic-bezier(.12,.72,.16,1)";
    inner.style.transform = `translateY(${-(items.length - 1) * H}px)`;

    let last = 0;
    const tickLoop = () => {
      if (!spinning) return;
      const m = new DOMMatrix(getComputedStyle(inner).transform);
      const idx = Math.floor(-m.m42 / H + 0.5);
      if (idx !== last) { last = idx; tick(); }
      requestAnimationFrame(tickLoop);
    };
    requestAnimationFrame(tickLoop);

    let done = false;
    const finish = () => {
      if (done) return; done = true;
      spinning = false;
      pending = { sid: winner.id, chance: winner.weight / total };
      $("#reelFrame").classList.remove("win"); void $("#reelFrame").offsetWidth; $("#reelFrame").classList.add("win");
      ding();
      render();
    };
    inner.addEventListener("transitionend", finish, { once: true });
    setTimeout(finish, 4000);
  }

  function resolve(outcome) {
    if (!pending) return;
    const s = clone(state);
    const st = s.students.find(x => x.id === pending.sid);
    if (!st) { pending = null; render(); return; }
    s.undo = { students: clone(state.students), hist: state.history.length };
    if (outcome === "ok") { st.weight = clampW(st.weight * OK_F); st.ok++; }
    else { st.weight = clampW(st.weight * PASS_F); st.pass++; }
    s.students.forEach(x => { if (x.id !== st.id && x.weight < 1) x.weight = clampW(x.weight + (1 - x.weight) * RECOVER); });
    s.history.unshift({ t: Date.now(), sid: st.id, name: st.name, outcome });
    s.history = s.history.slice(0, HIST_MAX);
    pending = null;
    commit(s);
    flash(st.id);
    if (outcome === "ok") confetti();
  }

  function markAbsentAndRedraw() {
    if (!pending) return;
    const s = clone(state);
    const st = s.students.find(x => x.id === pending.sid);
    if (st) st.present = false;
    pending = null;
    commit(s);
    setTimeout(spin, 350);
  }

  function undo() {
    if (!state.undo || pending || spinning) return;
    const s = clone(state);
    s.students = s.undo.students;
    s.history = s.history.slice(s.history.length - s.undo.hist);
    s.undo = null;
    commit(s);
    toast("Dernière action annulée.");
  }

  // ---------- Rendu ----------
  function initials(n) { return n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase(); }
  function colorFor(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; }

  function render() {
    const st = state.students;
    const p = pool();
    const total = p.reduce((a, s) => a + s.weight, 0);
    const empty = st.length === 0;

    // stage
    $("#emptyStage").style.display = empty ? "block" : "none";
    $("#drawBtn").style.display = (!empty && !pending) ? "" : "none";
    $("#drawBtn").disabled = spinning || !p.length;
    $("#result").classList.toggle("show", !!pending);
    if (pending) {
      const s = st.find(x => x.id === pending.sid);
      $("#resultText").textContent = s ? `🎉 C'est au tour de ${s.name} ! (${Math.round(pending.chance * 100)} % de chances)` : "";
    }
    $("#allPresentBtn").disabled = st.every(s => s.present);

    // count
    $("#count").textContent = st.length ? `${p.length}/${st.length} présents` : "";

    // list
    const list = $("#list"); list.innerHTML = "";
    if (!st.length) { list.innerHTML = '<p class="muted">Aucun apprenant pour l\'instant.</p>'; }
    const maxW = Math.max(...p.map(s => s.weight), 1);
    [...st].sort((a, c) => (c.present - a.present) || (c.weight - a.weight) || a.name.localeCompare(c.name, "fr"))
      .forEach(s => {
        const row = document.createElement("button");
        row.className = "stu" + (s.present ? "" : " absent");
        row.dataset.id = s.id;
        row.title = s.present ? "Marquer absent·e" : "Marquer présent·e";
        const av = document.createElement("span"); av.className = "avatar"; av.style.background = colorFor(s.id); av.textContent = initials(s.name);
        const who = document.createElement("span"); who.className = "who";
        const nm = document.createElement("div"); nm.className = "name"; nm.textContent = s.name;
        const bar = document.createElement("div"); bar.className = "bar";
        const fill = document.createElement("i"); fill.style.width = s.present ? (s.weight / maxW * 100) + "%" : "0%";
        bar.appendChild(fill); who.append(nm, bar);
        const meta = document.createElement("span"); meta.className = "meta";
        const pct = document.createElement("div"); pct.className = "pct";
        pct.textContent = s.present ? (total ? Math.round(s.weight / total * 1000) / 10 : 0) + " %" : "absent·e";
        const stats = document.createElement("div"); stats.textContent = `✓ ${s.ok} · ↻ ${s.pass}`;
        meta.append(pct, stats);
        row.append(av, who, meta);
        row.addEventListener("click", () => togglePresent(s.id));
        list.appendChild(row);
      });

    // history
    const hist = $("#hist"); hist.innerHTML = "";
    if (!state.history.length) hist.innerHTML = '<li class="muted" style="border-style:dashed">Pas encore de tirage.</li>';
    state.history.slice(0, 40).forEach(h => {
      const li = document.createElement("li");
      const bd = document.createElement("span"); bd.className = "badge " + (h.outcome === "ok" ? "ok" : "pass"); bd.textContent = h.outcome === "ok" ? "✓" : "↻";
      const box = document.createElement("span");
      const cur = st.find(x => x.id === h.sid);
      const n = document.createElement("div"); n.className = "n"; n.textContent = (cur ? cur.name : h.name) + (h.outcome === "ok" ? " a répondu" : " a passé son tour");
      const d = document.createElement("div"); d.className = "d";
      d.textContent = fmtDate(h.t);
      box.append(n, d); li.append(bd, box); hist.appendChild(li);
    });
    $("#undoBtn").disabled = !state.undo || !!pending || spinning;
    $("#soundBtn").textContent = sound ? "🔊" : "🔇";
  }

  function fmtDate(t) {
    const d = new Date(t);
    const today = new Date(); const sameDay = d.toDateString() === today.toDateString();
    const time = d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
    return sameDay ? "Aujourd'hui, " + time : d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }) + ", " + time;
  }

  function flash(id) {
    requestAnimationFrame(() => {
      const el = document.querySelector(`.stu[data-id="${CSS.escape(id)}"]`);
      if (el) { el.classList.add("hl"); setTimeout(() => el.classList.remove("hl"), 1400); }
    });
  }

  function togglePresent(id) {
    if (spinning) return;
    const s = clone(state); const st = s.students.find(x => x.id === id);
    if (!st) return;
    st.present = !st.present;
    if (pending && pending.sid === id && !st.present) pending = null;
    commit(s);
  }

  // ---------- Gestion de la promo ----------
  function openModal() {
    $("#namesInput").value = state.students.map(s => s.name).join("\n");
    $("#modalBg").classList.add("show");
    setTimeout(() => $("#namesInput").focus(), 50);
  }
  function closeModal() { $("#modalBg").classList.remove("show"); resetConfirm(); }

  function saveNames() {
    const lines = $("#namesInput").value.split(/\n/).map(l => l.trim().replace(/\s+/g, " ")).filter(Boolean);
    const seen = new Set(); const s = clone(state); const out = [];
    lines.forEach(l => {
      const key = l.toLocaleLowerCase("fr"); if (seen.has(key)) return; seen.add(key);
      const ex = s.students.find(x => x.name.toLocaleLowerCase("fr") === key);
      out.push(ex || { id: uid(), name: l.slice(0, 60), weight: 1, present: true, ok: 0, pass: 0 });
    });
    s.students = out; s.undo = null;
    if (pending && !out.find(x => x.id === pending.sid)) pending = null;
    commit(s); closeModal(); toast(`${out.length} apprenant${out.length > 1 ? "s" : ""} dans la promo.`);
  }

  const confirmState = {};
  function twoStep(btn, label, action) {
    if (confirmState[btn.id]) { action(); resetConfirm(); return; }
    resetConfirm();
    confirmState[btn.id] = btn.textContent; btn.textContent = label;
  }
  function resetConfirm() {
    Object.keys(confirmState).forEach(id => { $("#" + id).textContent = confirmState[id]; delete confirmState[id]; });
  }

  // ---------- Son ----------
  let ac = null;
  function unlockAudio() { if (!sound) return; try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === "suspended") ac.resume(); } catch (e) { ac = null; } }
  function beep(freq, dur, type, vol) {
    if (!sound || !ac) return;
    try {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = type; o.frequency.value = freq; g.gain.value = vol;
      g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
      o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + dur);
    } catch (e) {}
  }
  const tick = () => beep(900 + Math.random() * 200, 0.04, "square", 0.03);
  const ding = () => { beep(660, 0.25, "triangle", 0.12); setTimeout(() => beep(990, 0.4, "triangle", 0.12), 120); };

  // ---------- Confettis ----------
  const cv = $("#confetti"), cx = cv.getContext("2d"); let parts = [], raf = null;
  function confetti() {
    cv.width = innerWidth; cv.height = innerHeight;
    const r = $("#reelFrame").getBoundingClientRect();
    for (let i = 0; i < 140; i++) parts.push({
      x: r.left + r.width / 2, y: r.top + r.height / 2,
      vx: (Math.random() - .5) * 16, vy: -Math.random() * 14 - 4,
      s: 6 + Math.random() * 7, rot: Math.random() * 6, vr: (Math.random() - .5) * .4,
      c: COLORS[i % COLORS.length], life: 0
    });
    if (!raf) raf = requestAnimationFrame(stepC);
  }
  function stepC() {
    cx.clearRect(0, 0, cv.width, cv.height);
    parts.forEach(p => { p.vy += .45; p.vx *= .99; p.x += p.vx; p.y += p.vy; p.rot += p.vr; p.life++;
      cx.save(); cx.translate(p.x, p.y); cx.rotate(p.rot); cx.fillStyle = p.c; cx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * .6); cx.restore(); });
    parts = parts.filter(p => p.y < cv.height + 40 && p.life < 240);
    raf = parts.length ? requestAnimationFrame(stepC) : (cx.clearRect(0, 0, cv.width, cv.height), null);
  }

  // ---------- Toast ----------
  let tt = null;
  function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("show"), 3200); }

  // ---------- Événements ----------
  $("#drawBtn").addEventListener("click", spin);
  $("#okBtn").addEventListener("click", () => resolve("ok"));
  $("#passBtn").addEventListener("click", () => resolve("pass"));
  $("#absBtn").addEventListener("click", markAbsentAndRedraw);
  $("#cancelBtn").addEventListener("click", () => { pending = null; render(); });
  $("#undoBtn").addEventListener("click", undo);
  $("#manageBtn").addEventListener("click", openModal);
  $("#emptyAdd").addEventListener("click", openModal);
  $("#closeModal").addEventListener("click", closeModal);
  $("#modalBg").addEventListener("click", e => { if (e.target === $("#modalBg")) closeModal(); });
  $("#saveNames").addEventListener("click", saveNames);
  $("#exportBtn").addEventListener("click", exportState);
  $("#importInput").addEventListener("change", e => {
    const file = e.target.files[0];
    if (file) importState(file);
    e.target.value = "";
  });
  $("#resetWeights").addEventListener("click", e => twoStep(e.currentTarget, "Sûr·e ? Clique encore", () => {
    const s = clone(state); s.students.forEach(x => x.weight = 1); s.undo = null; commit(s); toast("Chances remises à égalité.");
  }));
  $("#clearHist").addEventListener("click", e => twoStep(e.currentTarget, "Sûr·e ? Clique encore", () => {
    const s = clone(state); s.history = []; s.undo = null; s.students.forEach(x => { x.ok = 0; x.pass = 0; }); commit(s); toast("Historique effacé.");
  }));
  $("#allPresentBtn").addEventListener("click", () => { const s = clone(state); s.students.forEach(x => x.present = true); commit(s); });
  $("#soundBtn").addEventListener("click", () => { sound = !sound; try { localStorage.setItem("roue-sound", sound ? "on" : "off"); } catch (e) {} if (sound) unlockAudio(); render(); });
  document.addEventListener("keydown", e => {
    if ($("#modalBg").classList.contains("show")) { if (e.key === "Escape") closeModal(); return; }
    if (e.target.closest("textarea,input")) return;
    if (e.code === "Space") { e.preventDefault(); if (!pending) spin(); }
  });

  // ---------- Démarrage ----------
  // Si la page est ouverte dans deux onglets, on garde les deux à jour.
  window.addEventListener("storage", e => {
    if (e.key !== STORAGE_KEY) return;
    state = loadState();
    if (pending && !state.students.find(x => x.id === pending.sid && x.present)) pending = null;
    render();
  });

  state = loadState();
  setSync("ok");
  render();
})();
