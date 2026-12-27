"use client";

/**
 * A legal document page (privacy, terms, cookies, refund): a single reading
 * column set on the content edge, with the page's own section titles as a
 * quick index rail on desktop and a compact list on a phone. Sections come
 * from content/<page>.json in order.
 */

import Link from "next/link";
import type { ContentSection } from "@/lib/content-types";
import type { SiteConfig } from "@/lib/site-config";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { ContentPage } from "@/lib/content-types";
import { Copy } from "@/lib/copy";

type Props = { content: ContentPage; config?: unknown; current?: string };

export default function LegalPage({ content, config, current }: Props) {
  const cfg = config as SiteConfig | undefined;
  const sections = content.sections;
  const here = current ?? "/";
  // A content page that sets show_last_updated (e.g. /pricing/) surfaces its last-checked
  // date as a visible marker; other pages without it render no marker (unchanged).
  const showLastUpdated = (content as { show_last_updated?: boolean }).show_last_updated === true;
  const lastUpdated = showLastUpdated && content.lastChecked
    ? `Last checked ${content.lastChecked}.`
    : "";
  return (
    <>
      {cfg ? <SiteHeader config={cfg} currentPath={here} /> : null}
      <header className="page-head">
        <div className="shell">
          <h1 className="page-title">{content.h1 || content.title}</h1>
          {content.heroText ? <p className="lede"><Copy text={content.heroText} /></p> : null}

  {lastUpdated ? (
          <p className="page-updated">
            <time dateTime={content.lastChecked ?? undefined}>{lastUpdated}</time>
          </p>
        ) : null}
        </div>
      </header>

      <div className="shell doc-layout">
        <nav className="doc-rail" aria-label="On this page">
          <p className="doc-rail-label">On this page</p>
          <ol>
            {sections.map((s, i) => (
              <li key={String(s.id)}>
                <a href={`#${String(s.id)}`}>
                  <span className="doc-rail-num">{i + 1}</span>
                  {" "}
                  <span>{s.title}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="doc-body">
          {sections.map((s) => (
            <section key={String(s.id)} id={String(s.id)} className="doc-section">
              <h2>{s.title}</h2>
              {s.body ? <p><Copy text={s.body} /></p> : null}
              {s.items?.map((it: { title: string; body: string }) => (
                <div key={it.title} className="doc-item">
                  <h3>{it.title}</h3>
                  <p><Copy text={it.body} /></p>
                </div>
              ))}
              {s.steps?.map((it: { title: string; body: string }) => (
                <div key={it.title} className="doc-item">
                  <h3>{it.title}</h3>
                  <p><Copy text={it.body} /></p>
                </div>
              ))}
              {s.table ? (
                <div className="ss-scroll">
                  <table>
                    {s.table.caption ? <caption>{s.table.caption}</caption> : null}
                    <thead>
                      <tr>
                        {s.table.columns.map((col: string) => (
                          <th key={col} scope="col">{col}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {s.table.rows.map((row: string | { cells: string[] }, i: number) => {
                        const cells = Array.isArray(row) ? row : (row as { cells: string[] }).cells;
                        return (
                          <tr key={i}>
                            {cells.map((cell, j) => (
                              <td key={j}><Copy text={cell} /></td>
                            ))}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>
          ))}

          {content.faq?.length ? (
            <section id="faq" className="doc-section">
              <h2>Common questions</h2>
              <dl className="doc-faq">
                {content.faq.map((qa) => (
                  <div key={qa.question}>
                    <dt>{qa.question}</dt>
                    <dd><Copy text={qa.answer} /></dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}

          <p className="doc-back">
            <Link href="/">Back to the robot voice generator</Link>
          </p>
        </div>
      </div>
      {cfg ? <SiteFooter config={cfg} /> : null}
    </>
  );
}

export { LegalPage };
