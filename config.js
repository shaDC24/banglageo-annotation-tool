/* ============================================================
   CONFIG — the only file you edit for the website.
   ============================================================ */
window.CONFIG = {
  /* From the NEW Supabase project: Project Settings -> API.
     Use the anon / publishable key here. NEVER the service_role key.
     Leave both empty to run the offline demo (demo/demo_data.json). */
  SUPABASE_URL: "https://nnbtijxqpmmxkpugbssu.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_9NI7ftoyeoT7yKJV-Il0vA_om-_cNty",

  /* Where the diagram images are. Empty = the Supabase "diagrams" bucket. */
  DIAGRAM_BASE: "",

  /* Show the real model name above each response.
     true  = annotators see e.g. "gemma3_12b" (not blind).
     false = blinded: only "Response A, B, C…" is shown. */
  SHOW_MODEL_NAMES: true,

  /* How often (seconds) to check whether new responses were uploaded. */
  POLL_SECONDS: 90,

  /* The two tabs. */
  LANGS: [
    { key: "bn", label: "Bangla reasoning" },
    { key: "en", label: "English reasoning" }
  ],

  /* The 4 error dimensions (2 = no error, 1 = partial, 0 = severe). */
  DIMENSIONS: [
    { key: "visual", short: "V", label: "Visual Perception",
      color: "#2563eb", soft: "#dbeafe",
      question: "Did the model read the figure and the given values correctly?",
      levels: { 2: "No error — figure and values read exactly as shown.",
                1: "Partial — something misread, but the approach is broadly right.",
                0: "Severe — the whole solution rests on a wrong reading." } },
    { key: "knowledge", short: "K", label: "Knowledge",
      color: "#d97706", soft: "#fef3c7",
      question: "Did it recall and apply the right theorem or formula?",
      levels: { 2: "No error — every theorem/formula used is correct and fits.",
                1: "Partial — right idea, but loosely stated or wrongly substituted.",
                0: "Severe — relies on a nonexistent or misunderstood formula." } },
    { key: "reasoning", short: "R", label: "Reasoning",
      color: "#db2777", soft: "#fce7f3",
      question: "Is the derivation valid, complete and correct?",
      levels: { 2: "No error — every step follows and the algebra is correct.",
                1: "Partial — sound strategy, but a slip, leap or missing case.",
                0: "Severe — steps don't connect to the conclusion." } },
    { key: "language", short: "L", label: "Language",
      color: "#059669", soft: "#d1fae5",
      question: "Did it understand the Bangla problem, especially technical terms?",
      levels: { 2: "No error — every Bangla term and clause understood.",
                1: "Partial — a term misread or hedged, but largely understood.",
                0: "Severe — a key Bangla term ignored or the problem changed." } }
  ]
};

// Stable IDs are stored in annotations. Both CSV downloads use the same column order.
window.OBSERVATIONS = (() => {
  const labels = {
    "excessive_length": "Reasoning unnecessarily long",
    "repetition": "Repetitive reasoning / Looping",
    "missing_steps": "Missing intermediate steps",
    "irrelevant_reasoning": "Irrelevant reasoning",
    "incorrect_formula": "Incorrect formula / theorem",
    "calculation_error": "Arithmetic / Calculation error",
    "incorrect_application": "Incorrect application of formula",
    "algebra_error": "Algebraic manipulation error",
    "mixed_language": "Bangla-English mixed words",
    "incorrect_terminology": "Incorrect Bangla terminology",
    "mixed_scripts": "Mixed scripts / Garbled text"
  };
  const keys = Object.keys(labels);
  const normalize = values => keys.filter(k => Array.isArray(values) && values.includes(k));
  const describe = values => normalize(values).map(k => labels[k]).join(" | ");
  const columns = ["error_tags", ...keys.map(k => "tag_" + k)];
  function exportFields(values) {
    const selected = normalize(values);
    const fields = { error_tags: describe(selected) };
    for (const k of keys) fields["tag_" + k] = Number(selected.includes(k));
    return fields;
  }
  return { labels, keys, normalize, describe, columns, exportFields };
})();
