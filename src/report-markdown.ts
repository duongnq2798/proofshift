import type { Block, Cell, Item, ReportDocument } from "./report-types.js";

function cellText(cell: Cell): string {
  const text = cell.text.replaceAll("|", "\\|").replaceAll("\n", " ");
  return cell.href === undefined ? text : `[${text}](${cell.href})`;
}

function itemLine(item: Item, timeline: boolean): string {
  if (!timeline) return `- ${cellText(item.cell)}`;
  return item.time === undefined || item.time === "" ? `  - ${cellText(item.cell)}` : `- **${item.time}** ${cellText(item.cell)}`;
}

function tableLines(head: readonly string[], rows: readonly Cell[][]): string[] {
  return [
    `| ${head.join(" | ")} |`,
    `| ${head.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cellText).join(" | ")} |`),
  ];
}

function blockLines(block: Block): string[] {
  switch (block.kind) {
    case "p":
      return [cellText(block.cell)];
    case "sub":
      return [`### ${block.title}`];
    case "table":
      return tableLines(block.head, block.rows);
    case "list":
      return block.items.map((item) => itemLine(item, block.timeline));
  }
}

/** The handover note as Markdown: the headline in bold, then the sections in order. */
export function renderMarkdown(doc: ReportDocument): string {
  const lines = [`# Night-shift handover · ${doc.date}`, ""];
  if (doc.banner !== undefined) lines.push(`> ${doc.banner}`, "");
  lines.push(`**${doc.headline}**`, "");
  for (const section of doc.sections) {
    lines.push(`## ${section.title}`, "");
    for (const block of section.blocks) lines.push(...blockLines(block), "");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
