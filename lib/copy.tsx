import type { ReactNode } from "react";
import Link from "next/link";

/**
 * Renders a string of approved copy that may carry inline markdown
 * ([label](href), **bold**, `code`) as React nodes, so links become real
 * anchors and never leak their markdown syntax into the page.
 */
export function Copy({ text }: { text: string }) {
  if (!text) return null;
  const nodes: ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1]) {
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
  return <>{nodes}</>;
}
