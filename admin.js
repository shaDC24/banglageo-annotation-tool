/* Admin page: progress per annotator, Krippendorff's alpha, full export.
   Needs the ADMIN token (from make_annotators.py). Kept only for this tab. */
(function () {
  "use strict";
  if (!window.CONFIG?.DIMENSIONS || !window.OBSERVATIONS?.normalize) {
    document.getElementById("wrap").textContent = "Website files are out of date. Press Ctrl + Shift + R to reload.";
    return;
  }
  const CFG = window.CONFIG, DIMS = CFG.DIMENSIONS;
  const tags = window.OBSERVATIONS;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  let admin = sessionStorage.getItem("bg2_admin") || "";
  let rows = [];

  async function rpc(name, args) {
    const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/" + name, {
      method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.SUPABASE_ANON_KEY, ...(CFG.SUPABASE_ANON_KEY.startsWith("sb_publishable_") ? {} : { Authorization: "Bearer " + CFG.SUPABASE_ANON_KEY }) },
      body: JSON.stringify(args) });
    const b = await r.json().catch(() => null);
    if (!r.ok) throw new Error((b && b.message) || "HTTP " + r.status);
    return b;
  }

  function login(msg) {
    $("#wrap").innerHTML = `<div class="login"><h2 style="margin-top:0">Admin</h2>
      ${!CFG.SUPABASE_URL ? `<p class="err">SUPABASE_URL is missing in config.js — the admin page only works with the real database.</p>` : ""}
      <input id="tok" placeholder="admin token" type="password">${msg ? `<div class="err">${esc(msg)}</div>` : ""}
      <button class="btn primary block" id="go">Open</button></div>`;
    $("#go").onclick = () => { admin = $("#tok").value.trim(); sessionStorage.setItem("bg2_admin", admin); render(); };
  }

  // Krippendorff's alpha, ordinal metric, values 0..2. units: {unitId: [v, v, ...]}
  function kAlpha(units) {
    const vals = [0, 1, 2], o = vals.map(() => vals.map(() => 0));
    Object.values(units).forEach((vs) => {
      const m = vs.length; if (m < 2) return;
      for (let i = 0; i < m; i++) for (let j = 0; j < m; j++) if (i !== j) o[vs[i]][vs[j]] += 1 / (m - 1);
    });
    const nc = vals.map((c) => vals.reduce((s, k) => s + o[c][k], 0)); const n = nc.reduce((a, b) => a + b, 0);
    if (n < 2) return null;
    const d2 = (c, k) => { const [a, b] = c <= k ? [c, k] : [k, c]; let s = 0; for (let g = a; g <= b; g++) s += nc[g]; s -= (nc[a] + nc[b]) / 2; return s * s; };
    let Do = 0, De = 0;
    vals.forEach((c) => vals.forEach((k) => { Do += o[c][k] * d2(c, k); De += nc[c] * nc[k] * d2(c, k); }));
    if (De === 0) return null;
    return 1 - (n - 1) * Do / De;
  }

  async function render() {
    if (!admin) return login();
    $("#wrap").innerHTML = "Loading…";
    let prog;
    try { prog = await rpc("admin_progress", { p_admin: admin }); rows = await rpc("admin_export", { p_admin: admin }); }
    catch (e) { sessionStorage.removeItem("bg2_admin"); admin = ""; return login(e.message === "not_admin" ? "Wrong admin token" : e.message); }

    const tot = prog.totals || {};
    let html = `<div class="kpis">
      <div class="kpi"><div class="n">${tot.bn || 0}</div><div class="l">Bangla responses</div></div>
      <div class="kpi"><div class="n">${tot.en || 0}</div><div class="l">English responses</div></div>
      <div class="kpi"><div class="n">${rows.length}</div><div class="l">annotation rows</div></div>
      <div class="kpi"><div class="n">${rows.filter((r) => r.flag).length}</div><div class="l">🚩 flagged</div></div></div>`;

    html += `<h3>Progress</h3><table class="g"><tr><th>Annotator</th><th>Bangla</th><th></th><th>English</th><th></th><th>🚩</th><th>Last save</th></tr>`;
    (prog.annotators || []).forEach((a) => {
      const pb = tot.bn ? Math.round(100 * a.bn / tot.bn) : 0, pe = tot.en ? Math.round(100 * a.en / tot.en) : 0;
      html += `<tr><td><b>${esc(a.id)}</b> ${esc(a.name || "")}</td><td>${a.bn}/${tot.bn || 0}</td><td><div class="bar"><span style="width:${pb}%"></span></div></td>
        <td>${a.en}/${tot.en || 0}</td><td><div class="bar"><span style="width:${pe}%"></span></div></td><td>${a.flags}</td>
        <td>${a.last ? new Date(a.last).toLocaleString() : "—"}</td></tr>`;
    });
    html += `</table>`;

    html += `<h3>Agreement (Krippendorff's α, ordinal; only responses scored by ≥2 annotators)</h3>
      <table class="g"><tr><th>Lang</th><th>Units</th>${DIMS.map((d) => `<th>${esc(d.label)}</th>`).join("")}<th>Exact agreement</th></tr>`;
    ["bn", "en"].forEach((L) => {
      const mine = rows.filter((r) => r.lang === L);
      const byResp = {}; mine.forEach((r) => (byResp[r.response_id] = byResp[r.response_id] || []).push(r));
      const units = Object.values(byResp).filter((l) => l.length > 1);
      let same = 0, pairs = 0;
      const cells = DIMS.map((d) => {
        const u = {}; units.forEach((l) => { const v = l.map((r) => r[d.key]).filter((x) => x != null); if (v.length > 1) { u[l[0].response_id] = v; pairs++; if (v.every((x) => x === v[0])) same++; } });
        const a = kAlpha(u); return `<td>${a == null ? "—" : a.toFixed(3)}</td>`;
      }).join("");
      html += `<tr><td>${L}</td><td>${units.length}</td>${cells}<td>${pairs ? Math.round(100 * same / pairs) + "%" : "—"}</td></tr>`;
    });
    html += `</table><p class="hint">α ≥ 0.8 is good, 0.667–0.8 is acceptable; below that, discuss with the annotators.</p>`;

    const dis = {}; rows.forEach((r) => (dis[r.response_id] = dis[r.response_id] || []).push(r));
    const top = Object.values(dis).filter((l) => l.length > 1).map((l) => ({ l, spread: DIMS.reduce((s, d) => {
      const v = l.map((r) => r[d.key]).filter((x) => x != null); return s + (v.length ? Math.max(...v) - Math.min(...v) : 0); }, 0) }))
      .filter((x) => x.spread > 0).sort((a, b) => b.spread - a.spread).slice(0, 15);
    html += `<h3>Most disagreement (to discuss)</h3><table class="g"><tr><th>Response</th><th>Model</th>${DIMS.map((d) => `<th>${d.short}</th>`).join("")}<th>Observations and comments</th></tr>` +
      top.map(({ l }) => `<tr><td style="font-size:12px">${esc(l[0].response_id)}</td><td>${esc(l[0].model)}</td>${DIMS.map((d) => `<td>${l.map((r) => r[d.key] == null ? "–" : r[d.key]).join(" / ")}</td>`).join("")}
        <td style="font-size:12px">${l.map((r) => {
          const text = [tags.describe(r.error_tags), r.comment].filter(Boolean).join(" — ");
          return text ? esc(r.annotator_id + ": " + text) : "";
        }).filter(Boolean).join("<br>")}</td></tr>`).join("") + `</table>`;
    $("#wrap").innerHTML = html;
  }

  function csv() {
    const cols = ["annotator_id", "lang", "uid", "topic", "model", "response_id", ...DIMS.map((d) => d.key), "flag", "unsure", "comment", ...tags.columns,
      ...DIMS.map((d) => d.key + "_evidence"), "highlights", "seconds", "text_changed", "gold_answer", "predicted_answer", "updated_at"];
    const q = (v) => { if (v == null) return ""; if (typeof v === "object") v = JSON.stringify(v); v = String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const lines = [cols.join(",")];
    rows.forEach((r) => {
      const row = { ...r, ...tags.exportFields(r.error_tags) };
      DIMS.forEach((d) => (row[d.key + "_evidence"] = (r.highlights || []).filter((h) => h.dim === d.key).map((h) => h.text).join("  |  ")));
      lines.push(cols.map((c) => q(row[c])).join(","));
    });
    dl(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), "all_annotations_" + new Date().toISOString().slice(0, 10) + ".csv");
  }
  function dl(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); }

  $("#refresh").onclick = render;
  $("#csv").onclick = () => rows.length ? csv() : alert("No annotations yet");
  $("#json").onclick = () => dl(new Blob([JSON.stringify(rows, null, 1)], { type: "application/json" }), "all_annotations.json");
  window.__kAlpha = kAlpha;
  render();
})();
