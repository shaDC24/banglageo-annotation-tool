/* ============================================================
   CONFIG — edit this file, nothing else.
   ============================================================ */

window.CONFIG = {

  /* ---- OPTIONAL shared database (Supabase) --------------------------
     Leave BOTH blank to keep it simple: each annotator's work is saved
     in their own browser and downloaded as <id>.csv (you collect the
     CSVs). If you'd rather have everything land in ONE place
     automatically, paste your free Supabase project URL + anon key
     here and run schema.sql once — then the app ALSO upserts to it. */
  SUPABASE_URL: "https://jrfyoxfghrjywevrflfe.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_gKjc-iVbqu_5jFsDJH5ZuA_K0oNGBY3",

  /* ---- Assignment (ARRIVAL ORDER) ------------------------------------
     The first PERSONS_PER_GROUP people to log in get Group 1 (Problems 1..k),
     the next that many get Group 2, and so on — whatever their ID is.
       first 3 logins -> Group 1 -> Problems 1,2,3
       next 3 logins  -> Group 2 -> Problems 4,5,6   … and so on.
     This needs the Supabase keys above (the order is shared across browsers).
     Without them it falls back to per-browser order (fine for local testing).
     If more people arrive than slots, extra people wrap back to Group 1,2,… */
  PERSONS_PER_GROUP: 3,
  PROBLEMS_PER_GROUP: 3,

  /* ---- The 4 error dimensions (shown + used for highlighting) ------ */
  DIMENSIONS: [
    { key: "visual", label: "Visual Perception", color: "#2563eb", colorSoft: "#dbeafe",
      question: "Did the model read the figure and the given values correctly?",
      levels: { 2: "No error — figure and values read exactly as shown.",
                1: "Partial — something misread, but approach broadly right.",
                0: "Severe — the whole solution rests on a wrong reading." } },
    { key: "knowledge", label: "Knowledge", color: "#d97706", colorSoft: "#fef3c7",
      question: "Did it recall and apply the right theorem or formula?",
      levels: { 2: "No error — every theorem/formula used is correct and fits.",
                1: "Partial — right idea, but loosely stated or wrongly substituted.",
                0: "Severe — relies on a nonexistent or misunderstood formula." } },
    { key: "reasoning", label: "Reasoning", color: "#db2777", colorSoft: "#fce7f3",
      question: "Is the derivation valid, complete and correct?",
      levels: { 2: "No error — every step follows and the algebra is correct.",
                1: "Partial — sound strategy, but a slip, leap or missing case.",
                0: "Severe — steps don't connect to the conclusion." } },
    { key: "language", label: "Language", color: "#059669", colorSoft: "#d1fae5",
      question: "Did it understand the Bangla, especially technical terms?",
      levels: { 2: "No error — every Bangla term and clause understood.",
                1: "Partial — a term misread or hedged, but largely understood.",
                0: "Severe — a key Bangla term ignored or the problem changed." } }
  ]
};