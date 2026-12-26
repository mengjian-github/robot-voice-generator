import type { ReactNode } from "react";
import Link from "next/link";

// Inline markdown that a paragraph of approved copy may carry: [label](href),
// **bold**, `code`. The scanner walks the string and rebuilds it as nodes, so
// every link becomes a real anchor and no bracket syntax ever reaches the page.
const INLINE = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;

/** Parse one line of copy into React nodes. A label with no href stays text
 *  ([pricing page] without a target is never a broken anchor). */
function parseInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  INLINE.lastIndex = 0;
  while ((m = INLINE.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1] && m[2]) {
      const href = m[2];
      const label = m[1];
      if (href.startsWith("http")) {
        nodes.push(
          <a key={key++} href={href} target="_blank" rel="noopener noreferrer" className="copy-link">
            {label}
          </a>,
        );
      } else {
        nodes.push(
          <Link key={key++} href={href} className="copy-link">
            {label}
          </Link>,
        );
      }
    } else if (m[3]) {
      nodes.push(<strong key={key++}>{m[3]}</strong>);
    } else if (m[4]) {
      nodes.push(<code key={key++}>{m[4]}</code>);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/**
 * Renders a string of approved copy that may carry inline markdown
 * ([label](href), **bold**, `code`) as React nodes, so links become real
 * anchors and never leak their markdown syntax into the page. Block markers
 * the copy uses (`## ` heading, `> ` callout, `1. ` item) split the string
 * into those elements; everything else stays a paragraph.
 */
export function Copy({ text }: { text: string }) {
  if (!text) return null;
  if (/^\s*(?:##\s|>\s|\d+\.\s)/m.test(text)) return <BlockCopy text={text} />;
  return <>{parseInline(text)}</>;
}

const HEADING = /^##\s+(.*)$/;
const CALLOUT = /^>\s?(.*)$/;
const ITEM = /^\d+\.\s+(.*)$/;

/** Build a page body from the copy's block markers. Items run as an ordered
 *  list, callouts as a bordered aside, headings as h3 inside the section
 *  heading level, and every other line stays a paragraph. */
function BlockCopy({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const paragraphs: string[] = [];
  const flushParagraphs = (keyBase: number) => {
    paragraphs.splice(0).forEach((line, i) => {
      out.push(<p key={`p-${keyBase}-${i}`}>{parseInline(line)}</p>);
    });
  };

  let key = 0;
  let list: { key: string; items: ReactNode[] } | null = null;
  const flushList = () => {
    if (list) out.push(<ol key={list.key}>{list.items}</ol>);
    list = null;
  };
  let aside: { key: string; lines: ReactNode[] } | null = null;
  const flushAside = () => {
    if (aside) out.push(<aside key={aside.key} className="ss-callout">{aside.lines}</aside>);
    aside = null;
  };
  const flushAll = () => {
    flushParagraphs(key);
    flushList();
    flushAside();
  };

  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) {
      flushAll();
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) {
      flushAll();
      out.push(<h3 key={`h-${key++}`}>{parseInline(heading[1])}</h3>);
      continue;
    }
    const item = line.match(ITEM);
    if (item) {
      flushParagraphs(key);
      flushAside();
      if (!list) list = { key: `l-${key++}`, items: [] };
      list.items.push(<li key={`i-${key++}`}>{parseInline(item[1])}</li>);
      continue;
    }
    const callout = line.match(CALLOUT);
    if (callout) {
      flushParagraphs(key);
      flushList();
      if (!aside) aside = { key: `a-${key++}`, lines: [] };
      aside.lines.push(<p key={`c-${key++}`}>{parseInline(callout[1])}</p>);
      continue;
    }
    flushList();
    flushAside();
    paragraphs.push(line);
    key += 1;
  }
  flushAll();
  return <>{out}</>;
}
