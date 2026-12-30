import type { ReactNode } from "react";
import type { NativeRouteProps } from "./registry";
import content from "../../content/home.json";
import { Section, Points, Closing, Faq, HeroTool } from "../Layout";
import { RobotVoiceTool } from "./RobotVoiceTool";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import { Copy } from "../../lib/copy";
import AccountActions from "./AccountActions";
import type { SiteConfig } from "@/lib/site-config";

/** The home page: the working console first, then the plan's sections in order. */

function SectionBody({ section }: { section: (typeof content.sections)[number] }) {

  const parts: ReactNode[] = [];
  if (section.body) parts.push(<p key="body"><Copy text={section.body} /></p>);
  if (section.items?.length) {
    parts.push(
      <Points
        key="items"
        items={section.items.map((item) => ({ title: item.title, text: item.body }))}
      />,
    );
  }
  const steps = (section as { steps?: { title: string; body: string }[] }).steps;
  if (steps?.length) {
    parts.push(
      <ol key="steps" className="ss-points">
        {steps.map((step) => (
          <li key={step.title}>
            <h3 className="ss-point-title">{step.title}</h3>
            <p><Copy text={step.body} /></p>
          </li>
        ))}
      </ol>,
    );
  }
  if (section.table) {
    const table = section.table as {
      caption?: string;
      columns: string[];
      rows: Array<string | { cells: string[] }>;
      lastCheckedAt?: string;
    };
    const cellsOf = (row: string | { cells: string[] }): string[] =>
      typeof row === "string" ? [row] : row.cells;
    parts.push(
      <div className="ss-scroll" key="table">
        <table>
          {table.caption ? <caption>{table.caption}</caption> : null}
          <thead>
            <tr>
              {table.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, index) => (
              <tr key={index}>
                {cellsOf(row).map((cell, cellIndex) => (
                  <th key={cellIndex} scope={cellIndex === 0 ? "row" : undefined}>
                    <Copy text={cell} />
                  </th>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    );
  }
  return <>{parts}</>;
}

function StepsList({ steps, start = 1 }: { steps: { title: string; body: string }[]; start?: number }) {
  return (
    <ol className="step-list" start={start}>
      {steps.map((step) => (
        <li key={step.title}>
          <strong>{step.title}</strong> <Copy text={step.body} />
        </li>
      ))}
    </ol>
  );
}

function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: string[][] }) {
  return (
    <div className="ss-scroll">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) =>
                j === 0 ? (
                  <th key={j} scope="row" className="cell-title"><Copy text={cell} /></th>
                ) : (
                  <td key={j}><Copy text={cell} /></td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function GateTimingTable() {
  return (
    <DataTable
      caption="Measured results for “Dock seven is ready. Close the gate.” against the two-and-a-half-second loading-dock shot."
      head={["Version tested", "Measured result", "How it sits in the 2.50 s cut"]}
      rows={[
        ["Preset 1 Classic Metallic, starting values", "About 2.62 s", "A 2.50 s cut would catch the tail; keep it only if the picture can run longer"],
        ["Preset 2 Retro Computer", "About 2.27 s", "Leaves about 0.23 s in this shot; listen to “seven” on the intended speaker"],
        ["Preset 3 Sci-Fi Radio", "About 2.98 s", "Longer than the shot"],
        ["Preset 2 at 92 Hz, depth 38% vs 30%", "Both 36,378 samples", "Same duration, different audio; compare clarity without moving the picture edit"],
        ["Saved WAV at 92 Hz and 38%", "72,800 bytes, 1 channel, 16-bit, 16 kHz", "Downloaded file matched the preview byte for byte"],
      ]}
    />
  );
}

function OriginalMaterialFigure() {
  return (
    <figure className="guide-figure">
      <svg
        className="guide-flow"
        viewBox="0 0 680 108"
        role="img"
        aria-label="Diagram: one clean voice script passes through carrier frequency and modulation depth, then pacing and a light effect, to produce a consistent original machine voice."
      >
        <defs>
          <marker id="home-orig-head" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0 0 L8 4 L0 8 Z" fill="var(--color-text-dim, #5c6672)" stroke="none" />
          </marker>
        </defs>
        <rect x="1" y="30" width="140" height="48" rx="8" className="guide-flow-box" />
        <text x="71" y="51" textAnchor="middle" className="guide-flow-text">Clean script</text>
        <text x="71" y="68" textAnchor="middle" className="guide-flow-sub">one voice and tone</text>
        <path d="M144 54 H 174" className="guide-flow-arrow" markerEnd="url(#home-orig-head)" />
        <rect x="178" y="30" width="158" height="48" rx="8" className="guide-flow-box" />
        <text x="257" y="51" textAnchor="middle" className="guide-flow-text">Carrier &amp; depth</text>
        <text x="257" y="68" textAnchor="middle" className="guide-flow-sub">fixed metallic setting</text>
        <path d="M339 54 H 369" className="guide-flow-arrow" markerEnd="url(#home-orig-head)" />
        <rect x="373" y="30" width="140" height="48" rx="8" className="guide-flow-box" />
        <text x="443" y="51" textAnchor="middle" className="guide-flow-text">Pacing</text>
        <text x="443" y="68" textAnchor="middle" className="guide-flow-sub">commas and full stops</text>
        <path d="M516 54 H 546" className="guide-flow-arrow" markerEnd="url(#home-orig-head)" />
        <rect x="550" y="30" width="129" height="48" rx="8" className="guide-flow-box guide-flow-box--out" />
        <text x="614" y="59" textAnchor="middle" className="guide-flow-text guide-flow-text--ink">Machine voice</text>
      </svg>
      <figcaption className="guide-table-caption">
        Keep the script, preset and sliders consistent across lines so the machine reads as one character.
      </figcaption>
    </figure>
  );
}

function ProjectTakesFigure() {
  return (
    <figure className="guide-figure">
      <svg
        className="guide-flow"
        viewBox="0 0 680 96"
        role="img"
        aria-label="Diagram of a multi-line take workflow: name and save a candidate WAV, listen to it in the scene, change one setting, and export a new take rather than overwriting the good one."
      >
        <defs>
          <marker id="home-takes-head" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0 0 L8 4 L0 8 Z" fill="var(--color-text-dim, #5c6672)" stroke="none" />
          </marker>
        </defs>
        <rect x="1" y="24" width="150" height="48" rx="8" className="guide-flow-box" />
        <text x="76" y="45" textAnchor="middle" className="guide-flow-text">Export candidate</text>
        <text x="76" y="62" textAnchor="middle" className="guide-flow-sub">keep the good WAV</text>
        <path d="M154 48 H 186" className="guide-flow-arrow" markerEnd="url(#home-takes-head)" />
        <rect x="190" y="24" width="140" height="48" rx="8" className="guide-flow-box" />
        <text x="260" y="45" textAnchor="middle" className="guide-flow-text">Hear in scene</text>
        <text x="260" y="62" textAnchor="middle" className="guide-flow-sub">check timing</text>
        <path d="M333 48 H 365" className="guide-flow-arrow" markerEnd="url(#home-takes-head)" />
        <rect x="369" y="24" width="146" height="48" rx="8" className="guide-flow-box" />
        <text x="442" y="45" textAnchor="middle" className="guide-flow-text">Change one thing</text>
        <text x="442" y="62" textAnchor="middle" className="guide-flow-sub">one slider or phrase</text>
        <path d="M518 48 H 550" className="guide-flow-arrow" markerEnd="url(#home-takes-head)" />
        <rect x="554" y="24" width="125" height="48" rx="8" className="guide-flow-box guide-flow-box--out" />
        <text x="616" y="53" textAnchor="middle" className="guide-flow-text guide-flow-text--ink">Next take</text>
      </svg>
      <figcaption className="guide-table-caption">
        Save each candidate before adjusting settings; Clear also restores the first preset&apos;s sliders and empties the script.
      </figcaption>
    </figure>
  );
}

function HomeSectionContent({ section }: { section: (typeof content.sections)[number] }) {
  const steps = (section as { steps?: { title: string; body: string }[] }).steps ?? [];
  if (section.id === "presets" && section.body) {
    const sentences = section.body.match(/[^.!?]+[.!?]/g)?.map((s) => s.trim()) ?? [];
    return (
      <>
        <ul className="step-list step-list--bullets">
          {sentences.map((sentence) => (
            <li key={sentence}><Copy text={sentence} /></li>
          ))}
        </ul>
        <SectionBody section={{ ...section, body: "" }} />
      </>
    );
  }
  if (section.id === "worked-example" && steps.length >= 5) {
    return (
      <>
        {section.body ? <p><Copy text={section.body} /></p> : null}
        <StepsList steps={steps.slice(0, 2)} />
        <GateTimingTable />
        <StepsList steps={steps.slice(2)} start={3} />
      </>
    );
  }
  if (section.id === "troubleshooting" && section.items?.length) {
    return (
      <>
        {section.body ? <p><Copy text={section.body} /></p> : null}
        <DataTable
          caption="What went missing or sounded wrong, and the adjustment to try before rendering again."
          head={["What you hear", "What to try"]}
          rows={section.items.map((it) => [it.title, it.body])}
        />
      </>
    );
  }
  if (section.id === "original-material") {
    return (
      <>
        {section.body ? <p><Copy text={section.body} /></p> : null}
        <OriginalMaterialFigure />
        {section.items?.length ? (
          <Points items={section.items.map((it) => ({ title: it.title, text: it.body }))} />
        ) : null}
      </>
    );
  }
  if (section.id === "project-limits") {
    return (
      <>
        {section.body ? <p><Copy text={section.body} /></p> : null}
        <ProjectTakesFigure />
        {steps.length ? <StepsList steps={steps} /> : null}
      </>
    );
  }
  return <SectionBody section={section} />;
}

export default function HomePage({ config }: NativeRouteProps) {
  const strings = uiStringsFor("en");
  const cfg = config as SiteConfig;
  const closing = content.sections[content.sections.length - 1];
  const sections = content.sections.slice(0, -1);
  const lastChecked = (content as { lastChecked?: string }).lastChecked;

  return (
    <>
      <SiteHeader config={cfg} currentPath="/" />
      <main id="main">
        <HeroTool title={content.h1} intro={content.heroText} id="tool">
          <RobotVoiceTool
            strings={strings}
            scriptId="rvv-script"
            presetId="rvv-preset"
            carrierId="rvv-carrier"
            depthId="rvv-depth"
            submitId="rvv-submit"
            outputId="rvv-output"
          />
        </HeroTool>

        {sections.map((section, index) => (
          <Section key={section.id} id={section.id === "tool" ? "studio-console" : section.id} title={section.title}>
            <HomeSectionContent section={section} />
            {index === 0 ? (
              <>
                {/* Kept inside the first section so every section pair shares one spacing rhythm. */}
                <div className="home-signin"><AccountActions /></div>
                {lastChecked ? (
                  <p className="page-updated">
                    <time dateTime={lastChecked}>Last checked {lastChecked}.</time>
                  </p>
                ) : null}
              </>
            ) : null}
          </Section>
        ))}

        <p className="guide-crosslink">Learn the full method step by step: <a href="/guides/how-to-make-a-robot-voice/">How to Make a Robot Voice</a>.</p>

        {content.faq?.length ? (
          <Faq
            items={content.faq.map((entry) => ({ question: entry.question, answer: entry.answer }))}
          />
        ) : null}

      <Closing
          id={closing.id}
          title={closing.title}
          line={closing.body}
          action={
            <a className="ss-button ss-primary" href="#tool">
              {closing.items?.[0]?.title ?? "Render robot voice"}
            </a>
          }
        />
      </main>
      <SiteFooter config={cfg} />
    </>
  );
}

