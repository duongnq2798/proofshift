// Differential fuzz of every regex change merged into timber-nightshift-target on 2026-12-21 (S8786 PRs).
// Old = the code before the PR (for chains, before the first PR); New = the code on main after the last PR.
// Functions are transcribed from `gh pr diff` and `git show <merge>^:<file>`; seeded PRNG, so runs are repeatable.
let seed = 2112; const r = (n) => { seed = (seed * 1103515245 + 12345) >>> 0; return seed % n; };
const pick = (a) => a[r(a.length)];
const rnd = (alpha, max) => { let s = ""; const L = r(max + 1); for (let i = 0; i < L; i++) s += pick(alpha); return s; };
const WS = [" ", " ", " ", "\t", "\u00a0", "\r", "\u2028", "\v", "\f"];
const results = [];
function check(label, N, gen, oldF, newF, classify) {
  let bad = 0; const kinds = {}; const examples = [];
  for (let i = 0; i < N; i++) {
    const x = gen();
    const a = JSON.stringify(oldF(x)), b = JSON.stringify(newF(x));
    if (a !== b) {
      bad++; const k = classify ? classify(x, a, b) : "unclassified"; kinds[k] = (kinds[k] ?? 0) + 1;
      if (examples.length < 2 || (examples.length < 4 && !examples.some((e) => e.k === k))) examples.push({ k, x, old: a, new: b });
    }
  }
  results.push({ label, cases: N, mismatches: bad, kinds, examples });
}

// ---------- pipeline.ts: parseExistingSourceBlocks (#14 sources line, #19/#20/#26 id+url, #15 provider) ----------
function unquoteYaml(value) {
  const t = value.trim();
  if (t.startsWith('"') && t.endsWith('"')) { try { return JSON.parse(t); } catch { return t.slice(1, -1); } }
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1);
  return t;
}
function findIdValue(block) {
  for (const line of block.split("\n")) {
    const body = line.trimStart(); if (body.length === line.length) continue;
    let key = body;
    if (key.startsWith("-")) { const afterDash = key.slice(1); key = afterDash.trimStart(); if (key.length === afterDash.length) continue; }
    if (!key.startsWith("id:")) continue;
    const value = key.slice(3); if (value.length > 0) return value;
  }
  return undefined;
}
function makeParser(SOURCES, idOf, URL) {
  return (yaml) => {
    const blocks = []; let inSources = false; let current;
    const flush = () => { if (current === undefined) return; const block = current.join("\n"); const id = idOf(block); const u = URL.exec(block);
      blocks.push({ id: id !== undefined ? unquoteYaml(id) : undefined, url: u?.[1] !== undefined ? unquoteYaml(u[1]) : undefined, block }); };
    for (const line of yaml.split(/\r?\n/)) {
      if (SOURCES.test(line)) { inSources = line.startsWith("sources:") && !line.includes("[]"); flush(); current = undefined; continue; }
      if (!inSources) continue;
      if (/^\s{2}- /u.test(line)) { flush(); current = [line]; }
      else if (current !== undefined && /^\s{4}\S/u.test(line)) current.push(line);
      else if (/^\S/u.test(line)) { flush(); current = undefined; inSources = false; }
    }
    flush(); return blocks;
  };
}
const OLD_SRC = /^sources:\s*(\[\])?\s*$/u, NEW_SRC = /^sources:\s*(?:\[\]\s*)?$/u;
const OLD_ID = /^\s+(?:-\s+)?id:\s*(.+)$/mu;
const oldParse = makeParser(OLD_SRC, (b) => OLD_ID.exec(b)?.[1], /^\s+url:\s*(.+)$/mu);
const newParse = makeParser(NEW_SRC, findIdValue, /^[^\S\n]+url:\s*(.+)$/mu);
const keyVals = ["id: s1", "id: 'q'", 'id: "d"', "id:", "id: ", "id:x", "url: https://x/y", "url:", "url: ", "discovery_provider: tinyfish", "title: A b", "lang: vi"];
function genYaml(exotic) {
  const ind = exotic ? WS : [" "];
  const pad = (k) => Array.from({ length: k }, () => pick(ind)).join("");
  let y = pick(["sources:", "sources: []", "sources:  ", "sources: [] ", "sources:\t", "x: 1\nsources:"]) + "\n";
  const nb = r(4);
  for (let b = 0; b < nb; b++) {
    y += pad(2) + "- " + pick(keyVals) + pick(["", " ", "  "]) + "\n";
    const m = r(4); for (let j = 0; j < m; j++) y += pad(4 + r(2)) + pick(keyVals) + pick(["", " "]) + "\n";
    if (r(8) === 0) y += "\n";
  }
  if (r(6) === 0) y += "other: 1\n";
  return y;
}
const classifyBlocks = (x, a, b) => {
  const A = JSON.parse(a), B = JSON.parse(b);
  if (A.length !== B.length) return "block split differs (sources: line)";
  for (let i = 0; i < A.length; i++) {
    if (A[i].id !== B[i].id) return /id:\s*\n|id: *$/m.test(A[i].block) ? "blank id: line (old read the next line as the id)" : "id differs";
    if (A[i].url !== B[i].url) return "url differs";
  }
  return "other";
};
check("#14 sources: line regex (test only)", 1_000_000, () => "sources:" + rnd([" ", "\t", "[", "]", "[]", "\u00a0", "x", "\r"], 6), (s) => OLD_SRC.test(s), (s) => NEW_SRC.test(s));
check("#14+#19+#20+#26 parseExistingSourceBlocks, real-world YAML (spaces)", 400_000, () => genYaml(false), oldParse, newParse, classifyBlocks);
check("#14+#19+#20+#26 parseExistingSourceBlocks, exotic whitespace", 400_000, () => genYaml(true), oldParse, newParse, classifyBlocks);
// #15: provider regex on blocks produced by the parser (its only input)
const OLD_PROV = /^\s+discovery_provider:\s*(\S+)/mu, NEW_PROV = /^[ \t]+discovery_provider:\s*(\S+)/mu;
for (const [lab, ex] of [["spaces", false], ["exotic whitespace", true]]) {
  check(`#15 discovery_provider regex on parsed blocks, ${lab}`, 300_000, () => genYaml(ex),
    (y) => newParse(y).map((b) => OLD_PROV.exec(b.block)?.[1]), (y) => newParse(y).map((b) => NEW_PROV.exec(b.block)?.[1]),
    (x) => /[^\S \t\n]/.test(x) ? "indent contains a non-space/tab whitespace char" : "other");
}

// ---------- #17 facts.ts FACT_LINE -> parseFactLine ----------
const FACT_LINE = /^\s*-\s*\[(F\d+)\](.*?)\|\|(.*?)\(sources:([^)]*)\)\s*$/u;
const FACT_HEAD = /^\s*-\s*\[(F\d+)\]/u, LT = /[\n\r\u2028\u2029]/u, SO = "(sources:";
function parseFactLine(line) {
  const head = FACT_HEAD.exec(line); if (head === null) return null;
  const rest = line.slice(head[0].length); const sep = rest.indexOf("||"); if (sep === -1) return null;
  const vi = rest.slice(0, sep); if (LT.test(vi)) return null;
  const tail = rest.slice(sep + 2); const trimmed = tail.trimEnd(); if (!trimmed.endsWith(")")) return null;
  const close = trimmed.length - 1; const prev = tail.lastIndexOf(")", close - 1); const open = tail.indexOf(SO, prev + 1);
  if (open === -1 || open + SO.length > close) return null;
  const en = tail.slice(0, open); if (LT.test(en)) return null;
  return [head[1], vi, en, tail.slice(open + SO.length, close)];
}
const factTok = ["", " ", "a", "Chùa", "||", "|", ")", "(", "(sources:", "sources:", "\r", "\u2028", "\u00a0", "\t", "S1, S2", "[F2]", "-"];
check("#17 FACT_LINE vs parseFactLine", 1_000_000, () => {
  let s = pick(["", " ", "\t", "\u00a0"]) + "-" + pick(["", " "]) + "[F" + r(99) + "]" + rnd(factTok, 4) + "||" + rnd(factTok, 4) + "(sources:" + rnd(factTok, 3) + ")" + pick(["", " ", "\u2028", "\u00a0"]);
  if (r(5) === 0) { const at = r(s.length + 1); s = s.slice(0, at) + pick(factTok) + s.slice(at); }
  if (r(10) === 0) { const at = r(s.length); s = s.slice(0, at) + s.slice(at + 1); }
  return s;
}, (s) => { const m = FACT_LINE.exec(s); return m && m.slice(1); }, parseFactLine);

// ---------- dash / underscore / slash trimming (#18, #21+#27, #29, #30, #38) ----------
const idAlpha = ["a", "Z", "9", ".", "_", "-", "--", " ", "/", "é", "đ", "Ế", "!", "   "];
check("#18 sanitizeId", 1_000_000, () => rnd(idAlpha, 100), (id) => (id.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80)) || "source",
  (id) => { const rep = id.replace(/[^A-Za-z0-9._-]+/g, "-"); let s = 0, e = rep.length; while (s < e && rep[s] === "-") s++; while (e > s && rep[e - 1] === "-") e--; return rep.slice(s, e).slice(0, 80) || "source"; });
const base = (s) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-");
for (const ml of [50, 5, 1, 0]) {
  check(`#21+#27 router slugify (maxLength ${ml})`, 250_000, () => rnd(idAlpha, 90),
    (s) => base(s).replace(/^-+|-+$/g, "").slice(0, ml).replace(/-+$/g, "") || "item",
    (s) => { const sl = base(s).replace(/^-|-$/g, "").slice(0, ml); let e = sl.length; while (e > 0 && sl[e - 1] === "-") e--; return sl.slice(0, e) || "item"; });
  const trimD = (x, lead = true) => { let s = 0, e = x.length; while (lead && s < e && x[s] === "-") s++; while (e > s && x[e - 1] === "-") e--; return x.slice(s, e); };
  check(`#30 wikimedia slugify (maxLength ${ml})`, 250_000, () => rnd(idAlpha, 90),
    (s) => base(s).replace(/^-+|-+$/g, "").slice(0, ml).replace(/-+$/g, "") || "photo",
    (s) => trimD(trimD(base(s)).slice(0, ml), false) || "photo");
}
check("#29 trailing slashes", 1_000_000, () => rnd(["/", "//", "a", ":", "h", " "], 20), (s) => s.replace(/\/+$/, ""),
  (s) => { let e = s.length; while (e > 0 && s.charCodeAt(e - 1) === 47) e--; return s.slice(0, e); });
check("#38 fallbackLabel underscore trim", 1_000_000, () => rnd(["a", "1", "_", "-", " ", ".", "__", "Z", "é"], 40),
  (s) => s.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""),
  (s) => { const v = s.replace(/[^a-z0-9]+/g, "_"); let a = 0, e = v.length; while (a < e && v[a] === "_") a++; while (e > a && v[e - 1] === "_") e--; return v.slice(a, e); });

// ---------- stage0-runner.ts (#24 readMonumentNames, #25 unquote, #28 parseCuratedSources) ----------
const unquoteWith = (tail) => (value) => {
  const t = value.trim();
  if (t.startsWith('"')) { const end = t.lastIndexOf('"'); const q = end > 0 ? t.slice(0, end + 1) : t; try { return JSON.parse(q); } catch { return q.slice(1, -1); } }
  if (t.startsWith("'")) { const end = t.lastIndexOf("'"); return (end > 0 ? t.slice(1, end) : t.slice(1)).replace(/''/gu, "'"); }
  return t.replace(tail, "").trim();
};
const unquoteOld = unquoteWith(/\s+#.*$/u), unquoteNew = unquoteWith(/\s#.*$/u);
const valAlpha = ["a", "b", " ", "  ", "#", " #", "\t", "'", '"', "''", "\u00a0", "\u2028", "x y"];
check("#25 unquote comment strip", 1_000_000, () => rnd(valAlpha, 12), unquoteOld, unquoteNew);
const names = (VI, EN) => (yaml) => { const vi = VI.exec(yaml)?.[1], en = EN.exec(yaml)?.[1]; return { ...(vi ? { vi: unquoteNew(vi) } : {}), ...(en ? { en: unquoteNew(en) } : {}) }; };
const oldNames = names(/^ {4}vi:\s*(.+)$/mu, /^ {4}en:\s*(.+)$/mu), newNames = names(/^ {4}vi:\s*(\S.*)$/mu, /^ {4}en:\s*(\S.*)$/mu);
const nameLines = ["    vi: Chùa Một Cột", "    en: One Pillar Pagoda", "    vi:", "    en:", "    vi:  ", "    en: ", "    vi: 'Khuê Văn Các'", "  names:", "id: x", "    vi:\t", ""];
check("#24 readMonumentNames", 500_000, () => Array.from({ length: r(6) }, () => pick(nameLines)).join(pick(["\n", "\r\n"])), oldNames, newNames,
  (x, a, b) => /^ {4}(vi|en):[ \t]*$/m.test(x) ? "blank vi:/en: value as the last match candidate" : "other");
const curated = (RE, legacy) => (yaml) => {
  const out = []; let cur;
  const flush = () => { if (cur?.id && cur.url) out.push(cur); };
  for (const line of yaml.split(/\r?\n/u)) {
    const m = RE.exec(line); if (!m) continue;
    const dash = m[1], key = m[2], raw = legacy ? m[3] : (m[3] ?? "");
    if (dash) { flush(); cur = {}; }
    if (cur) cur[key] = unquoteNew(raw);
  }
  flush(); return out;
};
const curLines = ["  - id: s1", "    url: https://x", "    title:", "    title:   ", "    lang: vi", "  -  id: s2", "    url:\t", "  - id:", "    publisher: 'A ''b'''", "\u00a0 - id: z", "    url: a\u2028b"];
check("#28 parseCuratedSources", 500_000, () => Array.from({ length: r(8) }, () => pick(curLines) + pick(["", " ", "\t"])).join("\n"),
  curated(/^\s{2}(-\s)?\s*([a-z_]+):\s*(.*)$/u, true), curated(/^\s{2}(-\s)?\s*([a-z_]+):\s*(?:(\S.*))?$/u, false),
  (x) => /\u2028/.test(x) ? "value contains a line terminator (\\u2028)" : "other");

// ---------- fenced JSON (#33, #34/#42, #36/#37, #43) ----------
const fenceAlpha = ["```", "``", "`", "json", "JSON", "js", " ", "\n", "{", "}", "\"a\":1", "x", "\t"];
const genFence = () => rnd(fenceAlpha, 12);
const candidate = (bodyOf) => (raw) => { const t = raw.trim(); if (!t) return null; const body = bodyOf(t).trim(); const s = body.indexOf("{"), e = body.lastIndexOf("}"); return s === -1 || e <= s ? null : body.slice(s, e + 1); };
function extractFencedBody(text) { const open = text.indexOf("```"); if (open === -1) return null; let start = open + 3; if (text.slice(start, start + 4).toLowerCase() === "json") start += 4; while (start < text.length && /\s/.test(text.charAt(start))) start++; const close = text.indexOf("```", start); return close === -1 ? null : text.slice(start, close); }
check("#33 extractJsonCandidate", 1_000_000, genFence, candidate((t) => /```(?:json)?\s*([\s\S]*?)```/i.exec(t)?.[1] ?? t), candidate((t) => extractFencedBody(t) ?? t));
check("#36/#37 fenced body (trimmed)", 1_000_000, genFence, (t0) => { const t = t0.trim(); return (/```(?:json)?\s*([\s\S]*?)```/i.exec(t)?.[1] ?? t).trim(); },
  (t0) => { const t = t0.trim(); return (/```(?:json)?([\s\S]*?)```/i.exec(t)?.[1] ?? t).trim(); });
check("#34/#42 parseLlmJson / parseJsonContent strip", 1_000_000, genFence,
  (c) => c.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim(), (c) => c.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim());
check("#43 parseRubricResult brace slice", 1_000_000, genFence,
  (c) => { const s = c.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""); const a = s.indexOf("{"), e = s.lastIndexOf("}"); return a === -1 || e < a ? null : s.slice(a, e + 1); },
  (c) => { const u = c.trim().replace(/^```(?:json)?\s*/i, ""); const s = u.endsWith("```") ? u.slice(0, -3).trimEnd() : u; const a = s.indexOf("{"), e = s.lastIndexOf("}"); return a === -1 || e < a ? null : s.slice(a, e + 1); });

// ---------- #35 wikipedia stripHtml tag removal ----------
function removeTags(input) { let out = "", pos = 0; for (;;) { const s = input.indexOf("<", pos); if (s === -1) break; const e = input.indexOf(">", s + 1); if (e === -1) break; if (e === s + 1) { out += input.slice(pos, s + 1); pos = s + 1; continue; } out += input.slice(pos, s); pos = e + 1; } return out + input.slice(pos); }
check("#35 removeTags", 1_000_000, () => rnd(["<", ">", "a", " ", "\n", "/", "<>", "<p>", "</p>", "<<", ">>", "b"], 20), (s) => s.replace(/<[^>]+>/g, ""), removeTags);

// ---------- #39 cleanTitle split, #40 cleanQuote, #41 .env line ----------
check("#39 cleanTitle first segment", 1_000_000, () => rnd(["a", "b", " ", "|", " | ", "\n", "  ", "||", "\t"], 16),
  (n) => n.split(/\s+\|\s+/)[0].trim(),
  (n) => { let end = n.length; for (let i = n.indexOf("|"); i !== -1; i = n.indexOf("|", i + 1)) { if (i > 0 && /\s/.test(n[i - 1]) && /\s/.test(n[i + 1] ?? "")) { end = i; break; } } return n.slice(0, end).trim(); });
const QC = new Set(["\"", "'", "“", "”", "‘", "’"]);
check("#40 cleanQuote", 1_000_000, () => rnd(["\"", "'", "“", "”", "‘", "’", "a", " ", "b"], 14),
  (q) => q.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").trim(),
  (q) => { const t = q.trim(); let s = 0, e = t.length; while (s < e && QC.has(t[s])) s++; while (e > s && QC.has(t[e - 1])) e--; return t.slice(s, e).trim(); });
check("#41 loadEnvFile line", 1_000_000, () => (pick(["", "export ", "export  ", "exportX"]) + pick(["A", "_b", "K9", "9x", ""]) + pick(["", " ", "\t"]) + pick(["=", "", "=="]) + rnd(["v", " ", "\"", "'", "=", "#", "\r", "\u2028", "\u2029"], 6)).trim(),
  (t) => { const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(t); return m ? [m[1], m[2].trim()] : null; },
  (t) => { const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(t); return m ? [m[1], t.slice(m[0].length).trim()] : null; },
  (x) => /[\r\u2028\u2029]/.test(x) ? "value contains a lone \\r, \\u2028 or \\u2029" : "other");

// The two value-level quote strips after #41 are unchanged; not fuzzed.
let total = 0, totalBad = 0;
for (const x of results) {
  total += x.cases; totalBad += x.mismatches;
  console.log(`${x.mismatches === 0 ? "OK  " : "DIFF"} ${x.label}: ${x.cases.toLocaleString("en")} cases, ${x.mismatches} mismatches${x.mismatches ? " " + JSON.stringify(x.kinds) : ""}`);
  for (const e of x.examples) console.log(`       e.g. [${e.k}] input=${JSON.stringify(e.x).replace(/[\u2028\u2029]/g, (c) => "\\u" + c.charCodeAt(0).toString(16))} old=${e.old} new=${e.new}`);
}
console.log(`TOTAL: ${results.length} checks, ${total.toLocaleString("en")} cases, ${totalBad} mismatches`);

// ---------- real data: every sources.yaml in the timber checkout given as argv[2] ----------
if (process.argv[2]) {
  const { readdirSync, readFileSync, statSync } = await import("node:fs");
  const { join } = await import("node:path");
  const files = [];
  const walk = (d) => { for (const n of readdirSync(d)) { if (n === "node_modules" || n === ".git") continue; const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.ya?ml$/.test(n)) files.push(p); } };
  walk(process.argv[2]);
  let diffs = 0, blocks = 0;
  for (const f of files) {
    const y = readFileSync(f, "utf8");
    const pairs = [["parseExistingSourceBlocks", oldParse, newParse], ["provider", (t) => newParse(t).map((b) => OLD_PROV.exec(b.block)?.[1]), (t) => newParse(t).map((b) => NEW_PROV.exec(b.block)?.[1])],
      ["readMonumentNames", oldNames, newNames], ["parseCuratedSources", curated(/^\s{2}(-\s)?\s*([a-z_]+):\s*(.*)$/u, true), curated(/^\s{2}(-\s)?\s*([a-z_]+):\s*(?:(\S.*))?$/u, false)]];
    blocks += newParse(y).length;
    for (const [n, o, nw] of pairs) if (JSON.stringify(o(y)) !== JSON.stringify(nw(y))) { diffs++; console.log(`REAL DIFF ${n} in ${f}`); }
  }
  console.log(`REAL DATA: ${files.length} yaml files, ${blocks} source blocks, ${diffs} differences`);
}
