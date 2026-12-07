# BanglaGeo · VLM Evaluation — Annotation Site

A small, self-contained web app for the **human evaluation** in the BanglaGeo project. Annotators read each geometry problem together with the responses produced by the evaluated vision–language models (VLMs), and score every response on four error dimensions. The tool runs entirely in the browser; a shared database is optional.

This is the instrument behind the paper's human-annotated error analysis (CoT-EN responses, diagram / V+Q setting, four dimensions).

---

## 1. What the annotation measures

Each model response is scored on **four dimensions**, each on a **3-point scale (2 / 1 / 0)**:

| Dimension | Question the annotator answers | 2 (no error) | 1 (partial) | 0 (severe) |
|---|---|---|---|---|
| **Visual Perception** | Did the model read the figure and the given values correctly? | Figure and values read exactly as shown | Something misread, but the approach is broadly right | The whole solution rests on a wrong reading |
| **Knowledge** | Did it recall and apply the right theorem or formula? | Every theorem/formula is correct and fits | Right idea, but loosely stated or wrongly substituted | Relies on a nonexistent or misunderstood formula |
| **Reasoning** | Is the derivation valid, complete and correct? | Every step follows and the algebra is correct | Sound strategy, but a slip, leap or missing case | Steps don't connect to the conclusion |
| **Language** | Did it understand the Bangla, especially technical terms? | Every Bangla term and clause understood | A term misread or hedged, but largely understood | A key Bangla term ignored or the problem changed |

Besides the four scores, the annotator can **highlight** the exact span of text that shows the error (tagged by dimension) and write **one free-text comment** per response.

The dimensions, their wording, and their colours are defined in `config.js` — that is the only file you edit to change them.

---

## 2. What an annotator does

1. Open the site link and type an **ID** — the annotator's BUET student roll (for example `2*05xxx`).
2. The app shows each problem — its Bangla statement, options (for MCQ), the diagram, and the gold answer — followed by that problem's model responses.
3. For every response: pick **2 / 1 / 0** on each of the four dimensions, optionally **highlight** the offending text, and add a short **comment**.
4. Work is **saved automatically** in the annotator's own browser, so they can close the tab and return later.
5. When finished, the annotator clicks **Download `<id>.csv`** and sends that file back. (With the optional database enabled, saving also lands centrally and this step is not required.)

---

## 3. Problem assignment (arrival-order grouping)

Annotators are split into groups by **the order in which they first log in**, controlled by two values in `config.js`:

- `PERSONS_PER_GROUP` (default **3**)
- `PROBLEMS_PER_GROUP` (default **3**)

So the first 3 people to log in form **Group 1** and annotate Problems 1–3, the next 3 form **Group 2** (Problems 4–6), and so on; if more people arrive than there are slots, they wrap back to Group 1, 2, … This overlap within a group is what makes **inter-annotator agreement** measurable (multiple people scoring the same problems).

Arrival order must be shared across everyone's browsers, so **this grouping requires the optional Supabase database** (see §6). Without it, the app falls back to per-browser order, which is fine only for local testing.

---

## 4. Files

| File | What it is |
|---|---|
| `index.html`, `app.js`, `styles.css` | The annotator application. |
| `config.js` | The only file you edit — the four dimensions and the optional database keys. |
| `data.json` | The problems, their model responses, and metadata (see §5). |
| `diagrams/` | The diagram images referenced by `data.json`. |
| `preview.html` | A single-file version of the app — double-click to try it with no server (saves in that browser only). |
| `admin.html`, `admin.js` | A combined view of all annotations plus an **Export CSV** button. |
| `build_data.py` | Rebuilds `data.json` (and copies `diagrams/`) from a source CSV (see §7). |
| `schema.sql` | SQL to create the optional shared database tables. |
| `README.md` | This file. |

---

## 5. Data format

### Input — `data.json`

A JSON list, one object per problem:

| Field | Meaning |
|---|---|
| `uid` | Unique problem id. |
| `topic` | Geometry topic (e.g. `co-ordinate geometry`). |
| `problem` | The Bangla problem statement. |
| `options` | MCQ options, if any. |
| `diagram` | File name of the diagram in `diagrams/`. |
| `gold_answer` | The correct answer. |
| `responses` | The model responses to score — each with `model`, `model_raw_output`, `predicted_answer`, `gold_answer`. |

### Output — `<id>.csv` (one row per scored response)

Columns:

```
id, uid, topic, model, response_key, visual, knowledge, reasoning, language,
comment, highlights, updated_at
```

`highlights` is a JSON string, for example:

```json
[{"dim":"visual","start":12,"end":31,"text":"…"}]
```

---

## 6. Deployment

### Option A — Simple (no database)

1. Leave `SUPABASE_URL` and `SUPABASE_ANON_KEY` **blank** in `config.js`.
2. Host the folder for free on **GitHub Pages**, **Netlify** (drag the folder in), or **Cloudflare Pages** — you get one link.
3. Send the link to annotators; each person scores their problems and returns their `<id>.csv`.
4. Merge the CSVs (they share the same columns) by dropping them in one folder and concatenating.

### Option B — Shared database (central collection + arrival-order grouping)

1. Create a free **Supabase** project → **SQL Editor** → paste `schema.sql` → **Run**. This creates two tables: `assignments` (seat/arrival order) and `annotations` (the scores).
2. In **Project Settings → Data API**, copy the **Project URL** and **anon public key** into `config.js`.
3. Every save now also upserts to Supabase, and the grouping in §3 becomes active.

> **Security note:** `config.js` already contains a Supabase **project URL** and **anon (public) key**. The anon key is the client-side public key by design, but treat `config.js` as project-specific configuration — do not reuse these keys elsewhere, and rotate them in the Supabase dashboard if the project is ever made fully public. Do not place service-role keys in this file.

### Try it locally

Double-click **`preview.html`** — it opens in the browser with no setup and saves only in that browser. Good for previewing the interface before deploying.

---

## 7. Admin view and export

Open `admin.html`. It loads every annotation — from Supabase if the keys are set, otherwise from the current browser's local storage — shows them combined, and offers **Export CSV** to produce one merged file across all annotators.

---

## 8. Updating the problem set

To change or grow the problems, edit the source CSV and run:

```bash
python3 build_data.py
```

The expected CSV columns are:

```
uid, topic, problem, diagram_image_path, model, model_raw_output,
predicted_answer, gold_answer
```

Then re-upload the regenerated `data.json` together with the `diagrams/` folder. All annotators then see the updated problem set.

---

## 9. Relationship to the paper

This app produced the per-response, per-dimension human scores used in the paper's error analysis: the dimension-wise means (Visual / Knowledge / Reasoning / Language) and the inter-annotator agreement reported per group. The four dimensions here correspond exactly to the four analysed in the paper, and the arrival-order grouping (§3) defines the groups over which agreement is computed.
