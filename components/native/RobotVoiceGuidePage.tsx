import type { ReactNode } from "react";
import Link from "next/link";
import guide from "../../content/guides-how-to-make-a-robot-voice.json";
import type { NativeRouteProps } from "./registry";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import type { SiteConfig } from "@/lib/site-config";

/** Inline markdown for approved copy. Internal links render only when the target
 *  route exists in config.routes, so no approved label ever points at a 404. */
function renderInline(text: string, routes: Set<string>): ReactNode[] {
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|`([^`]+)`/g;
  const nodes: ReactNode[] = [];
  let last = 0;
  let key = 0;
  let m: RegExpExecArray | null;
  while ((m = pattern.exec(text))) {
    if (m.index > last) nodes.push(text.slice(last, m.index));
    if (m[1] && m[2]) {
      const label = m[1];
      const href = m[2];
      const targetPath = href.split("#")[0] || "/";
      const internalOk =
        href.startsWith("http") ||
        href.startsWith("#") ||
        routes.has(targetPath) ||
        routes.has(targetPath.replace(/\/?$/, "/"));
      if (href.startsWith("http")) {
        nodes.push(
          <a key={key++} href={href} target="_blank" rel="noopener noreferrer" className="copy-link">
            {label}
          </a>,
        );
      } else if (internalOk) {
        nodes.push(
          <Link key={key++} href={href} className="copy-link">
            {label}
          </Link>,
        );
      } else {
        nodes.push(label);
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

function BodyBlocks({ body, routes }: { body: string; routes: Set<string> }) {
  const blocks = body.split("\n\n").filter((block) => block.trim().length > 0);
  return (
    <div className="guide-prose">
      {blocks.map((block, index) => {
        const lines = block
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean);
        if (lines.length > 1 && lines.every((line) => /^\d+\.\s+/.test(line))) {
          return (
            <ol key={index} className="guide-steps">
              {lines.map((line, itemIndex) => (
                <li key={itemIndex}>{renderInline(line.replace(/^\d+\.\s+/, ""), routes)}</li>
              ))}
            </ol>
          );
        }
        return <p key={index}>{renderInline(block, routes)}</p>;
      })}
    </div>
  );
}

export default function RobotVoiceGuidePage({ config }: NativeRouteProps) {
  const cfg = config as SiteConfig;
  const guidePath = "/guides/how-to-make-a-robot-voice/";
  const routes = new Set<string>();
  for (const route of cfg.routes) {
    routes.add(route.path);
    routes.add(route.path.replace(/\/?$/, "/"));
  }
  const primaryCta = guide.ctas[0] ?? { label: "Make a robot voice now", href: "/#tool" };
  const secondaryCta = guide.ctas[1];
  const closingSection = guide.sections.find((s) => s.id === "render-your-own-line");
  const faqId = "guide-faq";

  return (
    <>
      <SiteHeader config={cfg} currentPath={guidePath} />
      <main id="main">
        <section className="ss-hero guide-hero" aria-labelledby="guide-title">
          <div className="guide-container">
            <h1 id="guide-title" className="text-display">{guide.h1}</h1>
            <p className="ss-hero-lead guide-lead">{guide.heroText}</p>
            <div className="guide-hero-actions">
              <Link href={primaryCta.href} className="ss-button ss-primary">{primaryCta.label}</Link>
              {secondaryCta ? (
                <Link href="#other-routes" className="ss-button guide-button-secondary">{secondaryCta.label}</Link>
              ) : null}
            </div>
          </div>
        </section>

        <div className="guide-container guide-layout">
          <aside className="guide-rail" aria-label="On this page">
            <nav className="guide-toc" aria-label="On this page">
              <p className="guide-toc-title">On this page</p>
              <ul>
                {guide.sections.map((section) => (
                  <li key={section.id}>
                    <a href={`#${section.id}`}>{section.title}</a>
                  </li>
                ))}
                <li>
                  <a href={`#${faqId}`}>FAQ</a>
                </li>
              </ul>
            </nav>
          </aside>

          <div className="guide-content">
            {guide.sections.map((section) => (
              <section key={section.id} id={section.id} className="page-section guide-section" aria-labelledby={`${section.id}-title`}>
                <h2 id={`${section.id}-title`}>{section.title}</h2>
                <BodyBlocks body={section.body} routes={routes} />
                {section.items && section.items.length > 0 ? (
                  <div className="ss-cards guide-cards" data-columns={section.items.length}>
                    {section.items.map((item) => (
                      <article key={item.title} className="card guide-card">
                        <h3>{item.title}</h3>
                        <p>{renderInline(item.body, routes)}</p>
                      </article>
                    ))}
                  </div>
                ) : null}
                {section.id === closingSection?.id ? (
                  <div className="guide-inline-cta">
                    <Link href={primaryCta.href} className="ss-button ss-primary">{primaryCta.label}</Link>
                  </div>
                ) : null}
              </section>
            ))}

            <section id={faqId} className="page-section guide-section" aria-labelledby={`${faqId}-title`}>
              <h2 id={`${faqId}-title`}>FAQ</h2>
              <dl className="doc-faq">
                {guide.faq.map((qa) => (
                  <div key={qa.question}>
                    <dt>{qa.question}</dt>
                    <dd>{renderInline(qa.answer, routes)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </div>
        </div>
      </main>
      <SiteFooter config={cfg} />
    </>
  );
}
