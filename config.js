/* ============================================================
   CONFIG — the only file you edit for the website.
   ============================================================ */
window.CONFIG = {
  /* From the NEW Supabase project: Project Settings -> API.
     Use the anon / publishable key here. NEVER the service_role key.
     Leave both empty to run the offline demo (demo/demo_data.json). */
  SUPABASE_URL: "",
  SUPABASE_ANON_KEY: "",

  /* Where the diagram images are. Empty = the Supabase "diagrams" bucket. */
  DIAGRAM_BASE: "",

  /* How often (seconds) to check whether new responses were uploaded. */
  POLL_SECONDS: 90,

  /* The two tabs. */
  LANGS: [
    { key: "bn", label: "বাংলা reasoning" },
    { key: "en", label: "English reasoning" }
  ],

  /* The 4 error dimensions (2 = no error, 1 = partial, 0 = severe). */
  DIMENSIONS: [
    { key: "visual", short: "V", label: "Visual Perception", label_bn: "চিত্র পড়া",
      color: "#2563eb", soft: "#dbeafe",
      question: "Did the model read the figure and the given values correctly?",
      question_bn: "মডেল কি চিত্র ও দেওয়া মানগুলো ঠিকভাবে পড়েছে?",
      levels: { 2: "No error — figure and values read exactly as shown.",
                1: "Partial — something misread, but the approach is broadly right.",
                0: "Severe — the whole solution rests on a wrong reading." } },
    { key: "knowledge", short: "K", label: "Knowledge", label_bn: "জ্ঞান / সূত্র",
      color: "#d97706", soft: "#fef3c7",
      question: "Did it recall and apply the right theorem or formula?",
      question_bn: "সঠিক উপপাদ্য বা সূত্র মনে করে ঠিকভাবে প্রয়োগ করেছে কি?",
      levels: { 2: "No error — every theorem/formula used is correct and fits.",
                1: "Partial — right idea, but loosely stated or wrongly substituted.",
                0: "Severe — relies on a nonexistent or misunderstood formula." } },
    { key: "reasoning", short: "R", label: "Reasoning", label_bn: "যুক্তি / ধাপ",
      color: "#db2777", soft: "#fce7f3",
      question: "Is the derivation valid, complete and correct?",
      question_bn: "ধাপগুলো কি সঠিক, সম্পূর্ণ এবং একটার পর একটা যুক্তিসঙ্গত?",
      levels: { 2: "No error — every step follows and the algebra is correct.",
                1: "Partial — sound strategy, but a slip, leap or missing case.",
                0: "Severe — steps don't connect to the conclusion." } },
    { key: "language", short: "L", label: "Language", label_bn: "ভাষা বোঝা",
      color: "#059669", soft: "#d1fae5",
      question: "Did it understand the Bangla problem, especially technical terms?",
      question_bn: "প্রশ্নের বাংলা (বিশেষ করে পরিভাষা) ঠিকভাবে বুঝেছে কি?",
      levels: { 2: "No error — every Bangla term and clause understood.",
                1: "Partial — a term misread or hedged, but largely understood.",
                0: "Severe — a key Bangla term ignored or the problem changed." } }
  ]
};
