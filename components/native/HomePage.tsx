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

        {/* The page's own sign-in: one working Google control when the Worker has it
            configured (data-shipsite-google-login); it leaves the page on sign-in. */}
        <div className="home-signin"><AccountActions /></div>

        {lastChecked ? (
          <p className="page-updated">
            <time dateTime={lastChecked}>Last checked {lastChecked}.</time>
          </p>
        ) : null}

        {sections.map((section) => (
          <Section key={section.id} id={section.id === "tool" ? "studio-console" : section.id} title={section.title}>
            <SectionBody section={section} />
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

