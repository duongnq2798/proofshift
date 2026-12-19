import type { Block, Cell, Item, ReportDocument } from "./report-types.js";

const STYLE = `
:root {
  --bg: #fbfaf7; --fg: #1d1d1b; --muted: #6a675f; --rule: #dedbd2; --accent: #b4540a; --band: #f1eee6;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #17171a; --fg: #e8e6df; --muted: #9a978d; --rule: #34343a; --accent: #f0a45d; --band: #1f1f24; }
}
* { box-sizing: border-box; }
body {
  margin: 0; background: var(--bg); color: var(--fg);
  font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
}
main { max-width: 52rem; margin: 0 auto; padding: 2.5rem 1.25rem 4rem; }
.eyebrow { margin: 0; color: var(--muted); font-size: .85rem; letter-spacing: .08em; text-transform: uppercase; }
h1 { margin: .35rem 0 1.5rem; padding-bottom: 1rem; border-bottom: 3px solid var(--accent); font-size: 1.55rem; line-height: 1.3; }
h2 { margin: 2rem 0 .6rem; color: var(--accent); font-size: 1rem; letter-spacing: .06em; text-transform: uppercase; }
h3 { margin: 1.2rem 0 .4rem; font-size: 1rem; }
p { margin: .5rem 0; }
.banner { margin: 0 0 1.25rem; padding: .6rem .9rem; border-left: 4px solid var(--accent); background: var(--band); }
.note { color: var(--muted); font-size: .88rem; }
a { color: var(--accent); }
table { width: 100%; margin: .6rem 0; border-collapse: collapse; font-size: .88rem; }
th, td { padding: .35rem .5rem; border-bottom: 1px solid var(--rule); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
th { color: var(--muted); font-weight: 600; }
ul { margin: .4rem 0; padding-left: 1.2rem; }
li { margin: .25rem 0; }
ul.timeline { padding-left: 0; list-style: none; border-left: 2px solid var(--rule); }
ul.timeline li { position: relative; padding-left: 1rem; }
ul.timeline li.cont { padding-left: 4.2rem; color: var(--muted); }
ul.timeline time { display: inline-block; min-width: 3.2rem; margin-right: .5rem; color: var(--accent); font-variant-numeric: tabular-nums; font-weight: 600; }
@page { size: A4; margin: 16mm; }
@media print {
  :root { --bg: #fff; --fg: #000; --muted: #444; --rule: #bbb; --accent: #8a3f05; --band: #f3f3f3; }
  body { font-size: 11pt; }
  main { max-width: none; padding: 0; }
  a { color: inherit; text-decoration: none; }
  table, tr, li { break-inside: avoid; }
  h2 { break-after: avoid; }
}
`;

export function escapeHtml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function cellHtml(cell: Cell): string {
  const text = escapeHtml(cell.text);
  return cell.href === undefined ? text : `<a href="${escapeHtml(cell.href)}">${text}</a>`;
}

function itemHtml(item: Item, timeline: boolean): string {
  if (!timeline) return `<li>${cellHtml(item.cell)}</li>`;
  if (item.time === undefined || item.time === "") return `<li class="cont">${cellHtml(item.cell)}</li>`;
  return `<li><time>${escapeHtml(item.time)}</time>${cellHtml(item.cell)}</li>`;
}

function tableHtml(head: readonly string[], rows: readonly Cell[][]): string {
  const header = `<tr>${head.map((name) => `<th>${escapeHtml(name)}</th>`).join("")}</tr>`;
  const body = rows.map((row) => `<tr>${row.map((cell) => `<td>${cellHtml(cell)}</td>`).join("")}</tr>`);
  return `<table>\n${[header, ...body].join("\n")}\n</table>`;
}

function blockHtml(block: Block): string {
  switch (block.kind) {
    case "p":
      return `<p>${cellHtml(block.cell)}</p>`;
    case "sub":
      return `<h3>${escapeHtml(block.title)}</h3>`;
    case "table":
      return tableHtml(block.head, block.rows);
    case "list": {
      const items = block.items.map((item) => itemHtml(item, block.timeline)).join("\n");
      return `<ul${block.timeline ? ' class="timeline"' : ""}>\n${items}\n</ul>`;
    }
  }
}

/** One self-contained page: inline CSS, a system font stack, no scripts, no assets. */
export function renderHtml(doc: ReportDocument): string {
  const banner = doc.banner === undefined ? [] : [`<p class="banner">${escapeHtml(doc.banner)}</p>`];
  const sections = doc.sections.map((section) =>
    [`<section>`, `<h2>${escapeHtml(section.title)}</h2>`, ...section.blocks.map(blockHtml), `</section>`].join("\n"),
  );
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>Night-shift handover · ${escapeHtml(doc.date)}</title>`,
    `<style>${STYLE}</style>`,
    "</head>",
    "<body>",
    "<main>",
    `<p class="eyebrow">Night-shift handover · ${escapeHtml(doc.date)}</p>`,
    ...banner,
    `<h1>${escapeHtml(doc.headline)}</h1>`,
    ...sections,
    "</main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}
