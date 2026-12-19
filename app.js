/* =====================================================================
   BanglaGeo reasoning annotation — v2
   - two tabs (Bangla / English reasoning), blinded + shuffled responses
   - editable highlights (change dimension, delete, overlap allowed)
   - every change saved to Supabase through a retrying local queue
   - new responses uploaded later appear without redeploying
   ===================================================================== */
(function () {
  "use strict";
  const CFG = window.CONFIG;
  if (!CFG?.DIMENSIONS || !window.OBSERVATIONS?.normalize) {
    startupError("The website files are missing or out of date. Press Ctrl + Shift + R to reload them.");
    return;
  }
  const DIMS = CFG.DIMENSIONS;
  const tags = window.OBSERVATIONS;
  const DIM = Object.fromEntries(DIMS.map((d) => [d.key, d]));
  const LANGS = CFG.LANGS;
  const DEMO = !(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY);
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // A failed browser write must never appear as a successful local save.
  const storageErrors = new Set();
  function storageFailed(key) {
    storageErrors.add(key);
    setPill();
    return false;
  }
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { storageFailed(k); return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); storageErrors.delete(k); return true; } catch (e) { return storageFailed(k); } },
    del(k) { try { localStorage.removeItem(k); storageErrors.delete(k); return true; } catch (e) { return storageFailed(k); } },
  };

  /* =================== backend =================== */
  function hash32(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  // A question replacement can change the content while the response count stays at 480.
  function demoVersion(data) {
    return hash32(JSON.stringify(data.problems) + data.responses.map(r => r.response_id + "/" + r.text_hash).join("|"));
  }

  const SupaAPI = {
    async rpc(name, args) {
      const r = await fetch(CFG.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/" + name, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: CFG.SUPABASE_ANON_KEY,
                   ...(CFG.SUPABASE_ANON_KEY.startsWith("sb_publishable_") ? {} : { Authorization: "Bearer " + CFG.SUPABASE_ANON_KEY }) },
        body: JSON.stringify(args),
      });
      const txt = await r.text();
      let body = null; try { body = txt ? JSON.parse(txt) : null; } catch (e) {}
      if (!r.ok) { const err = new Error((body && (body.message || body.hint)) || ("HTTP " + r.status)); err.status = r.status; throw err; }
      return body;
    },
    register(name) { return this.rpc("register_annotator", { p_name: name }); },
    workload(t) { return this.rpc("get_workload", { p_token: t }); },
    stamp(t) { return this.rpc("workload_stamp", { p_token: t }); },
    resume(t, view) { return this.rpc("save_resume_view", { p_token: t, p_view: view }); },
    history(t, rid) { return this.rpc("my_annotation_history", { p_token: t, p_response_id: rid }); },
    async save(t, rid, data) {
      const result = await this.rpc("save_annotation", { p_token: t, p_response_id: rid, p_data: data });
      // Older RPCs ignore new fields and still return ok. Keep these edits pending until confirmed.
      if (data.error_tags && JSON.stringify(result?.error_tags) !== JSON.stringify(data.error_tags))
        throw Error("Observation save unconfirmed. Check the Supabase error_tags migration.");
      return result;
    },
  };

  // offline preview: data from demo/demo_data.json, saves in this browser
  const MockAPI = {
    data: null,
    async register(name) { return name.replace(/\s+/g, " "); },
    async load() { if (!this.data) this.data = await fetch("demo/demo_data.json", { cache: "no-store" }).then((r) => r.json()); return this.data; },
    async workload(t) {
      this.data = null; const d = await this.load();
      const groups = {};
      d.responses.forEach((r) => (groups[r.uid + "|" + r.lang] = groups[r.uid + "|" + r.lang] || []).push(r));
      const responses = [];
      Object.values(groups).forEach((g) => {
        g.sort((a, b) => hash32(t + "|" + a.response_id) - hash32(t + "|" + b.response_id));
        g.forEach((r, i) => responses.push({ response_id: r.response_id, uid: r.uid, lang: r.lang, ord: i + 1,
          label: String.fromCharCode(65 + i), output: r.output,
          text_hash: r.text_hash, model: r.model }));
      });
      const ann = JSON.parse(localStorage.getItem("bg2demo_ann_" + t) || "{}");
      return { annotator: { id: t, name: t }, problems: d.problems, responses, annotations: Object.values(ann),
               stamp: { n: d.responses.length, t: demoVersion(d) } };
    },
    async stamp() { const d = await fetch("demo/demo_data.json", { cache: "no-store" }).then((r) => r.json()); return { n: d.responses.length, t: demoVersion(d) }; },
    async history(t, rid) {
      const saved = LS.get("bg2demo_ann_" + t, {})[rid];
      const older = LS.get("bg2_versions_" + t + ":" + rid, []);
      return saved ? [saved, ...older] : older;
    },
    async save(t, rid, data) {
      await new Promise((r) => setTimeout(r, 120));
      if (window.__failSaves) throw new Error("simulated network error");
      const ann = JSON.parse(localStorage.getItem("bg2demo_ann_" + t) || "{}");
      const k = "bg2_versions_" + t + ":" + rid;
      const prev = ann[rid];
      if (prev && signature(prev) !== signature(data)) {
        const versions = JSON.parse(localStorage.getItem(k) || "[]");
        if (!versions.length || signature(versions[0]) !== signature(prev)) {
          if (!LS.set(k, [prev, ...versions].slice(0, 12))) throw Error("Cannot store version");
        }
      }
      ann[rid] = Object.assign({}, data, { response_id: rid, updated_at: new Date().toISOString() });
      if (!LS.set("bg2demo_ann_" + t, ann)) throw Error("Cannot store annotation");
      return { ok: true, updated_at: ann[rid].updated_at };
    },
  };
  const API = DEMO ? MockAPI : SupaAPI;

  /* =================== state =================== */
  let annotatorId = null, me = null;
  let problems = [], probByUid = {}, responses = [], respById = {};
  let recs = {};               // response_id -> annotation record
  let stamp = null;
  let lang = LANGS[0].key;
  let cur = {};                // lang -> response_id
  let queue = {};              // response_id -> {data, v}
  let qVersion = 0, inFlight = null, lastSaved = null, retryMs = 0, retryTimer = null, lastError = "";
  let focusDim = null;         // dimension selected via keyboard
  let seen = {};               // response_ids present at first load (for "new" badges)
  let tick = null, lastActive = Date.now();
  const qKey = () => "bg2_queue_" + storageId();

  /* =================== boot / login =================== */
  // A demo ID must never auto-open an account on a connected project.
  const sessionKey = DEMO ? "bg2_demo_id" : "bg2_id_" + CFG.SUPABASE_URL;
  const storageId = () => DEMO ? annotatorId : CFG.SUPABASE_URL + "|" + annotatorId;
  async function boot() {
    const u = new URL(location.href);
    if (u.searchParams.has("k")) {
      u.searchParams.delete("k");
      history.replaceState(null, "", u.toString());
    }
    LS.del("bg2_token");
    annotatorId = LS.get(sessionKey, null);
    if (!annotatorId) return renderLogin();
    await loadAll(true);
  }

  function renderLogin(msg) {
    $("#app").innerHTML = `<form class="login">
      <h2 style="margin-top:0">BanglaGeo · Reasoning Annotation</h2>
      <label for="code"><b>Your name</b></label>
      <input id="code" placeholder="Enter your name" maxlength="64" autocapitalize="words" spellcheck="false" autocomplete="name" required>
      <p class="hint">${DEMO ? "Demo mode. Use the same name in this browser to resume." : "Your name is your annotator ID. Use the same name every time to continue your work. On a shared device, save and log out when finished."}</p>
      ${msg ? `<div class="err" role="alert">${esc(msg)}</div>` : ""}
      <button type="submit" class="btn primary block" id="go">Log in</button></form>`;
    $(".login").onsubmit = async (event) => {
      event.preventDefault();
      const name = $("#code").value.trim();
      if (!name || $("#go").disabled) return;
      $("#go").disabled = true;
      try { annotatorId = await API.register(name); }
      catch (e) {
        if (/invalid_annotator_id/.test(e.message)) return renderLogin("This name has been deactivated. Contact the admin.");
        if (/invalid_name/.test(e.message)) return renderLogin("Enter a name of up to 64 characters.");
        return renderLogin("Cannot reach the server (" + e.message + "). Try again.");
      }
      loadAll(true);
    };
    $("#code").focus();
  }

  function startupError(message) {
    const panel = document.createElement("div");
    panel.className = "center-msg";
    panel.setAttribute("role", "alert");
    const retry = document.createElement("button");
    retry.className = "btn";
    retry.textContent = "Try again";
    retry.onclick = () => location.reload();
    panel.append(message, retry);
    document.getElementById("app").replaceChildren(panel);
  }
  async function loadAll(first) {
    try {
      await loadWorkload(first);
    } catch (error) {
      console.error("Cannot display annotation workload", error);
      startupError("Could not display the responses. Reload with Ctrl + Shift + R. Keep your browser data for pending edits.");
    }
  }
  async function loadWorkload(first) {
    let w;
    try { w = await API.workload(annotatorId); }
    catch (e) {
      if (/invalid_token|invalid_annotator_id/.test(e.message)) {
        LS.del(sessionKey); annotatorId = null;
        return renderLogin("This name is not registered or has been deactivated. Log in again.");
      }
      $("#app").innerHTML = `<div class="center-msg">Cannot reach the server (${esc(e.message)}). <button class="btn" onclick="location.reload()">Try again</button></div>`;
      return;
    }
    if (!w?.annotator || !w.problems?.length || !w.responses?.length) {
      startupError("No active responses were returned. Check the annotation database and try again.");
      return;
    }
    me = w.annotator; stamp = w.stamp;
    if (first) LS.set(sessionKey, annotatorId);
    problems = (w.problems || []).slice().sort((a, b) => (a.sort_order - b.sort_order) || String(a.uid).localeCompare(b.uid));
    probByUid = Object.fromEntries(problems.map((p) => [p.uid, p]));
    responses = (w.responses || []).slice().sort((a, b) =>
      (probByUid[a.uid].sort_order - probByUid[b.uid].sort_order) || a.ord - b.ord);
    respById = Object.fromEntries(responses.map((r) => [r.response_id, r]));

    const seenKey = "bg2_seen_" + storageId();
    const prevSeen = LS.get(seenKey, null);
    seen = prevSeen ? Object.fromEntries(prevSeen.map((x) => [x, 1])) : Object.fromEntries(responses.map((r) => [r.response_id, 1]));
    if (!prevSeen) LS.set(seenKey, Object.keys(seen));

    recs = {};
    (w.annotations || []).forEach((a) => { if (respById[a.response_id]) recs[a.response_id] = normRec(a); });
    if (first) {
      queue = LS.get(qKey(), {});
      qVersion = Math.max(0, ...Object.values(queue).map(q => q.v || 0));
      lastSaved = (w.annotations || []).map(x => x.updated_at).filter(Boolean).sort().pop();
    }
    Object.entries(queue).forEach(([rid, q]) => { if (respById[rid]) recs[rid] = normRec({ response_id: rid, error_tags: recs[rid]?.error_tags, ...q.data }); });

    if (first) {
      syncViews = !DEMO && Object.hasOwn(w, "resume_view");
      const pending = syncViews && LS.get(pendingViewKey(), null);
      const view = pending || w.resume_view;
      if (syncViews && view && LANGS.some(l => l.key === view.tab)) {
        if (pending) pendingView = pending;
        restorePosition(view);
      }
    }
    const saved = LS.get("bg2_pos_" + storageId(), {});
    LANGS.forEach((L) => {
      const list = listFor(L.key);
      if (!list.length) return;
      cur[L.key] = (saved[L.key] && respById[saved[L.key]]) ? saved[L.key]
        : (list.find((r) => !isDone(recs[r.response_id])) || list[0]).response_id;
    });
    lang = LS.get("bg2_tab_" + storageId(), lang);
    if (!listFor(lang).length) lang = (LANGS.find((L) => listFor(L.key).length) || LANGS[0]).key;

    renderShell(); renderAll();
    if (first) {
      startTimers();
      if (!LS.get("bg2_guide_seen_" + storageId(), false)) { showGuide(); LS.set("bg2_guide_seen_" + storageId(), true); }
      else {
        const done = responses.filter((x) => isDone(recs[x.response_id])).length;
        const started = responses.filter((x) => isStarted(recs[x.response_id])).length;
        if (started) toast(`👋 Welcome back — ${done} of ${responses.length} responses finished. Continuing where you left off.`);
      }
      flushQueue();
    }
  }

  function normRec(a) {
    return {
      response_id: a.response_id,
      visual: a.visual ?? null, knowledge: a.knowledge ?? null, reasoning: a.reasoning ?? null, language: a.language ?? null,
      error_tags: tags.normalize(a.error_tags),
      flag: !!a.flag, unsure: !!a.unsure, comment: a.comment || "",
      highlights: Array.isArray(a.highlights) ? a.highlights : [],
      text_hash: a.text_hash || null, seconds: a.seconds || 0, updated_at: a.updated_at || null,
    };
  }
  function rec(rid) {
    if (!recs[rid]) recs[rid] = normRec({ response_id: rid, text_hash: respById[rid].text_hash });
    return recs[rid];
  }
  const isDone = (r) => !!r && DIMS.every((d) => r[d.key] != null);
  const isStarted = (r) => !!r && (DIMS.some((d) => r[d.key] != null) || r.highlights.length || r.error_tags.length || r.comment || r.flag || r.unsure);
  const listFor = (L) => responses.filter((r) => r.lang === L);
  const probResponses = (uid, L) => responses.filter((r) => r.uid === uid && r.lang === L);
  const curResp = () => respById[cur[lang]];
  const showModel = (r) => !!(CFG.SHOW_MODEL_NAMES && r && r.model);
  const respName = (r) => "Response " + r.label + (showModel(r) ? " · " + r.model : "");

  // Per-response editing. Snapshots own their highlights so later edits
  // cannot change either a queued save or an undo state.
  const edits = new Map();
  const copyState = r => JSON.parse(JSON.stringify(payload(r)));
  function signature(r) {
    const state = copyState(normRec(r));
    delete state.seconds;
    state.highlights.forEach(h => delete h.lost);
    return JSON.stringify(state);
  }
  function editStack(rid) {
    if (!edits.has(rid)) edits.set(rid, {undo: [], redo: [], typedAt: 0});
    return edits.get(rid);
  }
  function refreshHistoryButtons() {
    if (!$("#undo") || !curResp()) return;
    const stack = editStack(cur[lang]);
    for (const direction of ["undo","redo"]) $("#" + direction).disabled = !stack[direction].length;
  }
  function checkpoint(r, typing = false) {
    const stack = editStack(r.response_id);
    if (!typing || !stack.typedAt || Date.now() - stack.typedAt > 900) {
      stack.undo.push(copyState(r));
      if (stack.undo.length > 60) stack.undo.shift();
    }
    stack.typedAt = typing ? Date.now() : 0;
    stack.redo.length = 0;
    refreshHistoryButtons();
  }
  function applyState(state) {
    const rid = cur[lang], r = rec(rid);
    const elapsed = r.seconds;
    Object.assign(r, copyState(normRec(state)), { seconds: elapsed });
    markDirty(rid); hideBar(); hidePop();
    const scroll = $("#mid").scrollTop;
    renderTabs(); renderLeft(); renderMid(); renderRight();
    $("#mid").scrollTop = scroll;
  }
  function moveEdit(direction) {
    const rid = cur[lang], stack = editStack(rid);
    if (!stack[direction].length) return;
    stack.typedAt = 0;
    stack[direction === "undo" ? "redo" : "undo"].push(copyState(rec(rid)));
    applyState(stack[direction].pop());
  }
  async function showVersions() {
    const rid = cur[lang];
    openModal("<h2>Version history</h2><p>Loading saved annotations…</p>");
    try {
      const versions = await API.history(annotatorId, rid);
      if (rid !== cur[lang] || $("#modal").classList.contains("hidden")) return;
      const current = signature(rec(rid));
      let last = current;
      const earlier = versions.filter(v => {
        const id = signature(v), different = id !== last;
        last = id;
        return different;
      });
      const items = earlier.map((v,i) => `
        <div class="version">
          <div><strong>${esc(new Date(v.updated_at).toLocaleString())}</strong>
          <p>${DIMS.map(d => esc(d.label) + " " + (v[d.key] ?? "–")).join(" · ")}</p>
          <p>${v.highlights.length} highlights</p>
          ${v.error_tags?.length ? `<p>${esc(tags.describe(v.error_tags))}</p>` : ""}
          ${v.comment ? `<p class="bn">${esc(v.comment)}</p>` : ""}
          ${v.highlights.length ? `<details><summary>Highlight text</summary>${v.highlights.map(h => `<p class="bn">${esc(h.dim)} · ${esc(h.text)}</p>`).join("")}</details>` : ""}
          </div><button class="btn small" data-version="${i}">Restore</button>
        </div>`).join("");
      openModal(`<h2>Version history</h2><p>${esc(respName(curResp()))}</p>
        <p>${items ? "Restore an earlier annotation as a new edit. You can undo the change." : "No earlier saved annotations for this response."}</p>${items}`);
      document.querySelectorAll("#modal [data-version]").forEach(b => b.onclick = () => {
        if (rid !== cur[lang]) return;
        checkpoint(rec(rid)); closeModal(); applyState(earlier[+b.dataset.version]);
        toast("Version restored. Use Undo to revert.");
      });
    } catch (e) {
      openModal("<h2>History unavailable</h2><p>Try again after reconnecting. Your current work is unchanged.</p>");
    }
  }

  /* =================== saving =================== */
  // text_hash records which version of the response text the annotator saw.
  // It is only updated when they explicitly confirm a changed text (ackChanged).
  function markDirty(rid) {
    const r = rec(rid);
    if (!r.text_hash) r.text_hash = respById[rid].text_hash;
    queue[rid] = { data: copyState(r), v: ++qVersion };
    LS.set(qKey(), queue);
    setPill();
    clearTimeout(markDirty._t);
    markDirty._t = setTimeout(flushQueue, 600);
  }
  function payload(r) {
    return { visual: r.visual, knowledge: r.knowledge, reasoning: r.reasoning, language: r.language,
             error_tags: r.error_tags, flag: r.flag, unsure: r.unsure, comment: r.comment, highlights: r.highlights,
             text_hash: r.text_hash, seconds: Math.round(r.seconds || 0) };
  }
  function flushQueue() {
    if (inFlight) return inFlight;
    clearTimeout(retryTimer); retryTimer = null;
    inFlight = drain().finally(() => {
      inFlight = null;
      if (Object.keys(queue).length) retryTimer = setTimeout(flushQueue, retryMs || 600);
      setPill();
    });
    return inFlight;
  }
  async function drain() {
    lastError = ""; setPill();
    for (const rid of Object.keys(queue)) {
      const item = queue[rid];
      if (!item) continue;
      try {
        const res = await API.save(annotatorId, rid, item.data);
        if (!res || !res.ok) throw Error("Save was not confirmed");
        if (queue[rid] === item) {
          delete queue[rid];
          if (Object.keys(queue).length) LS.set(qKey(), queue);
          else LS.del(qKey());
        }
        lastSaved = res.updated_at || new Date().toISOString();
        if (recs[rid]) recs[rid].updated_at = lastSaved;
        retryMs = 0;
      } catch (e) {
        lastError = e.message || String(e);
        retryMs = Math.min(retryMs ? retryMs * 2 : 3000, 60000);
        break;
      }
    }
  }
  function setPill() {
    const p = $("#pill"); if (!p) return;
    const n = Object.keys(queue).length;
    const stamp = lastSaved ? new Date(lastSaved).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"}) : "";
    p.title = lastError || (lastSaved ? new Date(lastSaved).toLocaleString() : "");
    if (storageErrors.size) {
      p.className = "pill err";
      p.textContent = "Browser storage failed · Back up now";
      p.title = "Download a progress file from Menu before closing. Free browser space and try Save progress.";
    } else if (viewError) {
      p.className = "pill err";
      p.textContent = "Position sync pending · Retrying";
    } else if (n && lastError) {
      p.className = "pill err";
      p.textContent = lastError.startsWith("Observation save unconfirmed") ?
        "Observations pending · Check database update" : n + " pending · Retrying";
    } else if (n || pendingView) {
      p.className = "pill busy"; p.textContent = "Saving…";
    } else {
      p.className = "pill ok";
      p.textContent = (DEMO ? "Saved locally" : "Synced") + (stamp ? " · " + stamp : "");
    }
  }
  async function saveNow(announce) {
    commitTime();
    const r = curResp(); if (r && isStarted(recs[r.response_id])) markDirty(r.response_id);
    clearTimeout(markDirty._t);
    savePos(); saveView();
    if (storageErrors.has(sessionKey)) LS.set(sessionKey, annotatorId);
    if (storageErrors.has("bg2_tab_" + storageId())) LS.set("bg2_tab_" + storageId(), lang);
    if (inFlight) await inFlight;
    if (Object.keys(queue).length) await flushQueue();
    if (syncViews) {
      if (viewFlight) await viewFlight;
      if (pendingView) await flushView();
      if (pendingView) {
        toast("Position sync pending. Retry Save progress before signing out.", "err");
        return false;
      }
    }
    if (storageErrors.size) {
      toast("Browser storage failed. Download a JSON backup before leaving.", "err");
      return false;
    }
    if (Object.keys(queue).length) {
      toast("Changes pending. Keep this tab open to retry or download a backup.", "err");
      return false;
    }
    setPill();
    if (announce) toast(DEMO ? "Progress saved in this browser." : "Progress saved to your account.");
    return true;
  }
  function toast(msg, kind) {
    let t = $("#toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
    t.className = "toast " + (kind || "ok"); t.textContent = msg;
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 4500);
  }
  window.addEventListener("beforeunload", (e) => {
    commitTime(); saveView();
    if (Object.keys(queue).length || storageErrors.size) { flushQueue(); e.preventDefault(); e.returnValue = ""; }
  });

  window.addEventListener("online", () => { if (annotatorId) { flushQueue(); flushView(); } });
  window.addEventListener("pagehide", saveView);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && curResp()) { saveView(); flushView(); if (Object.keys(queue).length) flushQueue(); }
  });

  /* =================== timers: time-on-task + new-data poll =================== */
  let shownAt = Date.now();
  function commitTime() {
    const r = curResp(); if (!r) return;
    const now = Date.now();
    const active = document.visibilityState === "visible" && now - lastActive < 120000;
    if (active) rec(r.response_id).seconds = (rec(r.response_id).seconds || 0) + (now - shownAt) / 1000;
    shownAt = now;
  }
  function startTimers() {
    ["mousemove", "keydown", "scroll", "touchstart"].forEach((ev) => document.addEventListener(ev, () => (lastActive = Date.now()), { passive: true, capture: true }));
    setInterval(commitTime, 5000);
    setInterval(async () => {
      try {
        const s = await API.stamp(annotatorId);
        if (s && stamp && (s.n !== stamp.n || s.t !== stamp.t)) showNewBanner(s.n - stamp.n);
      } catch (e) {}
    }, (CFG.POLL_SECONDS || 90) * 1000);
  }
  function showNewBanner(diff) {
    const b = $("#newBanner"); if (!b) return;
    b.innerHTML = `The response set has changed${diff > 0 ? ` (${diff})` : ""}. Previous ratings are preserved. Reload to see the active problems.
      <button class="btn small primary" id="reloadData">Load now</button>`;
    b.classList.remove("hidden"); $(".layout").classList.add("with-banner");
    $("#reloadData").onclick = async () => { commitTime(); if (await saveNow(false)) await loadAll(false); };
  }

  /* =================== shell =================== */
  function renderShell() {
    $("#app").innerHTML = `
      <div class="top">
        <div class="brand">BanglaGeo · Reasoning Annotation<small>${esc(me.name && me.name !== me.id ? me.name + " · " + me.id : me.id)}${DEMO ? " · demo" : ""}</small></div>
        <div class="tabs" id="tabs"></div>
        <div class="spacer"></div>
        <span class="pill" id="pill" role="status" aria-live="polite"></span>
        <button class="btn primary" id="saveBtn" title="Save everything now (Ctrl/⌘+S). You can close the page and continue later.">💾 Save progress</button>
        <div class="menu"><button class="btn" id="menuBtn">☰ Menu</button>
          <div class="menu-list hidden" id="menuList">
            <button data-a="guide">📖 Guide &amp; shortcuts</button>
            <button data-a="csv">⬇ My annotations (CSV)</button>
            <button data-a="report">⬇ Colour report (HTML)</button>
            <button data-a="backup">💾 Download progress file (JSON)</button>
            <button data-a="restore">📂 Load progress file (JSON)</button>
            <button data-a="logout">↩ Save &amp; log out</button>
          </div></div>
      </div>
      <div class="banner new hidden" id="newBanner"></div>
      <div class="layout">
        <div class="col" id="left"></div>
        <div class="col" id="mid"></div>
        <div class="col" id="right"></div>
      </div>`;
    $("#menuBtn").onclick = (e) => { e.stopPropagation(); $("#menuList").classList.toggle("hidden"); };
    document.addEventListener("click", () => { const m = $("#menuList"); if (m) m.classList.add("hidden"); });
    $("#menuList").onclick = (e) => {
      const a = e.target.closest("button") && e.target.closest("button").dataset.a;
      if (a === "guide") showGuide();
      if (a === "csv") downloadCSV();
      if (a === "report") downloadReport();
      if (a === "backup") downloadBackup();
      if (a === "restore") pickBackup();
      if (a === "logout") saveNow().then(ok => { if (ok && LS.del(sessionKey)) { activeView = null; location.reload(); } });
    };
    $("#saveBtn").onclick = () => saveNow(true);
    setPill();
  }

  function renderTabs() {
    $("#tabs").innerHTML = LANGS.map((L) => {
      const list = listFor(L.key); const done = list.filter((r) => isDone(recs[r.response_id])).length;
      return `<button class="tab ${L.key === lang ? "on" : ""}" data-l="${L.key}" ${list.length ? "" : "disabled"}>${esc(L.label)}
        <span class="cnt">${done}/${list.length}</span></button>`;
    }).join("");
    $("#tabs").querySelectorAll(".tab").forEach((b) => (b.onclick = () => switchTab(b.dataset.l)));
  }
  function switchTab(L) {
    if (L === lang || !listFor(L).length) return;
    commitTime(); leaveResponse();
    lang = L; LS.set("bg2_tab_" + storageId(), lang); focusDim = null; hideBar(); hidePop();
    renderAll();
  }

  // Retain the last reading position for each tab and response.
  let activeView = null, viewTimer = null;
  let syncViews = false, pendingView = null, viewFlight = null, viewError = false, syncTimer;
  const pendingViewKey = () => "bg2_view_pending_" + storageId();
  function restorePosition(view) {
    const valid = {};
    for (const {key} of LANGS) {
      const rid = view.position?.[key];
      if (respById[rid]?.lang !== key) continue;
      valid[key] = rid;
      const v = view.views?.[rid];
      if (v && Array.isArray(v.folds)) LS.set(viewKey(rid), v);
    }
    if (valid[view.tab]) {
      LS.set("bg2_pos_" + storageId(), valid);
      LS.set("bg2_tab_" + storageId(), view.tab);
    }
  }
  function scheduleSync() {
    if (!syncViews || !activeView) return;
    const views = {};
    for (const rid of Object.values(cur)) views[rid] = LS.get(viewKey(rid), null);
    pendingView = {position: {...cur}, tab: lang, views};
    LS.set(pendingViewKey(), pendingView);
    clearTimeout(syncTimer);
    syncTimer = setTimeout(flushView, 900);
    setPill();
  }
  function flushView() {
    if (!syncViews || !pendingView || viewFlight) return viewFlight;
    clearTimeout(syncTimer);
    const item = pendingView;
    viewFlight = API.resume(annotatorId, item).then(result => {
      if (!result?.ok) throw Error("Position not saved");
      viewError = false;
      if (pendingView === item) { pendingView = null; LS.del(pendingViewKey()); }
    }).catch(() => { viewError = true; }).finally(() => {
      viewFlight = null;
      if (pendingView) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(flushView, viewError ? 5000 : 900);
      }
      setPill();
    });
    return viewFlight;
  }
  function viewKey(rid) { return "bg2_view_" + storageId() + ":" + rid; }
  function saveView() {
    clearTimeout(viewTimer);
    if (!activeView || !$("#mid")) return;
    const folds = [...document.querySelectorAll("#sol .fold:not(.collapsed)")].map(el => el.dataset.fold);
    LS.set(viewKey(activeView), { mid: $("#mid").scrollTop, left: $("#left").scrollTop,
      right: $("#right").scrollTop, page: window.scrollY, dim: focusDim, folds });
    scheduleSync();
  }
  function scheduleView() {
    clearTimeout(viewTimer);
    viewTimer = setTimeout(saveView, 120);
  }
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  window.addEventListener("scroll", scheduleView, {passive: true});
  function renderAll() {
    const rid = cur[lang];
    activeView = rid;
    const saved = LS.get(viewKey(rid), null) || {};
    focusDim = DIM[saved.dim] ? saved.dim : null;
    renderSolution.open = Object.fromEntries((Array.isArray(saved.folds) ? saved.folds : []).map(key => [key, true]));
    renderTabs(); renderLeft(); renderMid(); renderRight(); savePos(); shownAt = Date.now();
    for (const id of ["left","mid","right"]) {
      const panel = $("#" + id);
      panel.onscroll = scheduleView;
      panel.scrollTop = saved[id] || 0;
    }
    window.scrollTo(0, saved.page || 0);
    scheduleSync();
    const img = $("#diag img");
    if (img && !img.complete && (saved.page || saved.left)) {
      img.addEventListener("load", () => {
        if (activeView !== rid || !img.isConnected) return;
        $("#left").scrollTop = saved.left || 0;
        if (saved.page) window.scrollTo(0, saved.page);
      }, {once:true});
    }
  }
  function savePos() { const s = LS.get("bg2_pos_" + storageId(), {}); s[lang] = cur[lang]; LS.set("bg2_pos_" + storageId(), s); }

  /* =================== left: problem =================== */
  function diagramURL(name) {
    if (!name) return "";
    if (CFG.DIAGRAM_BASE) return CFG.DIAGRAM_BASE.replace(/\/?$/, "/") + encodeURIComponent(name);
    if (DEMO) return "demo/diagrams/" + encodeURIComponent(name);
    return CFG.SUPABASE_URL.replace(/\/$/, "") + "/storage/v1/object/public/diagrams/" + encodeURIComponent(name);
  }
  function renderLeft() {
    const r = curResp(); const p = probByUid[r.uid];
    const pIdx = problems.findIndex((x) => x.uid === p.uid);
    const siblings = probResponses(p.uid, lang);
    const img = diagramURL(p.diagram);
    const plist = problems.map((q, i) => {
      const rs = probResponses(q.uid, lang); if (!rs.length) return "";
      const d = rs.filter((x) => isDone(recs[x.response_id])).length;
      return `<div class="pi ${q.uid === p.uid ? "cur" : ""}" data-u="${esc(q.uid)}"><span>P${i + 1} · ${esc(q.topic || "")}</span><span class="st">${d}/${rs.length}${d === rs.length ? " ✓" : ""}</span></div>`;
    }).join("");
    $("#left").innerHTML = `
      <div class="card">
        <div class="kicker">Problem ${pIdx + 1}/${problems.length}<span class="tag">${esc(p.topic || "")}</span>${p.class_level ? `<span class="tag">${esc(p.class_level)}</span>` : ""}</div>
        <div class="problem-text bn" lang="bn">${esc(p.problem)}</div>
        ${p.options ? `<div class="opts bn">${esc(p.options)}</div>` : ""}
        ${img ? `<div class="diagram" id="diag" title="Click to enlarge"><img src="${img}" alt="diagram" onerror="this.parentNode.style.display='none'"></div>` : ""}
        <div class="gold"><b>Gold answer</b><span class="bn">${esc(p.gold_answer || "—")}</span></div>
      </div>
      <div class="card">
        <div class="kicker">Responses to this problem (${siblings.length})</div>
        <div class="chips">${siblings.map((s) => {
          const rr = recs[s.response_id];
          const cls = isDone(rr) ? "done" : isStarted(rr) ? "partial" : "";
          return `<button class="chip ${cls} ${s.response_id === r.response_id ? "cur" : ""}" data-r="${esc(s.response_id)}" title="${esc(respName(s))}">${s.label}
            ${!seen[s.response_id] ? '<span class="nw">new</span>' : ""}</button>`;
        }).join("")}</div>
        <div class="pnav">
          <button class="btn" id="pPrev" ${pIdx <= 0 ? "disabled" : ""}>← Previous problem</button>
          <button class="btn" id="pNext" ${pIdx >= problems.length - 1 ? "disabled" : ""}>Next problem →</button>
        </div>
        <details class="plist"><summary>All problems</summary>${plist}</details>
      </div>`;
    $("#left").querySelectorAll(".chip").forEach((c) => (c.onclick = () => goTo(c.dataset.r)));
    $("#left").querySelectorAll(".pi").forEach((c) => (c.onclick = () => goProblem(c.dataset.u)));
    $("#pPrev").onclick = () => goProblem(problems[pIdx - 1].uid);
    $("#pNext").onclick = () => goProblem(problems[pIdx + 1].uid);
    const dg = $("#diag"); if (dg) dg.onclick = () => openModal(`<img src="${img}" alt="diagram">`, true);
  }
  function goProblem(uid) {
    const rs = probResponses(uid, lang); if (!rs.length) return;
    goTo((rs.find((x) => !isDone(recs[x.response_id])) || rs[0]).response_id);
  }

  /* =================== middle: solution text =================== */
  function renderMid() {
    const r = curResp(); const R = rec(r.response_id);
    relocateHighlights(r, R);
    const changed = R.text_hash && R.text_hash !== r.text_hash && isStarted(R);
    $("#mid").innerHTML = `
      <div class="card">
        <div class="resp-head">
          <h2>Response ${esc(r.label)}</h2>
          ${showModel(r) ? `<span class="tag model-tag" title="Model">Model · ${esc(r.model)}</span>` : ""}
          <span class="tag">${esc((LANGS.find((L) => L.key === lang) || {}).label || lang)}</span>
          ${!seen[r.response_id] ? '<span class="tag" style="background:#ecfdf5;color:#059669">new</span>' : ""}
        </div>
        ${changed ? `<div class="banner warn" style="margin:10px 0 0">⚠ This response's text changed after you annotated it (the model was re-run).
          Please re-check your highlights and scores.<button class="btn small" id="ackChanged">✓ I've checked</button></div>` : ""}
        <div class="edit-actions" role="group" aria-label="Edit this annotation">
          <button class="btn small" id="undo" title="Ctrl or Command + Z">↶ Undo</button>
          <button class="btn small" id="redo" title="Ctrl or Command + Shift + Z">↷ Redo</button>
          <button class="btn small" id="versions">Version history</button>
        </div>
        <div class="sol bn" id="sol"></div>
        <div class="hint">Select text, then press a <b>V/K/R/L</b> button (or the <kbd>V</kbd><kbd>K</kbd><kbd>R</kbd><kbd>L</kbd> keys) to highlight it.
          Click a highlight to change its dimension or delete it.</div>
      </div>`;
    renderSolution();
    $("#undo").onclick = () => moveEdit("undo");
    $("#redo").onclick = () => moveEdit("redo");
    $("#versions").onclick = showVersions;
    const ack = $("#ackChanged");
    if (ack) ack.onclick = () => { checkpoint(R); R.text_hash = r.text_hash; markDirty(r.response_id); renderMid(); };
    refreshHistoryButtons();
  }

  // highlights whose text no longer matches (response re-run) are moved to the nearest match
  function relocateHighlights(r, R) {
    const raw = r.output || "";
    R.highlights.forEach((h) => {
      h.lost = false;
      if (raw.slice(h.start, h.end) === h.text) return;
      let best = -1, bd = Infinity, i = raw.indexOf(h.text);
      while (i >= 0 && h.text) { const d = Math.abs(i - h.start); if (d < bd) { bd = d; best = i; } i = raw.indexOf(h.text, i + 1); }
      if (best >= 0) { h.start = best; h.end = best + h.text.length; } else h.lost = true;
    });
  }

  // fold runs of repeated lines / blocks (degenerate loops) — offsets are untouched
  function foldRanges(raw) {
    const lines = []; let pos = 0;
    raw.split("\n").forEach((ln) => { const t = ln.trim().replace(/^\d+[.)]\s*/, ""); if (t) lines.push({ t, s: pos, e: pos + ln.length }); pos += ln.length + 1; });
    const out = []; let i = 0;
    while (i < lines.length) {
      let best = null;
      for (let k = 1; k <= 6 && i + 2 * k <= lines.length; k++) {
        let reps = 1;
        while (i + (reps + 1) * k <= lines.length) {
          let same = true; for (let j = 0; j < k; j++) if (lines[i + j].t !== lines[i + reps * k + j].t) { same = false; break; }
          if (!same) break; reps++;
        }
        if (reps >= 3 && (!best || reps * k > best.reps * best.k)) best = { k, reps };
      }
      if (best) {
        const s = lines[i + best.k].s, e = lines[i + best.reps * best.k - 1].e;
        out.push({ s, e, n: best.reps - 1 });
        i += best.reps * best.k;
      } else i++;
    }
    return out;
  }

  function renderSolution() {
    const r = curResp(); const R = rec(r.response_id);
    const raw = r.output || ""; const n = raw.length;
    const hls = R.highlights.filter((h) => !h.lost);
    const folds = foldRanges(raw);
    const cuts = new Set([0, n]);
    // Keep delimiter text in the DOM so Range offsets still match saved highlights.
    const delimiters = new Set();
    for (const match of raw.matchAll(/\\[\[\]]/g)) {
      const start = match.index;
      cuts.add(start); cuts.add(start + 2);
      delimiters.add(start); delimiters.add(start + 1);
    }
    hls.forEach((h) => { cuts.add(Math.max(0, Math.min(n, h.start))); cuts.add(Math.max(0, Math.min(n, h.end))); });
    folds.forEach((f) => { cuts.add(f.s); cuts.add(f.e); });
    const pts = [...cuts].sort((a, b) => a - b);
    const openFold = renderSolution.open || {};
    let html = "", fi = 0, inFold = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1]; if (a === b) continue;
      while (fi < folds.length && folds[fi].e <= a) fi++;
      const f = folds[fi] && folds[fi].s <= a && b <= folds[fi].e ? folds[fi] : null;
      if (inFold && inFold !== f) { html += "</span>"; inFold = null; }
      if (f && inFold !== f) {
        const key = r.response_id + "@" + f.s;
        html += `<span class="fold ${openFold[key] ? "" : "collapsed"}" data-fold="${esc(key)}" data-label="↻ This part is repeated ${f.n} more times — click to show">`;
        inFold = f;
      }
      const covering = R.highlights.map((h, idx) => ({ h, idx })).filter((x) => !x.h.lost && x.h.start <= a && x.h.end >= b);
      const seg = esc(raw.slice(a, b)).replace(/\r/g, "&#13;");
      if (delimiters.has(a)) {
        html += `<span hidden>${seg}</span>`;
        continue;
      }
      if (covering.length) {
        const top = DIM[covering[covering.length - 1].h.dim];
        const title = covering.map((x) => DIM[x.h.dim].label).join(" + ");
        html += `<mark class="${covering.length > 1 ? "multi" : ""}" data-idx="${covering.map((x) => x.idx).join(",")}" title="${esc(title)} — click to change / delete"
          style="background:${top.soft};box-shadow:inset 0 -2.5px 0 ${top.color}">${seg}</mark>`;
      } else html += `<span>${seg}</span>`;
    }
    if (inFold) html += "</span>";
    const sol = $("#sol"); sol.innerHTML = html;
    sol.querySelectorAll(".fold").forEach((el) => (el.onclick = (e) => {
      if (e.target !== el) return;
      const o = renderSolution.open = renderSolution.open || {}; o[el.dataset.fold] = !o[el.dataset.fold];
      el.classList.toggle("collapsed"); scheduleView();
    }));
    sol.querySelectorAll("mark").forEach((m) => (m.onclick = (e) => {
      const sel = window.getSelection(); if (sel && !sel.isCollapsed) return;
      e.stopPropagation(); openPop(m, m.dataset.idx.split(",").map(Number));
    }));
  }

  /* ---------- selection -> floating bar ---------- */
  let pendingSel = null;
  function offsetIn(container, node, off) {
    const rg = document.createRange(); rg.selectNodeContents(container); rg.setEnd(node, off);
    return rg.toString().length;
  }
  function readSelection() {
    const sol = $("#sol"); const sel = window.getSelection();
    if (!sol || !sel || sel.isCollapsed || !sel.rangeCount) return null;
    const rg = sel.getRangeAt(0);
    if (!sol.contains(rg.startContainer) || !sol.contains(rg.endContainer)) return null;
    let s = offsetIn(sol, rg.startContainer, rg.startOffset), e = offsetIn(sol, rg.endContainer, rg.endOffset);
    if (s > e) [s, e] = [e, s];
    const raw = curResp().output || "";
    [s, e] = snapGraphemes(raw, s, e);
    while (s < e && /\s/.test(raw[s])) s++;
    while (e > s && /\s/.test(raw[e - 1])) e--;
    if (e - s < 1) return null;
    return { start: s, end: e, rect: rg.getBoundingClientRect() };
  }
  // never cut a Bangla letter (consonant + vowel sign / hasanta) in half
  function snapGraphemes(raw, s, e) {
    if (!window.Intl || !Intl.Segmenter) return [s, e];
    const from = Math.max(0, s - 12), seg = new Intl.Segmenter("bn", { granularity: "grapheme" });
    let ns = s, ne = e;
    for (const g of seg.segment(raw.slice(from, Math.min(raw.length, e + 12)))) {
      const a = from + g.index, b = a + g.segment.length;
      if (a < s && s < b) ns = a;
      if (a < e && e < b) ne = b;
    }
    return [ns, ne];
  }
  function showBarForSelection() {
    const s = readSelection(); if (!s) { hideBar(); return; }
    pendingSel = s;
    const bar = $("#hlbar");
    bar.innerHTML = DIMS.map((d) => `<button data-k="${d.key}" style="background:${d.color}" title="${esc(d.label)}">${d.short} · ${esc(d.label)}</button>`).join("")
      + `<button class="x" title="Cancel">✕</button>`;
    bar.classList.remove("hidden");
    const bw = bar.offsetWidth, bh = bar.offsetHeight;
    let left = Math.max(8, Math.min(s.rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - bw - 8));
    let top = s.rect.top + window.scrollY - bh - 8; if (s.rect.top < bh + 70) top = s.rect.bottom + window.scrollY + 8;
    bar.style.left = left + "px"; bar.style.top = top + "px";
    bar.querySelectorAll("button").forEach((b) => (b.onmousedown = (e) => e.preventDefault()));
    bar.querySelectorAll("button").forEach((b) => (b.onclick = () => { if (b.dataset.k) addHighlight(b.dataset.k); else { window.getSelection().removeAllRanges(); hideBar(); } }));
  }
  function hideBar() { pendingSel = null; const b = $("#hlbar"); if (b) b.classList.add("hidden"); }
  function addHighlight(dim) {
    const s = pendingSel || readSelection(); if (!s) return;
    const r = curResp(); const R = rec(r.response_id); const raw = r.output || "";
    if (!R.highlights.some((h) => h.dim === dim && h.start === s.start && h.end === s.end)) {
      checkpoint(R);
      R.highlights.push({ dim, start: s.start, end: s.end, text: raw.slice(s.start, s.end) });
    }
    window.getSelection().removeAllRanges(); hideBar();
    markDirty(r.response_id); renderSolution(); renderRight();
  }
  let selTimer = null;
  document.addEventListener("mouseup", (e) => { if ($("#hlbar").contains(e.target)) return; setTimeout(showBarForSelection, 10); });
  document.addEventListener("keyup", (e) => { if (e.shiftKey) setTimeout(showBarForSelection, 10); });
  document.addEventListener("selectionchange", () => { clearTimeout(selTimer); selTimer = setTimeout(() => {
    const s = window.getSelection(); if (s && !s.isCollapsed && "ontouchstart" in window) showBarForSelection();
    if (!s || s.isCollapsed) { if (!$("#hlbar").matches(":hover")) hideBar(); }
  }, 450); });

  /* ---------- popover on an existing highlight ---------- */
  function openPop(anchor, idxs) {
    const r = curResp(); const R = rec(r.response_id);
    const pop = $("#pop");
    pop.innerHTML = `<div style="font-weight:600;margin-bottom:6px">Highlights on this text</div>` + idxs.map((i) => {
      const h = R.highlights[i]; const d = DIM[h.dim];
      return `<div class="pr" style="--c:${d.color};--cs:${d.soft}">
        <div class="t bn">${esc(h.text)}</div>
        <div class="row">${DIMS.map((x) => `<button data-i="${i}" data-k="${x.key}" class="${x.key === h.dim ? "on" : ""}"
          style="${x.key === h.dim ? `background:${x.color};border-color:${x.color}` : `color:${x.color}`}" title="${esc(x.label)}">${x.short}</button>`).join("")}
          <button class="del" data-del="${i}">🗑 Delete</button></div></div>`;
    }).join("") + `<button class="btn small" id="popClose" style="width:100%">Close</button>`;
    pop.classList.remove("hidden");
    const rc = anchor.getBoundingClientRect();
    let left = Math.min(rc.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8);
    pop.style.left = Math.max(8, left) + "px"; pop.style.top = (rc.bottom + window.scrollY + 6) + "px";
    pop.querySelectorAll("button[data-k]").forEach((b) => (b.onclick = () => {
      checkpoint(R); R.highlights[+b.dataset.i].dim = b.dataset.k; markDirty(r.response_id); renderSolution(); renderRight(); hidePop();
    }));
    pop.querySelectorAll("button[data-del]").forEach((b) => (b.onclick = () => {
      checkpoint(R); R.highlights.splice(+b.dataset.del, 1); markDirty(r.response_id); renderSolution(); renderRight(); hidePop();
    }));
    $("#popClose").onclick = hidePop;
  }
  function hidePop() { const p = $("#pop"); if (p) p.classList.add("hidden"); }
  document.addEventListener("mousedown", (e) => { const p = $("#pop"); if (p && !p.contains(e.target) && !e.target.closest("mark")) hidePop(); });

  /* =================== right: scores =================== */
  function renderRight() {
    const r = curResp(); const R = rec(r.response_id);
    const list = listFor(lang); const i = list.findIndex((x) => x.response_id === r.response_id);
    $("#right").innerHTML = `<div class="card">
      <div class="kicker" style="margin-bottom:8px">Score · ${i + 1}/${list.length}</div>
      ${DIMS.map((d) => {
        const v = R[d.key]; const mine = R.highlights.map((h, idx) => ({ h, idx })).filter((x) => x.h.dim === d.key);
        return `<div class="dim ${focusDim === d.key ? "focus" : ""}" style="--c:${d.color};--cs:${d.soft}" data-d="${d.key}">
          <div class="dh"><span class="sw"></span>${esc(d.label)}<kbd class="key">${d.short}</kbd></div>
          <div class="q">${esc(d.question)}</div>
          <div class="lv">${[2, 1, 0].map((n) => `<button data-n="${n}" class="${v === n ? "on" : ""}">${n}<small>${n === 2 ? "no error" : n === 1 ? "partial" : "severe"}</small></button>`).join("")}</div>
          <div class="ldesc">${v != null ? esc(d.levels[v]) : ""}</div>
          ${(v === 0 || v === 1) && !mine.length ? `<div class="need-hl">✏️ Highlight where the error is in the text</div>` : ""}
          <div class="hls">${mine.map((x) => `<div class="hl-item ${x.h.lost ? "lost" : ""}">
            <span class="tx bn" data-flash="${x.idx}" title="${esc(x.h.text)}">${x.h.lost ? "⚠ Not found: " : ""}“${esc(x.h.text)}”</span>
            <button data-del="${x.idx}" title="Delete">✕</button></div>`).join("")}</div>
        </div>`;
      }).join("")}
      <fieldset class="observations">
        <legend>Response observations (optional)</legend>
        <div class="observation-hint">Select all that apply</div>
        ${tags.keys.map(key => `<label><input type="checkbox" name="error_tags" value="${key}"${R.error_tags.includes(key) ? " checked" : ""}>
          <span>${esc(tags.labels[key])}</span></label>`).join("")}
      </fieldset>
      <label for="comment" class="comment-label">Additional Comments (Optional)</label>
      <textarea id="comment" maxlength="5000" class="bn" placeholder="Add a note…">${esc(R.comment)}</textarea>
      <div class="navbtns"><button class="btn" id="prev" ${i <= 0 ? "disabled" : ""}>← Previous</button>
        <button class="btn primary" id="next">${i >= list.length - 1 ? "Finish ✓" : "Save & next →"}</button></div>
      <div class="hint">Shortcuts: pick <kbd>V</kbd>/<kbd>K</kbd>/<kbd>R</kbd>/<kbd>L</kbd> → <kbd>2</kbd>/<kbd>1</kbd>/<kbd>0</kbd>, <kbd>Enter</kbd> next, <kbd>[</kbd> previous, <kbd>Ctrl/⌘+S</kbd> save</div>
    </div>`;
    $("#right").querySelectorAll(".dim").forEach((el) => {
      const k = el.dataset.d;
      el.querySelectorAll(".lv button").forEach((b) => (b.onclick = () => setScore(k, +b.dataset.n)));
      el.querySelector(".dh").onclick = () => { focusDim = focusDim === k ? null : k; renderRight(); };
    });
    $("#right").querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => {
      checkpoint(R); R.highlights.splice(+b.dataset.del, 1); markDirty(r.response_id); renderSolution(); renderRight();
    }));
    $("#right").querySelectorAll("[data-flash]").forEach((b) => (b.onclick = () => flashHighlight(+b.dataset.flash)));
    $(".observations").onchange = () => {
      checkpoint(R);
      R.error_tags = Array.from(document.querySelectorAll(".observations input:checked"), el => el.value);
      markDirty(r.response_id);
      renderLeft();
    };
    $("#comment").oninput = (e) => { checkpoint(R, true); R.comment = e.target.value; markDirty(r.response_id); };
    $("#comment").onblur = () => { editStack(r.response_id).typedAt = 0; };
    $("#prev").onclick = () => step(-1);
    $("#next").onclick = () => step(1);
  }
  function setScore(k, n, toggle = true) {
    const r = curResp(); const R = rec(r.response_id);
    checkpoint(R); R[k] = toggle && R[k] === n ? null : n;          // clicking the same value again clears it
    focusDim = k; markDirty(r.response_id); renderRight(); renderTabs(); renderLeft();
  }
  function flashHighlight(idx) {
    const m = [...document.querySelectorAll("#sol mark")].find((x) => x.dataset.idx.split(",").includes(String(idx)));
    if (!m) return;
    const f = m.closest(".fold.collapsed"); if (f) f.classList.remove("collapsed");
    m.scrollIntoView({ block: "center", behavior: "smooth" });
    m.classList.remove("flash"); void m.offsetWidth; m.classList.add("flash");
  }

  /* =================== navigation =================== */
  function leaveResponse() {
    saveView();
    const r = curResp(); if (!r) return;
    const R = recs[r.response_id];
    if (R && isStarted(R)) markDirty(r.response_id);   // persists time-on-task too
  }
  function goTo(rid) {
    if (!respById[rid]) return;
    commitTime(); leaveResponse(); hideBar(); hidePop();
    seenNow(cur[lang]);
    cur[lang] = rid; focusDim = null;
    renderAll();
  }
  function seenNow(rid) {
    if (!rid || seen[rid]) return; seen[rid] = 1; LS.set("bg2_seen_" + storageId(), Object.keys(seen));
  }
  function step(d) {
    const list = listFor(lang); const i = list.findIndex((x) => x.response_id === cur[lang]);
    const j = i + d;
    if (j < 0) return;
    if (j >= list.length) {
      const left = list.filter((x) => !isDone(recs[x.response_id])).length;
      commitTime(); leaveResponse();
      openModal(left ? `<h2>${left} response${left > 1 ? "s" : ""} left in this tab</h2><p>Open the unfinished (yellow or white) responses from the list on the left.</p>`
                     : `<h2>🎉 This tab is complete!</h2><p>Thank you. If the other tab still has work, switch to it.</p>`);
      return;
    }
    goTo(list[j].response_id);
  }

  document.addEventListener("keydown", (e) => {
    if (!curResp() || !$("#modal").classList.contains("hidden")) { if (e.key === "Escape") closeModal(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") { e.preventDefault(); saveNow(true); return; }
    const tag = (e.target.tagName || "").toLowerCase();
    if (tag === "textarea" || (tag === "input" && e.target.type !== "checkbox")) return;
    if ((e.ctrlKey || e.metaKey) && ["z","y"].includes(e.key.toLowerCase())) {
      e.preventDefault();
      moveEdit(e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo");
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const dim = DIMS.find((d) => d.short.toLowerCase() === k);
    if (dim) {
      if (readSelection()) { addHighlight(dim.key); e.preventDefault(); return; }
      focusDim = dim.key; renderRight(); e.preventDefault(); return;
    }
    if ((k === "0" || k === "1" || k === "2") && focusDim) {
      const r = curResp(); setScore(focusDim, +k, false);
      const nx = DIMS[DIMS.findIndex((d) => d.key === focusDim) + 1];
      if (nx && rec(r.response_id)[nx.key] == null) { focusDim = nx.key; renderRight(); }
      e.preventDefault(); return;
    }
    if (e.key === "Enter") { step(1); e.preventDefault(); }
    if (e.key === "[") { step(-1); e.preventDefault(); }
    if (e.key === "]") { step(1); e.preventDefault(); }
    if (e.key === "Escape") { hideBar(); hidePop(); focusDim = null; renderRight(); }
  });

  /* =================== modal / guide =================== */
  function openModal(html, bare) {
    const m = $("#modal");
    m.innerHTML = bare ? html : `<div class="box">${html}<div style="text-align:right;margin-top:14px"><button class="btn primary" id="mClose">OK</button></div></div>`;
    m.classList.remove("hidden");
    m.onclick = (e) => { if (e.target === m || bare) closeModal(); };
    const c = $("#mClose"); if (c) c.onclick = closeModal;
  }
  function closeModal() { $("#modal").classList.add("hidden"); }
  function showGuide() {
    openModal(`<h2>Guide</h2>
      <p><b>Undo / Redo</b> work on the current response. Use Ctrl or ⌘ with Z to undo and Shift + Z to redo. In the comment box, these keys edit text. Use <b>Version history</b> to restore an earlier save, including its observations, comments and highlights.</p>
      <p>Check the save status before leaving. In demo mode, progress stays in this browser. Use Menu → Download progress file for a backup.</p>
      <p>For each problem you will see solutions from several AI models${CFG.SHOW_MODEL_NAMES ? " (the model name is shown above each response)" : ". Model names are hidden (Response A, B, C…)"}, and the order is different for every annotator.
      The <b>two tabs</b> at the top hold Bangla and English reasoning separately; please do both.</p>
      <ol>
        <li>On the left, read the problem, the diagram (click to enlarge) and the correct answer.</li>
        <li>In the middle, read the model's solution.</li>
        <li>On the right, give each of the 4 dimensions a <b>2 / 1 / 0</b> (2 = no error, 1 = partial error, 0 = severe error).</li>
        <li><b>If you give 1 or 0</b>, select the wrong part of the text and press that dimension's button (highlight).
            Click a highlight to change its dimension or delete it. The ✕ in the list on the right also deletes it.</li>
      </ol>
      <table class="rub"><tr><th>Dimension</th><th>2</th><th>1</th><th>0</th></tr>
        ${DIMS.map((d) => `<tr><td><b style="color:${d.color}">${esc(d.label)}</b><br><small>${esc(d.question)}</small></td>
          <td>${esc(d.levels[2])}</td><td>${esc(d.levels[1])}</td><td>${esc(d.levels[0])}</td></tr>`).join("")}</table>
      <p><b>Shortcuts:</b> pick a dimension with <kbd>V</kbd> <kbd>K</kbd> <kbd>R</kbd> <kbd>L</kbd>, then press <kbd>2</kbd>/<kbd>1</kbd>/<kbd>0</kbd>.
        With text selected, <kbd>V</kbd>/<kbd>K</kbd>/<kbd>R</kbd>/<kbd>L</kbd> highlights it in that dimension.
        <kbd>Enter</kbd> = next, <kbd>[</kbd> = previous, <kbd>Ctrl/⌘+S</kbd> = save. Clicking the same score again clears it.</p>
      <p><b>Saving &amp; continuing later:</b> every change is saved automatically${DEMO ? " in this browser" : " to the server"} (green "✓ All saved" at the top).
        You can also press <b>💾 Save progress</b> at any time. To continue later, come back and enter the <b>same annotator ID</b> —
        you will return to the response you were on. ${DEMO ? "To move your work to another computer or browser, use ☰ Menu → <b>Download progress file</b>, then <b>Load progress file</b> there." : "If the internet drops, your work waits in the browser and is sent automatically later."}
        A notice appears at the top when new model responses are added.</p>`);
  }

  /* =================== downloads =================== */
  function evidence(R, k) { return R.highlights.filter((h) => h.dim === k).map((h) => h.text).join("  |  "); }
  function downloadCSV() {
    commitTime();
    const cols = ["annotator", "lang", "problem_no", "uid", "response", ...(CFG.SHOW_MODEL_NAMES ? ["model"] : []), "response_id", ...DIMS.map((d) => d.key), "flag", "unsure", "comment", ...tags.columns,
      ...DIMS.map((d) => d.key + "_evidence"), "highlights", "seconds", "updated_at"];
    const q = (v) => { if (v == null) return ""; if (typeof v === "object") v = JSON.stringify(v); v = String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const lines = [cols.join(",")];
    responses.forEach((r) => {
      const R = recs[r.response_id]; if (!isStarted(R)) return;
      const row = { annotator: me.id, lang: r.lang, problem_no: problems.findIndex((p) => p.uid === r.uid) + 1, uid: r.uid,
        response: r.label, model: r.model, response_id: r.response_id, ...tags.exportFields(R.error_tags), flag: R.flag, unsure: R.unsure, comment: R.comment,
        highlights: R.highlights.map(({ dim, start, end, text }) => ({ dim, start, end, text })),
        seconds: Math.round(R.seconds || 0), updated_at: R.updated_at };
      DIMS.forEach((d) => { row[d.key] = R[d.key]; row[d.key + "_evidence"] = evidence(R, d.key); });
      lines.push(cols.map((c) => q(row[c])).join(","));
    });
    save(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), `annotations_${me.id}.csv`);
  }
  function downloadReport() {
    const legend = DIMS.map((d) => `<span style="background:${d.soft};box-shadow:inset 0 -2.5px 0 ${d.color};padding:1px 7px;border-radius:4px;margin-right:8px">${esc(d.label)}</span>`).join("");
    let body = "";
    LANGS.forEach((L) => {
      const rs = listFor(L.key).filter((r) => isStarted(recs[r.response_id]));
      if (!rs.length) return;
      body += `<h2>${esc(L.label)}</h2>`;
      rs.forEach((r) => {
        const R = recs[r.response_id]; const p = probByUid[r.uid];
        const raw = r.output || ""; const n = raw.length; const cover = new Array(n).fill(null);
        R.highlights.forEach((h) => { if (!h.lost) for (let i = h.start; i < h.end && i < n; i++) cover[i] = h.dim; });
        let sol = "", i = 0;
        while (i < n) { const c = cover[i]; let j = i + 1; while (j < n && cover[j] === c) j++;
          const seg = esc(raw.slice(i, j)); sol += c ? `<mark style="background:${DIM[c].soft};box-shadow:inset 0 -2.5px 0 ${DIM[c].color};color:inherit">${seg}</mark>` : seg; i = j; }
        body += `<div class="resp"><div class="rh">P${problems.indexOf(p) + 1} · ${esc(p.topic || "")} · ${esc(respName(r))}</div>
          <div class="pb">${esc(p.problem)}</div>
          <div class="sc">${DIMS.map((d) => `<b style="color:${d.color}">${esc(d.label)}:</b> ${R[d.key] == null ? "–" : R[d.key]}`).join(" &nbsp; ")}
          ${R.flag ? " &nbsp; 🚩" : ""}${R.unsure ? " &nbsp; 🤔" : ""}</div>
          ${R.error_tags.length ? `<div class="cm">${esc(tags.describe(R.error_tags))}</div>` : ""}
          ${R.comment ? `<div class="cm">${esc(R.comment)}</div>` : ""}<div class="sol">${sol}</div></div>`;
      });
    });
    const doc = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(me.id)} — report</title><style>
      body{font-family:Inter,"Noto Sans Bengali",system-ui,sans-serif;max-width:920px;margin:24px auto;padding:0 16px;color:#0f172a}
      .resp{border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin-bottom:14px}.rh{font-size:12px;color:#64748b}
      .pb{font-size:16px;margin:6px 0}.sc{font-size:14px;margin:6px 0}.cm{background:#f8fafc;border:1px dashed #e2e8f0;border-radius:8px;padding:6px 9px;font-size:13px}
      .sol{white-space:pre-wrap;line-height:1.9;font-size:14px;margin-top:8px}</style></head>
      <body><h1>Annotation report — ${esc(me.name || me.id)}</h1><div>${legend}</div>${body}</body></html>`;
    save(new Blob([doc], { type: "text/html;charset=utf-8" }), `report_${me.id}.html`);
  }
  // progress file: lets an annotator move their work to another browser / computer
  function downloadBackup() {
    commitTime();
    saveView();
    const views = {};
    for (const r of responses) {
      const v = LS.get(viewKey(r.response_id), null);
      if (v) views[r.response_id] = v;
    }
    const out = { tool: "banglageo-annotation", version: 3, views, annotator: me.id, saved_at: new Date().toISOString(),
      position: Object.assign({}, cur), tab: lang,
      annotations: Object.values(recs).filter(isStarted).map((R) => Object.assign({ response_id: R.response_id }, payload(R))) };
    save(new Blob([JSON.stringify(out, null, 1)], { type: "application/json" }), `progress_${me.id}.json`);
    toast(`✓ Progress file downloaded (${out.annotations.length} responses).`);
  }
  function pickBackup() {
    const inp = document.createElement("input"); inp.type = "file"; inp.accept = ".json,application/json";
    inp.onchange = async () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      let d; try { d = JSON.parse(await f.text()); } catch (e) { return toast("⚠ That file is not a valid progress file.", "err"); }
      if (!d || !Array.isArray(d.annotations) || d.annotations.some(x => !x ||
        (x.error_tags !== undefined && (!Array.isArray(x.error_tags) || x.error_tags.some(k => !tags.keys.includes(k)))) ||
        !Array.isArray(x.highlights) || x.highlights.some(h => !h || !Object.hasOwn(DIM, h.dim) || typeof h.text !== "string" || !Number.isInteger(h.start) || !Number.isInteger(h.end)))) return toast("⚠ That file is not a valid progress file.", "err");
      if (d.annotator && d.annotator !== me.id && !confirm("This progress file belongs to another annotator. Import into your current account?")) return;
      const mine = d.annotations.filter((a) => Object.hasOwn(respById, a.response_id));
      const clash = mine.filter((a) => isStarted(recs[a.response_id])).length;
      const replace = !clash || confirm(`${clash} response(s) in the file are already annotated here. Replace them with the file's version?\n(Cancel = only load the others.)`);
      const newer = mine.filter((a) => replace || !isStarted(recs[a.response_id]));
      newer.forEach((a) => { checkpoint(rec(a.response_id)); recs[a.response_id] = normRec({ error_tags: recs[a.response_id].error_tags, ...a }); markDirty(a.response_id); });
      if (d.position) Object.entries(d.position).forEach(([L, rid]) => {
        if (respById[rid]?.lang === L) cur[L] = rid;
      });
      LS.set("bg2_pos_" + storageId(), cur);
      if (d.views) for (const [rid, view] of Object.entries(d.views)) {
        if (respById[rid] && view && typeof view === "object" && Array.isArray(view.folds)) LS.set(viewKey(rid), view);
      }
      if (d.tab && listFor(d.tab).length) lang = d.tab;
      LS.set("bg2_tab_" + storageId(), lang); renderAll(); if (!await saveNow()) return;
      toast(`✓ Loaded ${newer.length} of ${d.annotations.length} responses from the file.`);
    };
    inp.click();
  }
  function save(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }

  window.__bg2 = { get recs() { return recs; }, get queue() { return queue; }, get cur() { return cur; }, flushQueue, goTo };
  boot().catch(error => {
    console.error("Annotation startup failed", error);
    startupError("Could not open the annotation site. Press Ctrl + Shift + R to retry.");
  });
})();
