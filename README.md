# BanglaGeo · Reasoning Annotation Tool (v2)

> New here? Start with **"Team quick start"** below. If something goes wrong, see **"Troubleshooting"** at the end.

Human evaluators score model reasoning on 4 dimensions (Visual, Knowledge, Reasoning, Language). Each dimension gets **2 / 1 / 0**, and the evaluator highlights the parts that contain errors.
Bangla and English reasoning are in **separate tabs**.

## Current annotation set and setup

The local preview uses 20 questions and 12 model labels per language. A complete bundle has 480 responses including Gemini 3.1 Flash Lite in both languages. Check the current files with the validation command below. Gemini 3.8 Flash is a separate model. Both language tabs now use the supplied llava_2_8b outputs.

From the site root, check the exact preview bundle offline with Python 3.8 or later.

```sh
python tools/push_responses.py --site-bundle
```

For a Supabase deployment, apply the updated `supabase/schema.sql` in the target project, set the public connection values in `config.js`, and run the command in a terminal. When the environment variables are absent, the script reads the hosted project URL from `config.js` and prompts for a hidden `sb_secret_...` key once per command. Check the project address before pasting. For automation, set both `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`. Only run the following command when ready to publish. It upserts the checked preview questions, responses and images, without deleting any other rows. Use it instead of the raw CSV examples to reproduce these exact model labels.

```sh
python tools/push_responses.py --site-bundle --upload
```

Use a fresh project or verify that existing question and response IDs match before uploading. Older deployments with hashed IDs need a separate migration to retain links to existing ratings. The site uses numeric question IDs and joins the supplied raw exports by normalized question and diagram filename.

## Publish the rerun for the 20 selected questions

Use this update for an existing 20-question deployment. The new active set contains 400 responses from the main `outputs.zip` runs and the existing 80 GPT and Gemini responses. The smoke tests are excluded. The two prompts are `diagram` and `diagram_bangla_reasoning`.

1. Ask annotators to save pending work and pause. Run `python -X utf8 tools/sync_sample_20.py` in the site directory for an offline check.
2. Run the current `supabase/sync_sample_20.sql` in the Supabase SQL Editor even if an earlier version was installed. This installs the service-role function.
3. Run `python -X utf8 tools/sync_sample_20.py --apply`. Confirm the project before entering your secret key in the hidden terminal prompt. The tool checks the previous snapshot, backs up the active workload, annotations and history under `~/.banglageo/replacements/`, checks the two replacement diagrams and publishes the new responses in one transaction. It also supports the earlier selection with 1304 and 5367. Storage is separate from the transaction. Unexpected remote data stops publication.
4. Check the confirmation and refresh the open tabs. Use `python -X utf8 tools/sync_sample_20.py --verify` for a separate read-only comparison.

For sites already on 3471 and 1676, 344 IDs retain their ratings. The 96 changed texts use a new ID with a text hash suffix. All 40 LLaVA responses use the new model label `llava_2_8b`. Previous responses, annotations and history remain archived. The 136 new entries need independent review. On the earlier question selection the number of unchanged IDs is smaller. A full upload with the ordinary uploader cannot archive superseded rows.

## Replace one VisGeo question

Run commands in the annotation site root. The default preview works offline and changes nothing. Use Python 3.8+ and the standard library. For a different checkout layout add `--project "path/to/Thesis-Geometry"`.

1. For an existing Supabase site, run `supabase/replace_problem.sql` once in the SQL Editor. New installations already include the migration in `supabase/schema.sql`. This creates an RPC for the uploader's service role and updates admin counts and exports to ignore archived items.
2. Ask annotators to sync and pause while replacing the item. Confirm that you have the correct old and new **main dataset IDs**. The script reads `DATASET/final_merged_full_dataset.csv` and `DATASET/diagrams`. It checks `CODE_BASE/human_evaluation` and `CODE_BASE/model_raw_output`, plus any additional `--raw-dir` folders. Supply files named `<model>_visual_problem_raw*.csv` with the site's exact model labels. Use the `diagram` and `diagram_bangla_reasoning` prompts. The join uses question text and diagram filename because old source IDs can differ. Gold answers and any options must agree.
3. Preview with the following example. Substitute the IDs and folder as needed. If 127 has already replaced 167 in the local bundle, the tool keeps the matching rows already selected for that item and fills its missing model/language pairs. Check extraction warnings. Empty, failed, conflicting or missing output blocks the change.

```powershell
python tools/replace_problem.py --old-id 167 --new-id 127 --raw-dir "$HOME\Downloads"
```

4. Once all 24 responses match, append `--apply` to that command. The same project URL and hidden service key prompt as the upload script are used. Verify the project before entering the key. The script compares the other 19 slots with the server and backs up the local bundle, selection, diagrams for the changed slot, active server rows, annotations and history in `~/.banglageo/replacements/`. Keep backups private. Old ratings and files are retained. A previously archived destination cannot be reused. The Python export's score tables use active rows only. Its history JSON retains archived saves.
5. The image uploads first without overwriting different bytes. The database switches the active responses in one transaction. Storage, database and local files are separate systems. A failed transaction can leave an unused image. After the switch the tool checks the live active rows and downloaded diagram before installing local files. If interrupted after the server commits, run `python tools/replace_problem.py --resume "<backup folder>"` to complete the local install. This checks the server and does not write to it.
6. Review the local changes and commit the new diagram, `demo/demo_data.json` and `problems_selected.txt`. Refresh open sites after sync. Do not run a second full upload. No model inference or Git push is performed by this script.

Use `python tools/test_replace_problem.py` for offline regression tests.

## Annotator ID login

**Self-registration (current).** The login screen asks for a name and uses it as the annotator ID. A new name is added to the `annotators` table automatically. A name that differs from an existing ID only in capitalization reuses that ID. On an existing project, run `supabase/self_register.sql` once in the SQL Editor. New projects get it from `supabase/schema.sql`. Set `active` to false to block a name.

Existing v2 deployments should first sync any outstanding work and download a JSON backup. Run `supabase/annotator_id_login.sql` once in the Supabase SQL Editor and deploy the updated website. New projects use `supabase/schema.sql` directly. Existing saved work is keyed by annotator ID. Old links no longer sign anyone in.

Register IDs with `python tools/make_annotators.py A1 A2` or reuse the active IDs already registered. Everyone opens the same site URL and enters their own case-sensitive ID. Choose **Menu → Save & log out** on shared devices. Use `python tools/make_annotators.py --list` to check IDs. Set `active` to false to prevent future access.

**Access warning** — Anyone with the site URL who knows or guesses an active ID can read and edit its work and view its history. Use a trusted group and avoid personal data. Admin access still requires a separate secret token.

## Saving, editing and returning

- The demo remembers the same ID in the same browser profile and site address. In demo mode anyone with access to that browser and ID can reopen the work. Keep a JSON backup before clearing browser data or changing devices.
- Return to the last response and scroll position in each language. With the updated Supabase schema, the same annotator ID also restores the latest synced view on another device. Wait for sync before switching devices. Avoid editing the same response in two places at once.
- Use Undo and Redo for the current response during the session. Keyboard shortcuts are Ctrl or Command + Z and Ctrl or Command + Shift + Z. The comment box keeps native text editing shortcuts.
- Version history restores scores, comments, highlights and review flags. Restoration is itself an editable change. The demo retains up to 12 earlier saved versions per response. The server view reads the last 40 saves and groups consecutive identical annotations.
- Save progress also retries pending edits. If local storage fails, keep the page open and use Menu → Download progress file before freeing space. JSON includes partial work, flags, highlights and reading positions. It does not contain undo stacks or earlier saved versions.
- Cloud annotations and demo annotations are separate. Transfer a matching demo backup using Menu → Load progress file when needed.

## Folder contents

| File | Purpose |
|---|---|
| `index.html`, `app.js`, `styles.css` | The annotator website |
| `admin.html`, `admin.js` | Admin page: progress, agreement (Krippendorff's α), CSV/JSON export |
| `config.js` | **The only file to edit**: Supabase URL and anon key |
| `supabase/schema.sql` | Run once in the new Supabase project |
| `tools/pick_problems.py` | Picks the problems (already done: `problems_selected.txt`, 20 problems) |
| `tools/push_responses.py` | Uploads model responses to the database (run again to add new models) |
| `tools/make_annotators.py` | Registers annotator IDs and optionally creates an admin token |
| `tools/export.py` | Backup: all annotations, history, agreement, and per-model mean scores |
| `demo/` | Data for the offline preview (not needed in a deployment) |

## What changed from the old tool

- **All data is in the database**, not in `data.json`. A new model's responses can be uploaded with a single command and nothing needs to be redeployed. Annotators see a "new responses added" notice and keep working.
- **Highlights can be edited.** Clicking a highlight lets you change its dimension or delete it (🗑). The ✕ in the right-hand list also deletes it. Highlights may overlap.
- **Bangla and English reasoning have separate tabs**, and each tab has its own progress counter.
- **Model names are shown** above each response (set `SHOW_MODEL_NAMES: false` in `config.js` for blind evaluation: then only Response A, B, C… is shown). Each annotator sees the responses in a different random order.
- **Save & continue later.** Work saves automatically; the **💾 Save progress** button (or Ctrl/⌘+S) saves on demand. Coming back with the same ID resumes at the last response. ☰ Menu → *Download / Load progress file* moves work between browsers.
- **The interface is fully in English.** (The problems and model responses themselves stay in their original language.)
- **Saves are reliable.** Every change goes to the server, and errors are checked properly. If the internet drops, the work waits in the browser and is sent automatically later. The top bar shows "✓ All saved" or how many saves are still pending. Every save is also stored in a history table.
- **Access.** Registered annotators use their assigned IDs. The admin token stays private.
- **Repeated text is folded.** When a model repeats the same lines again and again (like Kimi's loop), it shows as "↻ repeated 47 more times".
- **Keyboard shortcuts**, a 🚩 review / 🤔 unsure option, time spent per response, a zoomable diagram, and a guide page.
- **If a response changes after a re-run**, the annotator sees a warning, and the highlights move to the right place in the new text.

---

## Team quick start (read this first)

**The whole pipeline:**

```
run models (lab GPU)  ->  raw CSVs (human_evaluation/, model_raw_output/)
      -> tools/push_responses.py  ->  Supabase database  ->  website (annotators work here)
      -> admin.html / tools/export.py  ->  results CSV + agreement
```

**Who does what:**

| Task | Who | How often |
|---|---|---|
| Create the Supabase project, run `supabase/schema.sql`, put the URL + anon key in `config.js` | one person (owner of the Supabase account) | once |
| Deploy the website (GitHub Pages: pushing this repo is enough) | one person | whenever the code changes |
| Upload model responses (`push_responses.py`) | whoever ran the model | whenever a model is added or re-run |
| Register annotator IDs (`make_annotators.py`) | one person | once, and again for new people |
| Watch progress, take backups (`admin.html`, `export.py`) | anyone with the admin token | daily |

**What you need:**
- **Python 3.8+** only. Nothing to `pip install`: the `tools/` scripts use the standard library.
- The Supabase **secret key** (or legacy service_role JWT) for uploads. It is secret. Don't paste it in chats, and never commit it to git.

**Our folders (adjust to your own paths):**
- This tool: `D:\Level-4Term-1\Thesis_works_geometry\Thesis-wrokshop\annotation_site`
- The experiment folder (the one that has `human_evaluation/`, `model_raw_output/` and `data/`): `~/Documents/ship/ship` on the lab machine, `D:\Level-4Term-1\Thesis_works_geometry\Code\latest` on the PC.

**Full upload example, Windows PowerShell:**

```powershell
cd D:\Level-4Term-1\Thesis_works_geometry\Code\latest      # go to the experiment folder
# In a terminal, the uploader reads the hosted project URL from config.js.
# The terminal prompts privately for your secret key when needed.
$T = "D:\Level-4Term-1\Thesis_works_geometry\Thesis-wrokshop\annotation_site\tools"
$S = "D:\Level-4Term-1\Thesis_works_geometry\Thesis-wrokshop\annotation_site\problems_selected.txt"
python $T\push_responses.py --lang bn --problems $S --data-dir data --files "human_evaluation/*_visual_problem_raw.csv" --prompt diagram_bangla_reasoning
python $T\push_responses.py --lang en --problems $S --data-dir data --files "model_raw_output/*_visual_problem_raw.csv" --prompt diagram
```

**The same on Linux (lab):**

```bash
cd ~/Documents/ship/ship
# In a terminal, the uploader reads the hosted project URL from config.js.
# The terminal prompts privately for your secret key when needed.
T=~/annotation_site/tools; S=~/annotation_site/problems_selected.txt     # wherever you cloned this repo
python3 $T/push_responses.py --lang bn --problems $S --data-dir data --files "human_evaluation/*_visual_problem_raw.csv" --prompt diagram_bangla_reasoning
```

> To check before uploading, add `--demo check/test.json` at the end. It sends nothing to the database: it writes a preview file into a `check/` folder and prints how many problems, responses and models it found.

**Where things are (if you need to change something):**

| To change | File |
|---|---|
| Rubric wording or colours | `config.js` → `DIMENSIONS` |
| Tab names | `config.js` → `LANGS` |
| Annotator screen, highlighting, saving | `app.js` |
| Look and feel | `styles.css` |
| Database, security, what annotators can see | `supabase/schema.sql` (re-run it in the SQL Editor after a change; data is kept) |
| Admin page / agreement | `admin.js` |
| Upload / export | `tools/*.py` |
| The old tool | `old_v1/` (reference only) |

---

## Setup (once)

### 1) Create a new Supabase project
1. Go to <https://supabase.com> → **New project** (the free tier is enough). Pick a region close to Bangladesh, e.g. Singapore.
2. Open **SQL Editor → New query**, paste all of `supabase/schema.sql`, and click **Run**.
   It creates the tables, the security rules, and the `diagrams` storage bucket.
3. Go to **Project Settings → API** (or "API Keys") and copy:
   - **Project URL** → `SUPABASE_URL` in `config.js`
   - **anon / publishable key** → `SUPABASE_ANON_KEY` in `config.js`
   - **service_role / secret key** → **never put this in `config.js` or on the website.** Use it only in a terminal (step 3).

### 2) Put the website online
Upload everything except `tools/` and `demo/` to **GitHub Pages** or **Netlify** (drag and drop the folder). You get a link, for example `https://banglageo-annot.netlify.app`.

### 3) Upload the data (from the experiment folder that contains `human_evaluation/`, `model_raw_output/` and `data/`)

```bash
# In a terminal, the uploader reads the hosted project URL from config.js.
# The terminal prompts privately for your secret key when needed.
T=<path to this folder>/tools
S=<path to this folder>/problems_selected.txt

# Bangla reasoning (diagram_bangla_reasoning)
python3 $T/push_responses.py --lang bn --problems $S --data-dir data \
    --files "human_evaluation/*_visual_problem_raw.csv" --prompt diagram_bangla_reasoning

# English reasoning (CoT-EN, image + question)
python3 $T/push_responses.py --lang en --problems $S --data-dir data \
    --files "model_raw_output/*_visual_problem_raw.csv" --prompt diagram
```
On Windows PowerShell, use `$env:SUPABASE_URL="..."` instead of `export`.
PaliGemma is excluded automatically. To exclude more models, add `--exclude <model> ...`.

### 4) Create the annotators

```bash
python3 $T/make_annotators.py --site https://<your-site> A1:<name> A2:<name> A3:<name> --admin
```
Share the common site address and each person's assigned ID. Keep the admin token private.

---

## Adding new models later (without stopping anyone)

```bash
python3 $T/push_responses.py --lang bn --problems $S --data-dir data \
    --files "human_evaluation/*_visual_problem_raw.csv" --prompt diagram_bangla_reasoning \
    --models deepseek_vl2 kimi_vl_a3b_instruct
```
(Do the same for `--lang en`.) Within about 1.5 minutes, annotators see "New model responses were added". New responses carry a **new** badge, and earlier work is untouched.
Running the same command again is safe: unchanged responses are skipped, and changed ones are updated.

## Progress, agreement, backup

- **Admin page:** `https://<your-site>/admin.html` → enter the admin token. It shows progress, α for each dimension, the responses with the most disagreement, and CSV/JSON download.
- **Backup (run every evening):** `python3 $T/export.py` → `backups/<date>/` gets `annotations.csv`, `history.json`, `agreement.csv` and `per_model_means.csv`.

## Offline preview (no Supabase needed)

```bash
cd <this folder>
python3 -m http.server 8000
```
Open <http://localhost:8000> in a browser and enter any ID. The demo data is your real 20 problems with Bangla and English model responses (`demo/demo_data.json`). Everything saves in that browser only.
(Double-clicking `index.html` won't work, because the browser blocks loading the data file. You need the server above.)

## Current data notes

The preview uses `demo/demo_data.json`. Its question order must match `problems_selected.txt`. The two CSV prompt names are `diagram` for English and `diagram_bangla_reasoning` for Bangla. Review the original model output when judging a response. The separate predicted answer is hidden.

## Changing the rubric
Edit `DIMENSIONS` in `config.js`. Changing the 4 `key`s needs the database columns changed too, so change only the wording and colours.


## Troubleshooting

| You see | Cause / fix |
|---|---|
| ID incorrect or inactive | Verify the ID, capitalization, active status and database migration. |
| The site says "demo" and saves only in the browser | `SUPABASE_URL` / `SUPABASE_ANON_KEY` in `config.js` are empty, or GitHub Pages hasn't updated after the push yet (wait 1–2 minutes). |
| "Cannot reach the server" | The URL in `config.js` is wrong, or `schema.sql` was never run. |
| Red "⚠ N unsaved — retrying" at the top | No internet, or a server problem. The work is kept in the browser and retried automatically. Don't close the tab. |
| A diagram doesn't show | `--data-dir` was wrong during the upload (the output said "diagram not found"). Run the same command again with the right `--data-dir`. |
| Missing project URL or secret | Use an interactive terminal with the hosted URL in `config.js` or supply both environment variables. |
| `push_responses.py`: "401 / permission denied" | You used the anon key instead of the service_role key. |
| `[bn] problems: 0/20` | `--files` or `--prompt` is wrong, or you ran it from the wrong folder. |
| A new model was uploaded but annotators don't see it | The notice appears within ~1.5 minutes. If it doesn't, ask them to reload the page (no work is lost). |
| An annotator forgot their ID | Run `python tools/make_annotators.py --list`. |
| Remove an annotator | Supabase → Table editor → `annotators` → set `active` = false. Their earlier work is kept. |

## Optional response observations

For an existing Supabase project, run `supabase/error_tags.sql` once in the SQL Editor before deploying the updated frontend. New projects use `supabase/schema.sql`. The upgrade keeps existing scores, notes, highlights and history. No dataset upload is needed.

Select any number of observations below the four scores and add free text in **Additional Comments (Optional)**. A selection alone counts as partial progress. Only the four scores determine completion. Wait for **Synced** before switching devices. The annotator CSV, admin CSV and `tools/export.py` include `comment`, the selected labels in `error_tags` separated by ` | `, and eleven `tag_*` columns (1 for selected, 0 for unselected). An unchecked box does not prove that an error was absent.
