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

/** Data tables and a signal-flow figure: real tool facts set where the text
 *  explains them, drawn from the shipped presets in RobotVoiceTool. */
function GuideDataTable({
  caption,
  head,
  rows,
}: {
  caption: string;
  head: string[];
  rows: ReactNode[][];
}) {
  return (
    <figure className="guide-figure">
      <div className="ss-scroll">
        <table className="compare-table guide-table">
          <caption>{caption}</caption>
          <thead>
            <tr>
              {head.map((label) => (
                <th key={label} scope="col">{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) =>
                  cellIndex === 0 ? (
                    <th key={cellIndex} scope="row">{cell}</th>
                  ) : (
                    <td key={cellIndex}>{cell}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  );
}

function PresetCell({ icon, name }: { icon: string; name: string }) {
  return (
    <span className="guide-preset-cell">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="guide-preset-icon" src={icon} alt="" width={32} height={32} />
      {name}
    </span>
  );
}

/** The shipped presets, exactly as RobotVoiceTool defines them. */
function PresetTable() {
  return (
    <GuideDataTable
      caption="The three presets as the tool ships them. Carrier is the ring-modulation tone in Hz, depth is modulation strength, filter is the low-pass cutoff in Hz, and grit is the added roughness stage."
      head={["Preset", "Carrier", "Depth", "Filter", "Grit"]}
      rows={[
        [
          <PresetCell key="p1" icon="/images/entities/preset-classic-metallic.svg" name="1 Classic Metallic" />,
          "58 Hz", "0.55", "2600 Hz", "4",
        ],
        [
          <PresetCell key="p2" icon="/images/entities/preset-retro-computer.svg" name="2 Retro Computer" />,
          "92 Hz", "0.38", "3400 Hz", "6",
        ],
        [
          <PresetCell key="p3" icon="/images/entities/preset-sci-fi-radio.svg" name="3 Sci-Fi Radio" />,
          "132 Hz", "0.70", "1900 Hz", "3",
        ],
      ]}
    />
  );
}

/** What you hear → the cause the text explains → the matching fix. */
function ClarityTable() {
  return (
    <GuideDataTable
      caption="Clarity problems map to one of the three causes above; fix the cause, then render again and judge the whole line."
      head={["What you hear", "Likely cause", "Fix"]}
      rows={[
        ["Consonants and word endings disappear", "Depth set too deep", "Reduce modulation depth, shorten the sentence if depth has to stay low"],
        ["Metallic layer feels thin, harsh or detached", "Carrier mismatched to the voice", "Move carrier frequency in small steps; return to the preset value if you drift"],
        ["Whole phrases blur together", "Unbroken strings of syllables", "Add a full stop or comma where the meaning turns, or split the sentence"],
      ]}
    />
  );
}

/** The three preview checks of section 3 and the final saved-file check. */
function RenderCheckTable() {
  return (
    <GuideDataTable
      caption="Judge in this order at step 5 of the flow; the downloaded WAV is the last check, not a repeat of the preview."
      head={["Check", "Listen for", "It passes when"]}
      rows={[
        ["Pronunciation", "How the synthesizer read each word (A/B untreated take)", "No word is read in a way you did not intend"],
        ["Intelligibility", "Short words and final consonants under the effect", "You can transcribe the line without guessing"],
        ["Metallic character", "Machine-treated tone around the spoken words", "It reads as robotic, not as a burst of buzz"],
        ["Downloaded WAV", "The saved file opened in your audio player", "It plays the same take, including its timing and ending"],
      ]}
    />
  );
}

function RoutesTable() {
  return (
    <GuideDataTable
      caption="The two routes this guide compares, judged on what each one actually does to your line."
      head={["", "Browser route (this tool)", "Audio-editor route"]}
      rows={[
        ["Input", "Typed English text", "A recording or audio file you make first"],
        ["Robot effect", "Ring modulation, two controls, numbered presets", "The editor's ring-modulation effect, set by hand"],
        ["Where it runs", "In the browser, nothing to install", "Installed desktop software"],
        ["Fit", "A short rendered line, quickly", "Detailed post-production inside a larger project"],
      ]}
    />
  );
}

/** The measured timings from section 3, side by side so a reader can compare takes at a glance. */
function StationTakesTable() {
  return (
    <GuideDataTable
      caption="Takes measured in this worked example on the station line, with the exact preset or slider change behind each result."
      head={["Take and setting", "Result", "What it tells you"]}
      rows={[
        ["Preset 2 (92 Hz, 38% depth)", "2.849 s WAV", "Started at 0.10 s, ends near 2.949 s — about five hundredths of a second before the 3 s cut"],
        ["Preset 1 (58 Hz, 55% depth)", "About 3.28 s", "Runs past the three-second cut"],
        ["Preset 3 (132 Hz, 70% depth)", "About 3.74 s", "Runs past the cut"],
        ["Preset 3 adjusted to 110 Hz and 50% depth", "59,773 samples (unchanged count)", "Audio changed while sample count stayed the same"],
        ["Preset 2 after manual values", "45,585 samples", "Manual values stayed visible; preset change alters delivery"],
        ["Preset 2 at 92 Hz, 31% vs 38% depth", "Both 91,214 bytes", "Byte count matched while the sound data differed; compare by listening"],
      ]}
    />
  );
}

function WorkedExampleBody({ body, routes }: { body: string; routes: Set<string> }) {
  const paras = body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const first = paras.slice(0, 2).join("\n\n");
  const middle = paras.slice(2, 5).join("\n\n");
  const last = paras.slice(5).join("\n\n");
  return (
    <>
      {first ? <BodyBlocks body={first} routes={routes} /> : null}
      <FlowFigure />
      {middle ? <BodyBlocks body={middle} routes={routes} /> : null}
      <StationTakesTable />
      {last ? <BodyBlocks body={last} routes={routes} /> : null}
    </>
  );
}

function FlowFigure() {
  return (
    <figure className="guide-figure">
      <svg
        className="guide-flow"
        viewBox="0 0 640 100"
        role="img"
        aria-label="Flow diagram: the untreated synthesized speech and the processed take form the A/B pair; ring modulation with a carrier tone and modulation depth creates the metallic sound between them."
      >
        <defs>
          <marker id="guide-flow-head" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0 0 L8 4 L0 8 Z" className="guide-flow-arrow" fill="var(--color-text-dim, #5c6672)" stroke="none" />
          </marker>
        </defs>
        <rect x="1" y="28" width="186" height="46" rx="8" className="guide-flow-box" />
        <text x="94" y="47" textAnchor="middle" className="guide-flow-text">Untreated speech</text>
        <text x="94" y="65" textAnchor="middle" className="guide-flow-sub">what the synthesizer said</text>
        <path d="M190 51 H 220" className="guide-flow-arrow" />
        <rect x="227" y="28" width="186" height="46" rx="8" className="guide-flow-box" />
        <text x="320" y="47" textAnchor="middle" className="guide-flow-text">Ring modulation</text>
        <text x="320" y="65" textAnchor="middle" className="guide-flow-sub">carrier tone × modulation depth</text>
        <path d="M416 51 H 446" className="guide-flow-arrow" />
        <rect x="453" y="28" width="186" height="46" rx="8" className="guide-flow-box guide-flow-box--out" />
        <text x="546" y="56" textAnchor="middle" className="guide-flow-text guide-flow-text--ink">Processed take</text>
      </svg>
      <figcaption className="guide-table-caption">
        The A/B pair the tool plays side by side: the same synthesized line before and after ring modulation, where the carrier tone and depth set the metallic colour.
      </figcaption>
    </figure>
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
                <Link href="#other-routes" className="ss-button ss-secondary">{secondaryCta.label}</Link>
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
                {section.id === "worked-example" ? (
                  <WorkedExampleBody body={section.body} routes={routes} />
                ) : (
                  <BodyBlocks body={section.body} routes={routes} />
                )}
                {section.id === "presets-and-controls" ? <PresetTable /> : null}
                {section.id === "clarity-fixes" ? <ClarityTable /> : null}
                {section.id === "render-your-own-line" ? <RenderCheckTable /> : null}
                {section.id === "other-routes" ? <RoutesTable /> : null}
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
