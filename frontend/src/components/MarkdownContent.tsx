import type { ReactNode } from "react";

interface MarkdownProps {
  text: string;
  activeCitation?: number | null;
  onCitationClick?: (n: number) => void;
}

function renderInline(
  text: string,
  activeCitation?: number | null,
  onCitationClick?: (n: number) => void
): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\$\$\$?[^$]+\$\$\$?|\[\d+(?:\s*,\s*\d+)*\])/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={i} style={{ color: "var(--color-ink)", fontWeight: 500 }}>
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={i}>{part.slice(1, -1)}</em>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={i} className="mono" style={{ fontSize: "0.9em" }}>
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      const inner = part.replace(/^\$+|\$+$/g, "").replace(/\\text\{([^}]+)\}/g, "$1");
      return (
        <span key={i} className="mono" style={{ fontSize: "0.92em", color: "var(--color-ink)" }}>
          {inner}
        </span>
      );
    }
    const citeMatch = /^\[(\d+(?:\s*,\s*\d+)*)\]$/.exec(part);
    if (citeMatch) {
      const nums = citeMatch[1].split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
      return (
        <span key={i} style={{ display: "inline-flex", gap: "2px", verticalAlign: "baseline" }}>
          {nums.map((n) => {
            const isActive = activeCitation === n;
            return onCitationClick ? (
              <button
                key={n}
                type="button"
                className={`cite-pill${isActive ? " cite-pill--active" : ""}`}
                onClick={() => onCitationClick(n)}
                title={`Jump to verified source #${n}`}
              >
                [{n}]
              </button>
            ) : (
              <span key={n} className="cite-pill">
                [{n}]
              </span>
            );
          })}
        </span>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith("|") && trimmed.includes("|", 1);
}

function isSeparatorRow(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  if (!trimmed) return false;
  return trimmed.split("|").every((cell) => /^:?-{2,}:?$/.test(cell.trim()) || cell.trim() === "");
}

function parseCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map((c) => c.replace(/\s*\$\s*/g, "$").replace(/\s+/g, " ").trim());
}

/**
 * Renders LLM answers and SEC 10-K filing chunks with structured HTML tables,
 * clean prose blocks, and clickable [n] source citation badges.
 */
export function MarkdownContent({ text, activeCitation, onCitationClick }: MarkdownProps) {
  const cleaned = text.replace(/\t+/g, " ").replace(/&amp;/g, "&");
  const lines = cleaned.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Detect Markdown table block (>= 2 pipe lines)
    if (isTableRow(trimmed) && i + 1 < lines.length && isTableRow(lines[i + 1])) {
      const tableLines: string[] = [];
      while (i < lines.length && isTableRow(lines[i])) {
        tableLines.push(lines[i]);
        i += 1;
      }
      const sepIdx = tableLines.findIndex(isSeparatorRow);
      const headerCells = sepIdx > 0 ? parseCells(tableLines[0]) : parseCells(tableLines[0]);
      const dataLines = sepIdx >= 0 ? tableLines.slice(sepIdx + 1) : tableLines.slice(1);
      const colCount = Math.max(headerCells.length, ...dataLines.map((l) => parseCells(l).length), 1);

      blocks.push(
        <div key={`tbl-${i}`} className="md-table-wrap">
          <table className="md-table">
            <thead>
              <tr>
                {Array.from({ length: colCount }).map((_, cIdx) => (
                  <th key={cIdx}>{renderInline(headerCells[cIdx] || "", activeCitation, onCitationClick)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataLines
                .filter((dl) => !isSeparatorRow(dl))
                .map((dl, rIdx) => {
                  const cells = parseCells(dl);
                  return (
                    <tr key={rIdx}>
                      {Array.from({ length: colCount }).map((_, cIdx) => {
                        const val = cells[cIdx] || "";
                        const isNum = cIdx > 0 && /^[\d$(),.%+-]/.test(val);
                        return (
                          <td key={cIdx} className={isNum ? "num mono" : undefined}>
                            {renderInline(val, activeCitation, onCitationClick)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings (#, ##, ###, ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      blocks.push(
        <h4 key={`h-${i}`} className="md-heading">
          {renderInline(headingMatch[2], activeCitation, onCitationClick)}
        </h4>
      );
      i += 1;
      continue;
    }

    // Bullet / numbered lists
    if (/^(\*|-|\d+\.)\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^(\*|-|\d+\.)\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^(\*|-|\d+\.)\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="md-list">
          {items.map((item, j) => (
            <li key={j}>{renderInline(item, activeCitation, onCitationClick)}</li>
          ))}
        </ul>
      );
      continue;
    }

    const startsNextTable = (idx: number) =>
      isTableRow(lines[idx]) && idx + 1 < lines.length && isTableRow(lines[idx + 1]);

    // Regular paragraph lines grouped until blank or structural line
    const para: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !startsNextTable(i) &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^(\*|-|\d+\.)\s+/.test(lines[i].trim())
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    if (para.length === 0) {
      // Defensive guard so unexpected single-line tokens can never stall the parser loop
      para.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      <p key={`p-${i}`} style={{ marginBottom: "8px", lineHeight: 1.6 }}>
        {renderInline(para.join(" "), activeCitation, onCitationClick)}
      </p>
    );
  }

  return <div className="md-body">{blocks}</div>;
}
