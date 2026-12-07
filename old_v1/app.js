/* ====================================================================
   Bangla Geometry VLM Evaluation — annotator app (simple, ID + CSV)
   Enter an ID -> score every response -> highlight evidence ->
   one comment box -> results download as <id>.csv (autosaved locally).
   ==================================================================== */
(function () {
  "use strict";
  const CFG = window.CONFIG;
  const DIMS = CFG.DIMENSIONS;
  const dimByKey = (k) => DIMS.find((d) => d.key === k);
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const KEY_ID = "bgva_id";
  const bucket = (id) => "bgva_" + id;

  let DATA = [];
  let id = null;             // the annotator's typed id
  let sb = null;             // optional supabase client
  let items = [];            // every (problem, response) to score
  let ann = {};              // response_key -> record
  let cur = 0;
  let armed = null;
  let saveTimer = null;
  let grp = null;            // the annotator's group number
  let startIdx = 0;          // index of the group's first problem in DATA
  let mySeat = null;         // arrival order number (1,2,3,…)

  /* ---------------- init ---------------- */
  async function init() {
    DATA = window.DATA_INLINE || (await fetch("data.json").then((r) => r.json()));
    if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase) {
      try { sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY); } catch (e) { sb = null; }
    }
    const saved = localStorage.getItem(KEY_ID);
    if (saved) { id = saved; await start(); } else renderEntry();
  }

  /* ---------------- entry: just an ID ---------------- */
  function renderEntry() {
    $("#app").innerHTML = `
      <div class="entry-wrap"><div class="entry-card">
        <h2>Bangla Geometry VLM — Annotation</h2>
        <p class="lead">Enter your ID to begin. Your scores save automatically and can be downloaded as <b>&lt;your-id&gt;.csv</b>.</p>
        <div class="field"><label>Your ID</label><input type="text" id="idin" placeholder="e.g. person-7" value="${esc(id || "")}" autofocus></div>
        <button class="btn primary" id="go">Start →</button>
      </div></div>`;
    const inp = $("#idin");
    const go = () => {
      const v = inp.value.trim();
      if (!v) { alert("Please type your ID."); return; }
      id = v; localStorage.setItem(KEY_ID, id); start();
    };
    $("#go").onclick = go;
    inp.onkeydown = (e) => { if (e.key === "Enter") go(); };
  }

  /* ---------------- load + build list ---------------- */
  // ----- arrival-order seat assignment -----
  async function assignSeat(theId) {
    if (sb) {
      try {
        let { data } = await sb.from("assignments").select("seat").eq("id", theId).maybeSingle();
        if (!data) {
          await sb.from("assignments").upsert({ id: theId }, { onConflict: "id", ignoreDuplicates: true });
          const res = await sb.from("assignments").select("seat").eq("id", theId).maybeSingle();
          data = res.data;
        }
        if (data && data.seat != null) { try { localStorage.setItem("bgva_seat_" + theId, String(data.seat)); } catch (e) {} return data.seat; }
      } catch (e) { console.error("seat via supabase failed, using local", e); }
    }
    // local fallback (per browser) — also used if the network call failed
    try {
      const cached = localStorage.getItem("bgva_seat_" + theId);
      if (cached) return parseInt(cached, 10);
      const next = (parseInt(localStorage.getItem("bgva_nextseat") || "0", 10)) + 1;
      localStorage.setItem("bgva_nextseat", String(next));
      localStorage.setItem("bgva_seat_" + theId, String(next));
      return next;
    } catch (e) { return 1; }
  }

  async function start() {
    const PPG = CFG.PERSONS_PER_GROUP || 3, PRG = CFG.PROBLEMS_PER_GROUP || 3;
    const numGroups = Math.max(1, Math.ceil(DATA.length / PRG));
    mySeat = await assignSeat(id);
    grp = ((Math.ceil(mySeat / PPG) - 1) % numGroups) + 1;   // wrap if more people than slots
    startIdx = (grp - 1) * PRG;
    const myProblems = DATA.slice(startIdx, startIdx + PRG);
    items = [];
    myProblems.forEach((p) => p.responses.forEach((resp) => items.push({
      uid: p.uid, topic: p.topic, problem: p.problem, options: p.options, diagram: p.diagram,
      gold_answer: p.gold_answer, model: resp.model,
      output: resp.model_raw_output, predicted: resp.predicted_answer,
      response_key: p.uid + "::" + resp.model,
    })));
    if (!items.length) { $("#app").innerHTML = `<div class="entry-wrap"><div class="entry-card"><h2>No problems in the dataset</h2></div></div>`; return; }
    ann = await load();
    cur = items.findIndex((it) => !isDone(ann[it.response_key])); if (cur < 0) cur = 0;
    renderShell(); renderItem();
  }

  async function load() {
    if (sb) {
      try {
        const { data, error } = await sb.from("annotations").select("*").eq("id", id);
        if (error) throw error; const m = {}; (data || []).forEach((r) => (m[r.response_key] = r)); return m;
      } catch (e) { console.error(e); }
    }
    try { return JSON.parse(localStorage.getItem(bucket(id)) || "{}"); } catch (e) { return {}; }
  }
  async function persist(r) {
    const all = (() => { try { return JSON.parse(localStorage.getItem(bucket(id)) || "{}"); } catch (e) { return {}; } })();
    all[r.response_key] = r; localStorage.setItem(bucket(id), JSON.stringify(all));
    if (sb) { try { await sb.from("annotations").upsert(r, { onConflict: "id,response_key" }); } catch (e) { console.error(e); return false; } }
    return true;
  }

  function isDone(r) { return r && r.visual != null && r.knowledge != null && r.reasoning != null && r.language != null; }
  function donecount() { return items.filter((it) => isDone(ann[it.response_key])).length; }
  function rec(key) {
    if (!ann[key]) {
      const it = items.find((i) => i.response_key === key);
      ann[key] = {
        id: id, response_key: key, uid: it.uid, topic: it.topic, model: it.model,
        visual: null, knowledge: null, reasoning: null, language: null,
        comment: "", highlights: [],
      };
    }
    return ann[key];
  }

  /* ---------------- shell ---------------- */
  function renderShell() {
    $("#app").innerHTML = `
      <div class="doc-layout">
        <main class="doc-col"><div class="paper" id="paper"></div></main>
        <aside class="score-col" id="scorecol"></aside>
      </div>
      <div class="hl-toolbar hidden" id="hlbar"></div>`;
    const nProb = (() => { const s = new Set(items.map((x) => x.uid)); return s.size; })();
    const gLabel = grp ? ` · Group <b>${grp}</b> <span style="opacity:.6">(arrival #${mySeat})</span> · Problems <b>${startIdx + 1}–${startIdx + nProb}</b>` : "";
    $("#whoBox").innerHTML =
      `<span class="who">ID: <b>${esc(id)}</b>${gLabel}</span>
       <button class="btn ghost" id="dl" style="margin-left:8px">⬇ ${esc(id)}.csv</button>
       <button class="btn ghost" id="switch" style="margin-left:6px">Change ID</button>`;
    $("#dl").onclick = downloadCSV;
    $("#switch").onclick = () => { flush(true); localStorage.removeItem(KEY_ID); id = null; armed = null; renderEntry(); };
  }

  /* ---------------- item (document) ---------------- */
  function renderItem() {
    armed = null;
    const it = items[cur]; rec(it.response_key);
    const problemList = []; items.forEach((x) => { if (!problemList.includes(x.uid)) problemList.push(x.uid); });
    const localP = problemList.indexOf(it.uid);
    const pIndex = startIdx + localP + 1;          // global problem number
    const modelNo = items.filter((x) => x.uid === it.uid).findIndex((x) => x.response_key === it.response_key) + 1;
    const modelTot = items.filter((x) => x.uid === it.uid).length;
    const imgSrc = (window.DIAGRAM_URIS && window.DIAGRAM_URIS[it.diagram]) || ("diagrams/" + it.diagram);

    $("#paper").innerHTML = `
      <div id="hlBanner" class="hl-banner hidden"></div>
      <div class="doc-head">
        <span class="tag topic">${esc(it.topic)}</span>
        <span class="tag">Problem ${pIndex}<span style="opacity:.6"> · your ${localP + 1}/${problemList.length}</span></span>
        <span class="tag model">Model ${modelNo}/${modelTot}: ${esc(it.model)}</span>
      </div>
      <div class="problem-text bn">${esc(it.problem)}</div>
      <div class="diagram"><img src="${imgSrc}" alt="diagram" onerror="this.parentNode.style.display='none'"></div>
      <div class="answers">
        <div class="ans gold"><div class="k">Gold answer</div><div class="v bn">${esc(it.gold_answer || "—")}</div></div>
        <div class="ans"><div class="k">Model's answer</div><div class="v bn">${esc(it.predicted || "—")}</div></div>
      </div>
      <div class="doc-divider"><span>Model's solution</span></div>
      <div class="sol-hint">Score on the right. When you give <b>0</b> or <b>1</b>, highlight the text here that shows it.</div>
      <div class="output" id="output"></div>`;
    renderOutput(); renderScorePanel(); attachSelection();
    const dc = $(".doc-col"); if (dc) dc.scrollTop = 0;
  }

  /* ---------------- side panel ---------------- */
  function renderScorePanel() {
    const it = items[cur]; const r = rec(it.response_key);
    const done = donecount(), total = items.length, pct = Math.round((done / total) * 100);
    $("#scorecol").innerHTML = `
      <div class="sp-nav">
        <button class="btn ghost" id="spPrev">←</button>
        <div class="sp-pos">Response <b>${cur + 1}</b> / ${total}</div>
        <button class="btn ghost" id="spNext">→</button>
      </div>
      <div class="progress-box"><div class="bar"><span style="width:${pct}%"></span></div>
        <div class="lbl">${done}/${total} done · ${pct}%</div></div>
      <div id="dims"></div>
      <div class="score-dim"><div class="dh"><span class="dname">Your comment</span></div>
        <textarea id="comment" placeholder="Anything you want to say about this response…">${esc(r.comment || "")}</textarea></div>
      <button class="btn primary block" id="saveNext">Save &amp; next →</button>
      <button class="btn block" id="dl2" style="margin-top:8px">⬇ ${esc(id)}.csv</button>
      <button class="btn block" id="report" style="margin-top:6px">⬇ Colored report (HTML)</button>
      <details class="jump"><summary>Jump to a response</summary><div id="jumpList"></div></details>`;
    $("#spPrev").onclick = () => { flush(); go(cur - 1); };
    $("#spNext").onclick = () => { flush(); go(cur + 1); };
    $("#saveNext").onclick = async () => { await flush(true); go(cur + 1); };
    $("#dl2").onclick = downloadCSV;
    $("#report").onclick = downloadReport;
    $("#comment").oninput = () => { r.comment = $("#comment").value; queueSave(); };
    renderDims(); buildJump();
  }

  function renderDims() {
    const it = items[cur]; const r = rec(it.response_key);
    const host = $("#dims"); host.innerHTML = "";
    DIMS.forEach((d) => {
      const val = r[d.key];
      const isErr = val === 0 || val === 1;
      const cnt = (r.highlights || []).filter((h) => h.dim === d.key).length;
      const el = document.createElement("div");
      el.className = "score-dim" + (armed === d.key ? " armed" : "");
      el.dataset.dim = d.key;
      el.innerHTML = `
        <div class="dh"><span class="swatch" style="background:${d.color}"></span><span class="dname">${d.label}</span></div>
        <p class="dq">${esc(d.question)}</p>
        <div class="levels" data-dim="${d.key}">
          ${[2, 1, 0].map((n) => `<button data-n="${n}" class="${val === n ? "on" : ""}" style="${val === n ? `background:${d.color};border-color:${d.color}` : ""}">${n}<span class="ll">${n === 2 ? "clean" : n === 1 ? "partial" : "severe"}</span></button>`).join("")}
        </div>
        <div class="level-desc">${val != null ? esc(d.levels[val]) : "&nbsp;"}</div>
        <div class="err-extra ${isErr ? "" : "hidden"}">
          <button class="hl-btn ${armed === d.key ? "on" : ""}" data-arm="${d.key}" style="--c:${d.color}">
            ${armed === d.key ? "✏️ Selecting… click text in the solution" : "✏️ Highlight the evidence"}${cnt ? ` · ${cnt}` : ""}
          </button>
        </div>`;
      host.appendChild(el);
      el.querySelector(".levels").onclick = (e) => {
        const b = e.target.closest("button"); if (!b) return;
        const n = +b.dataset.n; r[d.key] = n;
        if (n === 0 || n === 1) armed = d.key; else if (armed === d.key) armed = null;
        renderDims(); updateBanner(); refreshProgress(); queueSave();
      };
      const hb = el.querySelector(".hl-btn");
      if (hb) hb.onclick = () => { armed = armed === d.key ? null : d.key; renderDims(); updateBanner(); };
    });
    updateBanner();
  }

  function refreshProgress() {
    const done = donecount(), total = items.length, pct = Math.round((done / total) * 100);
    const bar = $(".progress-box .bar > span"); if (bar) bar.style.width = pct + "%";
    const lbl = $(".progress-box .lbl"); if (lbl) lbl.textContent = `${done}/${total} done · ${pct}%`;
  }

  function buildJump() {
    const seen = []; items.forEach((x) => { if (!seen.find((s) => s.uid === x.uid)) seen.push({ uid: x.uid, topic: x.topic }); });
    let html = "";
    seen.forEach((g, gi) => {
      html += `<div class="jg">${esc(g.topic)} · P${startIdx + gi + 1}</div>`;
      items.forEach((it, i) => { if (it.uid !== g.uid) return;
        html += `<div class="ji ${i === cur ? "active" : ""} ${isDone(ann[it.response_key]) ? "done" : ""}" data-i="${i}"><span class="dot"></span>${esc(it.model)}</div>`;
      });
    });
    const jl = $("#jumpList"); jl.innerHTML = html;
    jl.querySelectorAll(".ji").forEach((el) => (el.onclick = () => { flush(); go(+el.dataset.i); }));
  }

  function updateBanner() {
    const b = $("#hlBanner"); if (!b) return;
    if (!armed) { b.classList.add("hidden"); return; }
    const d = dimByKey(armed);
    b.style.background = d.colorSoft; b.style.borderColor = d.color; b.style.color = "#0f172a";
    b.innerHTML = `<b style="color:${d.color}">✏️ ${d.label}</b> — select the text in the solution that shows this error.
      <button class="done-hl" id="doneHl">Done</button>`;
    b.classList.remove("hidden");
    $("#doneHl").onclick = () => { armed = null; renderDims(); };
  }

  function go(i) { if (i < 0 || i >= items.length) return; cur = i; renderItem(); }

  /* ---------------- highlight ---------------- */
  function renderOutput() {
    const it = items[cur]; const r = rec(it.response_key);
    const raw = it.output || ""; const n = raw.length;
    const hls = r.highlights || [];
    const cover = new Array(n).fill(-1);
    hls.forEach((h, idx) => { for (let i = h.start; i < h.end && i < n; i++) cover[i] = idx; });
    let html = "", i = 0;
    while (i < n) {
      const c = cover[i]; let j = i + 1; while (j < n && cover[j] === c) j++;
      const seg = esc(raw.slice(i, j));
      if (c >= 0) { const d = dimByKey(hls[c].dim); html += `<mark data-hl="${c}" title="${d.label} — click to remove" style="background:${d.colorSoft};box-shadow:inset 0 -2.5px 0 ${d.color};color:#0f172a">${seg}</mark>`; }
      else html += seg;
      i = j;
    }
    const out = $("#output"); out.innerHTML = html;
    out.querySelectorAll("mark").forEach((mk) => (mk.onclick = (e) => {
      e.stopPropagation(); const idx = +mk.dataset.hl; r.highlights.splice(idx, 1);
      renderOutput(); renderDims(); queueSave();
    }));
  }
  function offsetWithin(container, node, nodeOffset) {
    const range = document.createRange(); range.selectNodeContents(container); range.setEnd(node, nodeOffset);
    return range.toString().length;
  }
  function attachSelection() {
    const out = $("#output"); const bar = $("#hlbar");
    const hide = () => bar.classList.add("hidden");
    out.addEventListener("mouseup", () => {
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { hide(); return; }
        const rg = sel.getRangeAt(0);
        if (!out.contains(rg.startContainer) || !out.contains(rg.endContainer)) { hide(); return; }
        const s = offsetWithin(out, rg.startContainer, rg.startOffset);
        const e = offsetWithin(out, rg.endContainer, rg.endOffset);
        const start = Math.min(s, e), end = Math.max(s, e);
        if (end - start < 1) { hide(); return; }
        if (armed) {
          const r = rec(items[cur].response_key);
          r.highlights.push({ dim: armed, start, end, text: (items[cur].output || "").slice(start, end) });
          sel.removeAllRanges(); hide(); renderOutput(); renderDims(); queueSave(); return;
        }
        bar.innerHTML = DIMS.map((d) => `<button title="${d.label}" data-k="${d.key}" style="background:${d.color}">${d.label[0]}</button>`).join("") + `<button class="x" title="cancel">✕</button>`;
        bar.classList.remove("hidden");
        const bw = bar.offsetWidth || 180, bh = bar.offsetHeight || 40;
        const rr = rg.getBoundingClientRect();
        let left = Math.min(rr.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - bw - 8);
        left = Math.max(8, left);
        let top = rr.top + window.scrollY - bh - 8; if (rr.top < bh + 12) top = rr.bottom + window.scrollY + 8;
        bar.style.left = left + "px"; bar.style.top = top + "px";
        bar.querySelectorAll("button").forEach((b) => (b.onclick = () => {
          if (b.dataset.k) {
            const r = rec(items[cur].response_key);
            r.highlights.push({ dim: b.dataset.k, start, end, text: (items[cur].output || "").slice(start, end) });
            renderOutput(); renderDims(); queueSave();
          }
          sel.removeAllRanges(); hide();
        }));
      }, 10);
    });
    document.addEventListener("mousedown", (e) => { if (!bar.contains(e.target)) hide(); });
  }

  /* ---------------- saving + CSV ---------------- */
  function setSave(cls, txt) { const p = $("#savePill"); if (!p) return; p.className = "save-pill " + cls; p.textContent = txt; }
  function queueSave() { clearTimeout(saveTimer); setSave("saving", "Saving…"); saveTimer = setTimeout(() => doSave(), 500); }
  async function doSave() {
    const it = items[cur]; if (!it) return; const r = rec(it.response_key); r.updated_at = new Date().toISOString();
    const ok = await persist(r);
    setSave(ok ? "ok" : "err", ok ? (sb ? "Saved ✓" : "Saved ✓ (local)") : "Save failed ⚠");
  }
  async function flush(force) { clearTimeout(saveTimer); if (force) await doSave(); else doSave(); }
  window.addEventListener("beforeunload", () => { try { doSave(); } catch (e) {} });

  /* ---- helpers to serialise highlights with the full text ---- */
  function outputFor(key) { const it = items.find((i) => i.response_key === key); return it ? (it.output || "") : ""; }
  // full solution text with each highlighted span wrapped in [DIM]…[/DIM]
  function annotatedText(raw, hls) {
    const n = raw.length; const cover = new Array(n).fill(null);
    (hls || []).forEach((h) => { for (let i = h.start; i < h.end && i < n; i++) cover[i] = h.dim; });
    let out = "", i = 0;
    while (i < n) { const c = cover[i]; let j = i + 1; while (j < n && cover[j] === c) j++;
      const seg = raw.slice(i, j); out += c ? `[${c.toUpperCase()}]${seg}[/${c.toUpperCase()}]` : seg; i = j; }
    return out;
  }
  function evidence(raw, hls, key) { return (hls || []).filter((h) => h.dim === key).map((h) => raw.slice(h.start, h.end)).join("  |  "); }
  function nonEmpty(r) { return r && (r.visual != null || r.knowledge != null || r.reasoning != null || r.language != null || (r.highlights && r.highlights.length) || r.comment); }

  function downloadCSV() {
    const cols = ["id", "uid", "topic", "model", "response_key", "visual", "knowledge", "reasoning", "language",
      "comment", "visual_evidence", "knowledge_evidence", "reasoning_evidence", "language_evidence", "annotated_solution", "highlights", "updated_at"];
    const q = (v) => { if (v == null) return ""; if (typeof v === "object") v = JSON.stringify(v); v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const rows = Object.values(ann).filter(nonEmpty);
    const lines = [cols.join(",")];
    rows.forEach((r) => {
      const raw = outputFor(r.response_key); const hls = r.highlights || [];
      const row = {
        ...r,
        visual_evidence: evidence(raw, hls, "visual"),
        knowledge_evidence: evidence(raw, hls, "knowledge"),
        reasoning_evidence: evidence(raw, hls, "reasoning"),
        language_evidence: evidence(raw, hls, "language"),
        annotated_solution: annotatedText(raw, hls),
      };
      lines.push(cols.map((c) => q(row[c])).join(","));
    });
    const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = id + ".csv"; a.click(); URL.revokeObjectURL(a.href);
  }

  // colored HTML report — the solution shown exactly as highlighted
  function solutionHTML(raw, hls) {
    const n = raw.length; const cover = new Array(n).fill(-1);
    (hls || []).forEach((h, idx) => { for (let i = h.start; i < h.end && i < n; i++) cover[i] = idx; });
    let html = "", i = 0;
    while (i < n) { const c = cover[i]; let j = i + 1; while (j < n && cover[j] === c) j++;
      const seg = esc(raw.slice(i, j));
      if (c >= 0) { const d = dimByKey(hls[c].dim); html += `<mark style="background:${d.colorSoft};box-shadow:inset 0 -2.5px 0 ${d.color};color:#0f172a">${seg}</mark>`; }
      else html += seg; i = j; }
    return html;
  }
  function downloadReport() {
    const byKey = {}; items.forEach((it) => (byKey[it.response_key] = it));
    const rows = Object.values(ann).filter(nonEmpty);
    const legend = DIMS.map((d) => `<span style="background:${d.colorSoft};box-shadow:inset 0 -2.5px 0 ${d.color};color:#0f172a;padding:1px 7px;border-radius:4px;margin-right:8px;font-weight:600">${d.label}</span>`).join("");
    let body = "";
    rows.forEach((r) => {
      const it = byKey[r.response_key] || {};
      const scores = DIMS.map((d) => `<span style="display:inline-block;margin-right:10px"><b style="color:${d.color}">${d.label}:</b> ${r[d.key] == null ? "–" : r[d.key]}</span>`).join("");
      body += `<div class="resp">
        <div class="rh"><span class="tp">${esc(it.topic || r.topic || "")}</span> · <span class="md">${esc(it.model || r.model || "")}</span></div>
        <div class="pb">${esc(it.problem || "")}</div>
        <div class="sc">${scores} &nbsp; <b>Σ ${DIMS.reduce((s, d) => s + (r[d.key] == null ? 0 : r[d.key]), 0)}</b></div>
        ${r.comment ? `<div class="cm"><b>Comment:</b> ${esc(r.comment)}</div>` : ""}
        <div class="sol">${solutionHTML(it.output || "", r.highlights || [])}</div>
      </div>`;
    });
    const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(id)} — annotation report</title>
      <style>body{font-family:Inter,system-ui,Segoe UI,sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#0f172a;background:#fff}
      h1{font-size:20px} .legend{margin:10px 0 20px} .resp{border:1px solid #e2e8f0;border-radius:12px;padding:16px 18px;margin-bottom:16px}
      .rh{font-size:12px;color:#64748b;text-transform:uppercase;letter-spacing:.04em;margin-bottom:6px} .rh .md{font-family:monospace}
      .pb{font-size:17px;margin-bottom:8px} .sc{font-size:14px;margin:8px 0} .cm{font-size:13px;background:#f8fafc;border:1px dashed #e2e8f0;border-radius:8px;padding:8px 10px;margin:8px 0}
      .sol{white-space:pre-wrap;line-height:1.9;font-size:14.5px;margin-top:8px}</style></head>
      <body><h1>Annotation report — ${esc(id)}</h1><div class="legend">${legend}</div>${body}</body></html>`;
    const blob = new Blob([doc], { type: "text/html;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = id + "_report.html"; a.click(); URL.revokeObjectURL(a.href);
  }

  init();
})();
