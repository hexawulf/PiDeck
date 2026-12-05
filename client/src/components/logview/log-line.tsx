import React from "react";

const TIMESTAMP_REGEX = /(\b[A-Za-z]{3}\s+[A-Za-z]{3}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(\s+[A-Z]{3,4})?\s+\d{4}\b|\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\b)/g;
const IP_ADDRESS_REGEX = /(\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b)/g;
const LOG_LEVEL_REGEX = /(\b(ERROR|WARN|INFO|DEBUG|SUCCESS)\b)/gi;

function renderWithQueryHighlight(
  text: string,
  query: string,
  isActiveLine: boolean,
  keyPrefix: string,
): React.ReactNode {
  if (!query) return text;
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const nodes: React.ReactNode[] = [];
  let pos = 0;
  let idx = lowerText.indexOf(lowerQuery, pos);
  while (idx !== -1) {
    if (idx > pos) nodes.push(text.slice(pos, idx));
    const matched = text.slice(idx, idx + query.length);
    nodes.push(
      <mark
        key={`${keyPrefix}-${idx}`}
        data-match-active={isActiveLine ? "true" : "false"}
        className={
          isActiveLine
            ? "rounded px-0.5 bg-pi-accent text-pi-on-accent font-semibold"
            : "rounded px-0.5 bg-pi-warning-soft text-pi-text"
        }
      >
        {matched}
      </mark>,
    );
    pos = idx + query.length;
    idx = lowerText.indexOf(lowerQuery, pos);
  }
  if (pos < text.length) nodes.push(text.slice(pos));
  return nodes.length > 0 ? <>{nodes}</> : text;
}

function renderSyntaxTokens(segment: string, query: string, isActiveLine: boolean, baseKey: string): React.ReactNode {
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  const combinedRegex = new RegExp(
    `(${TIMESTAMP_REGEX.source})|(${IP_ADDRESS_REGEX.source})|(${LOG_LEVEL_REGEX.source})`,
    "g",
  );

  let match: RegExpExecArray | null;
  while ((match = combinedRegex.exec(segment)) !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <React.Fragment key={`${baseKey}-t-${lastIndex}`}>
          {renderWithQueryHighlight(segment.slice(lastIndex, match.index), query, isActiveLine, `${baseKey}-p-${lastIndex}`)}
        </React.Fragment>,
      );
    }

    if (match[1]) {
      parts.push(
        <span key={`${baseKey}-ts-${lastIndex}`} className="text-cyan-400"> {/* theme-ok: terminal pane is dark in both themes */}
          {renderWithQueryHighlight(match[0], query, isActiveLine, `${baseKey}-tsm-${lastIndex}`)}
        </span>,
      );
    } else if (match[3]) {
      parts.push(
        <span key={`${baseKey}-ip-${lastIndex}`} className="text-orange-400"> {/* theme-ok: terminal pane is dark in both themes */}
          {renderWithQueryHighlight(match[0], query, isActiveLine, `${baseKey}-ipm-${lastIndex}`)}
        </span>,
      );
    } else if (match[5]) {
      const upper = match[0].toUpperCase();
      const cls =
        upper === "ERROR"
          ? "text-red-500 font-bold" // theme-ok: terminal pane is dark in both themes
          : upper === "WARN"
            ? "text-yellow-500 font-bold" // theme-ok: terminal pane is dark in both themes
            : upper === "SUCCESS"
              ? "text-green-500 font-bold" // theme-ok: terminal pane is dark in both themes
              : "text-blue-400"; // theme-ok: terminal pane is dark in both themes
      parts.push(
        <span key={`${baseKey}-lv-${lastIndex}`} className={cls}>
          {renderWithQueryHighlight(match[0], query, isActiveLine, `${baseKey}-lvm-${lastIndex}`)}
        </span>,
      );
    } else {
      parts.push(renderWithQueryHighlight(match[0], query, isActiveLine, `${baseKey}-o-${lastIndex}`));
    }
    lastIndex = combinedRegex.lastIndex;
  }
  if (lastIndex < segment.length) {
    parts.push(
      <React.Fragment key={`${baseKey}-e-${lastIndex}`}>
        {renderWithQueryHighlight(segment.slice(lastIndex), query, isActiveLine, `${baseKey}-em-${lastIndex}`)}
      </React.Fragment>,
    );
  }
  return <>{parts}</>;
}

export const LogLineHighlighter = React.memo(function LogLineHighlighter({
  line,
  highlightQuery = "",
  isActiveMatch = false,
  markRedacted = true,
}: {
  line: string;
  highlightQuery?: string;
  isActiveMatch?: boolean;
  markRedacted?: boolean;
}) {
  if (!line.trim()) return <>{"\u00A0"}</>;
  const q = highlightQuery.trim();
  if (markRedacted && line.includes("[REDACTED]")) {
    const segs = line.split("[REDACTED]");
    return (
      <>
        {segs.map((seg, i) => (
          <React.Fragment key={i}>
            {renderSyntaxTokens(seg, q, isActiveMatch, `r${i}`)}
            {i < segs.length - 1 && (
              <mark
                className="rounded bg-pi-warning-soft px-0.5 text-pi-text"
                title="Values that look like secrets are replaced with [REDACTED]"
                data-redacted
              >
                [REDACTED]
              </mark>
            )}
          </React.Fragment>
        ))}
      </>
    );
  }
  return <>{renderSyntaxTokens(line, q, isActiveMatch, "s")}</>;
});
