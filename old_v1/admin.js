/* ============== Admin: combined view + CSV export (simple) ============== */
(function () {
  "use strict";
  const CFG = window.CONFIG, DIMS = CFG.DIMENSIONS;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  let DATA = [], rows = [], online = false;

  async function loadRows() {
    if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase) {
      online = true;
      const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY);
      const { data, error } = await sb.from("annotations").select("*").order("updated_at", { ascending: false });
      if (error) throw error; return data || [];
    }
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k === "bgva_id" || k.indexOf("bgva_") !== 0) continue;
      try { const o = JSON.parse(localStorage.getItem(k)); if (o && typeof o === "object") Object.values(o).forEach((r) => { if (r && r.response_key) out.push(r); }); } catch (e) {}
    }
    return out;
  }
  const isDone = (r) => r && r.visual != null && r.knowledge != null && r.reasoning != null && r.language != null;

  async function render() {
    $("#wrap").innerHTML = `<p style="color:var(--ink2)">Loading…</p>`;
    try { DATA = DATA.length ? DATA : await fetch("data.json").then((r) => r.json()); rows = await loadRows(); }
    catch (e) { $("#wrap").innerHTML = `<p style="color:var(--bad)">Could not load: ${esc(e.message || e)}</p>`; return; }
    if (!online) {
      $("#demoBanner").classList.remove("hidden");
      const cb = $("#clearlocal"); if (cb) cb.style.display = "";
    }

    // keep only rows that belong to the CURRENT dataset (hide old test data)
    const dsUids = new Set(DATA.map((p) => p.uid));
    const allCount = rows.length;
    rows = rows.filter((r) => dsUids.has(r.uid));
    const hidden = allCount - rows.length;

    const totalResp = DATA.reduce((s, p) => s + p.responses.length, 0);
    const ids = [...new Set(rows.map((r) => r.id))];
    const doneRows = rows.filter(isDone);

    // agreement across ids on the same response_key
    const byResp = {};
    doneRows.forEach((r) => (byResp[r.response_key] = byResp[r.response_key] || []).push(r));
    let dimPairs = 0, dimMatch = 0, multi = 0;
    Object.values(byResp).forEach((list) => {
      if (list.length < 2) return; multi++;
      DIMS.forEach((d) => { const v = list.map((r) => r[d.key]); dimPairs++; if (v.every((x) => x === v[0])) dimMatch++; });
    });

    const kpi = (n, l) => `<div class="kpi"><div class="n">${n}</div><div class="l">${l}</div></div>`;
    let html = `<div class="kpis">
      ${kpi(doneRows.length, "responses scored")}
      ${kpi(ids.length, "annotators (IDs)")}
      ${kpi(totalResp, "responses in dataset")}
      ${kpi(multi ? Math.round((dimMatch / dimPairs) * 100) + "%" : "—", "cross-ID agreement")}
    </div>`;
    if (hidden > 0) html += `<p style="color:var(--ink3);font-size:12.5px;margin:-4px 0 6px">${hidden} old row(s) from a previous dataset are hidden. Run <code>truncate table public.annotations;</code> in Supabase to remove them.</p>`;

    html += `<h3 style="margin:22px 0 8px">Progress by ID</h3><table class="grid"><tr><th>ID</th><th>Scored</th><th>%</th><th>Highlights</th></tr>`;
    ids.sort().forEach((pid) => {
      const mine = rows.filter((r) => r.id === pid);
      const d = mine.filter(isDone).length;
      const hl = mine.reduce((s, r) => s + (Array.isArray(r.highlights) ? r.highlights.length : (r.highlights ? JSON.parse(r.highlights || "[]").length : 0)), 0);
      html += `<tr><td><b>${esc(pid)}</b></td><td>${d}/${totalResp}</td><td>${Math.round((d / totalResp) * 100)}%</td><td>${hl}</td></tr>`;
    });
    html += `</table>`;

    html += `<h3 style="margin:22px 0 8px">Latest annotations (${rows.length})</h3><table class="grid">
      <tr><th>ID</th><th>Topic</th><th>Model</th><th>V</th><th>K</th><th>R</th><th>L</th><th>Σ</th><th>HL</th><th>Comment</th><th>Updated</th></tr>`;
    rows.slice(0, 250).forEach((r) => {
      const sum = ["visual", "knowledge", "reasoning", "language"].reduce((s, k) => s + (r[k] == null ? 0 : r[k]), 0);
      const hl = Array.isArray(r.highlights) ? r.highlights.length : (r.highlights ? JSON.parse(r.highlights || "[]").length : 0);
      const dt = r.updated_at ? new Date(r.updated_at).toLocaleString() : "";
      html += `<tr><td>${esc(r.id)}</td><td>${esc(r.topic)}</td><td style="font-family:monospace;font-size:12px">${esc(r.model)}</td>
        <td>${sc(r.visual)}</td><td>${sc(r.knowledge)}</td><td>${sc(r.reasoning)}</td><td>${sc(r.language)}</td>
        <td><b>${isDone(r) ? sum : "–"}</b></td><td>${hl || ""}</td><td style="max-width:220px;font-size:12px">${esc(r.comment || "")}</td>
        <td style="font-size:12px;color:var(--ink3)">${esc(dt)}</td></tr>`;
    });
    html += `</table>`;
    if (multi) html += `<p style="color:var(--ink2);font-size:13px;margin-top:10px">Agreement over ${multi} response(s) scored by ≥2 IDs: ${dimMatch}/${dimPairs} dimension scores identical.</p>`;
    $("#wrap").innerHTML = html;
  }
  const sc = (v) => (v == null ? '<span style="color:var(--ink3)">–</span>' : v);

  function outMap() {
    const m = {}; DATA.forEach((p) => p.responses.forEach((resp) => (m[p.uid + "::" + resp.model] = resp.model_raw_output || ""))); return m;
  }
  function annotatedText(raw, hls) {
    const n = raw.length; const cover = new Array(n).fill(null);
    (hls || []).forEach((h) => { for (let i = h.start; i < h.end && i < n; i++) cover[i] = h.dim; });
    let out = "", i = 0;
    while (i < n) { const c = cover[i]; let j = i + 1; while (j < n && cover[j] === c) j++;
      const seg = raw.slice(i, j); out += c ? `[${c.toUpperCase()}]${seg}[/${c.toUpperCase()}]` : seg; i = j; }
    return out;
  }
  const evidence = (raw, hls, key) => (hls || []).filter((h) => h.dim === key).map((h) => raw.slice(h.start, h.end)).join("  |  ");

  function toCSV() {
    const cols = ["id", "uid", "topic", "model", "response_key", "visual", "knowledge", "reasoning", "language",
      "comment", "visual_evidence", "knowledge_evidence", "reasoning_evidence", "language_evidence", "annotated_solution", "highlights", "updated_at"];
    const q = (v) => { if (v == null) return ""; if (typeof v === "object") v = JSON.stringify(v); v = String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const om = outMap();
    const lines = [cols.join(",")];
    rows.forEach((r) => {
      const hls = Array.isArray(r.highlights) ? r.highlights : (() => { try { return JSON.parse(r.highlights || "[]"); } catch (e) { return []; } })();
      const raw = om[r.response_key] || "";
      const row = { ...r,
        visual_evidence: evidence(raw, hls, "visual"), knowledge_evidence: evidence(raw, hls, "knowledge"),
        reasoning_evidence: evidence(raw, hls, "reasoning"), language_evidence: evidence(raw, hls, "language"),
        annotated_solution: annotatedText(raw, hls) };
      lines.push(cols.map((c) => q(row[c])).join(","));
    });
    return "﻿" + lines.join("\r\n");
  }
  function download() {
    const blob = new Blob([toCSV()], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
    a.download = "all_annotations_" + new Date().toISOString().slice(0, 10) + ".csv"; a.click(); URL.revokeObjectURL(a.href);
  }

  function clearLocal() {
    if (!confirm("Delete ALL locally-saved annotations and IDs in THIS browser? This cannot be undone.")) return;
    const kill = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf("bgva") === 0) kill.push(k); }
    kill.forEach((k) => localStorage.removeItem(k));
    alert("Cleared " + kill.length + " local entries.");
    render();
  }
  const cl = $("#clearlocal"); if (cl) cl.onclick = clearLocal;
  $("#refresh").onclick = render; $("#export").onclick = download; render();
})();
