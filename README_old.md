# Bangla Geometry · VLM Evaluation — Annotation site

Annotators enter an **ID**, see every problem with its ~10 model responses, score
each response on **four dimensions** (Visual, Knowledge, Reasoning, Language —
2/1/0), **highlight** the text that shows the error, and write one **comment**.
Each person's work saves automatically and downloads as **`<id>.csv`**. Free.

---

## Files

| File | What it is |
|------|------------|
| `index.html`, `app.js`, `styles.css` | the annotator app |
| `config.js` | the 4 dimensions + (optional) Supabase keys |
| `data.json`, `diagrams/` | the problems, responses and figures |
| `preview.html` | one-file version — just double-click to try it (no server) |
| `admin.html`, `admin.js` | combined view + "export all" CSV |
| `build_data.py` | rebuild `data.json` from a bigger CSV later |
| `schema.sql` | only needed if you turn on the optional shared database |

---

## The simple way (no database, no setup)

1. Put these files online for free — **GitHub Pages**, **Netlify** (drag the folder in),
   or **Cloudflare Pages**. You get one link.
2. Send the link to your annotators. Each person:
   - types their **ID** (e.g. `person-7`),
   - scores the responses and highlights the evidence,
   - clicks **Download `<id>.csv`** and sends you that file.
3. You collect the CSVs. To merge them all into one, drop them in a folder and run:
   ```bash
   python3 -c "import csv,glob,sys; w=csv.writer(open('all.csv','w',newline='',encoding='utf-8-sig')); h=0;
   [[w.writerow(r) for i,r in enumerate(csv.reader(open(f,encoding='utf-8-sig'))) if i>0 or not h] or (h:=1) for f in glob.glob('*.csv')]"
   ```
   (or just open them one after another — they share the same columns.)

> Each person's progress is remembered in their own browser, so they can close the
> tab and come back. The CSV is the thing you hand in.

---

## Optional: collect everything in ONE place automatically

If you'd rather not gather CSVs by hand, turn on a free **Supabase** database:

1. **supabase.com** → new project → **SQL Editor** → paste `schema.sql` → Run.
2. **Project Settings → Data API**: copy the **Project URL** and **anon public key**
   into `config.js`.

Now every save also lands in Supabase, and `admin.html` → **Export CSV** gives you
one combined file for everyone.

---

## Try it right now

Double-click **`preview.html`** — it opens in your browser with no setup (saves in
that browser only). Good for seeing the interface before you deploy.

---

## When the dataset grows to ~200 problems

Replace the CSV and run `python3 build_data.py` (same columns: `uid, topic, problem,
diagram_image_path, model, model_raw_output, predicted_answer, gold_answer`), then
re-upload `data.json` + `diagrams/`. Everyone sees all problems by default.

---

## CSV columns

`id, uid, topic, model, response_key, visual, knowledge, reasoning, language,
comment, highlights, updated_at`

`highlights` is JSON: `[{"dim":"visual","start":12,"end":31,"text":"…"}, …]`.
