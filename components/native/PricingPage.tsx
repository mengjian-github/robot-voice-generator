import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { metaFrom } from "@/lib/meta";
import type { SiteConfig } from "@/lib/site-config";
import content from "@/content/pricing.json";
import config from "@/lib/site-config.json";

import { Copy } from "@/lib/copy";
import AccountActions, { PageSignIn } from "./AccountActions";

export const metadata: Metadata = metaFrom(content, "/pricing/");

type Tier = {
  id: string;
  name: string;
  price: string;
  priceNote: string;
  lead: string;
  points: string[];
  specs?: string;
  cta: string;
  href: string;
  checkout?: boolean;
  product?: string;
  featured?: boolean;
};

const tiers: Tier[] = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    priceNote: "no sign-up",
    lead: "The core robot text-to-speech engine, free for every render.",
    points: [
      "Free robot voice renders, up to 1,000 characters each",
      "All voice-effect presets",
      "WAV download",
    ],
    cta: "Use the free tool",
    href: "/#tool",
  },
  {
    id: "starter-pass",
    name: "Starter Pass",
    price: "$4.99",
    priceNote: "once",
    lead: "For scripts and monetized videos that outgrow the free tier.",
    points: [
      "Render long scripts in one go instead of splitting them",
      "Commercial-use licensing for monetized videos, client work and campaigns",
    ],
    specs: "20,000 characters per render and per month · WAV download",
    cta: "Get Starter Pass",
    href: "/api/pay/checkout?plan=starter-pass",
    checkout: true,
    product: "starter-pass",
    featured: true,
  },
  {
    id: "studio-pass",
    name: "Studio Pass",
    price: "$19.99",
    priceNote: "once",
    lead: "Long scripts, batch work and full commercial licensing.",
    points: [
      "Render whole episodes in one go — ten batch scripts per session",
      "Commercial-use licensing for monetized videos, client work and campaigns",
    ],
    specs: "100,000 characters per render and per month · WAV download",
    cta: "Get Studio Pass",
    href: "/api/pay/checkout?plan=studio-pass",
    checkout: true,
    product: "studio-pass",
  },
];

const comparison = content.sections.find((s) => s.id === "comparison");
const trust = content.sections.find((s) => s.id === "payment-trust");
const plans = content.sections.find((s) => s.id === "plans");

export default function PricingPage() {
  const cfg = config as unknown as SiteConfig;
  return (
    <>
      <SiteHeader config={cfg} currentPath="/pricing/" />
      <main id="main" className="page-shell">
        <div className="page-narrow">
          <div className="page-head">
            <h1>{content.h1}</h1>
            <PageSignIn />
          </div>
          <p className="page-lede"><Copy text={content.heroText} /></p>
          {(content as { show_last_updated?: boolean; lastChecked?: string }).show_last_updated === true
            && (content as { lastChecked?: string }).lastChecked ? (
            <p className="page-updated">
              <time dateTime={(content as { lastChecked?: string }).lastChecked}>
                {`Last checked ${(content as { lastChecked?: string }).lastChecked}.`}
              </time>
            </p>
          ) : null}

          <section id={plans?.id ?? "plans"}>
          {plans?.title ? <h2>{plans.title}</h2> : null}
          <div className="pricing-grid">
            {tiers.map((t) => (
              <div key={t.id} className={t.featured ? "tier tier-featured" : "tier"}>
                <h2>{t.name}</h2>
                <p className="tier-price">
                  <span className="tier-amount">{t.price}</span>{" "}
                  <span className="tier-note">{t.priceNote}</span>
                </p>
                <p className="tier-lead">{t.lead}</p>
                <ul className="tier-points">
                  {t.points.map((p) => (
                    <li key={p}><Copy text={p} /></li>
                  ))}
                </ul>
                {t.specs ? <p className="tier-specs">{t.specs}</p> : null}
                {t.checkout ? (
                  <a
                    className="btn btn--primary tier-btn"
                    href={t.href}
                    data-shipsite-checkout
                    data-product={t.product}
                    data-shipsite-cta
                    data-shipsite-moment="page"
                    data-shipsite-offer={t.product}
                  >
                    {t.cta}
                  </a>
                ) : (
                  <Link className="btn btn--secondary tier-btn" href={t.href}>
                    {t.cta}
                  </Link>
                )}
              </div>
            ))}
          </div>
          <p className="pricing-once"><Copy text={plans?.body ?? ""} /></p>
          <AccountActions />
          </section>

          {comparison?.table ? (
            <section id="comparison" className="page-section">
              <h2>{comparison.title}</h2>
              <p><Copy text={comparison.body} /></p>
              <div className="ss-scroll">
                <table>
                  <caption>{comparison.table.caption}</caption>
                  <thead>
                    <tr>
                      <th scope="col">Feature</th>
                      <th scope="col">Starter Pass</th>
                      <th scope="col">Studio Pass</th>
                    </tr>
                  </thead>
                  <tbody>
                    {comparison.table.rows.map((row, i) => {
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
            </section>
          ) : null}

          {trust ? (
            <section id="payment-trust" className="page-section">
              <h2>{trust.title}</h2>
              <p><Copy text={trust.body} /></p>
            </section>
          ) : null}

          <section id="faq" className="page-section">
            <h2>{content.faq[0] ? "Billing questions" : null}</h2>
            <dl className="doc-faq">
              {content.faq.map((qa) => (
                <div key={qa.question}>
                  <dt>{qa.question}</dt>
                  <dd><Copy text={qa.answer} /></dd>
                </div>
              ))}
            </dl>
          </section>

          <div className="doc-back-links">
            <p className="doc-back">
              <Link href="/#tool">Make a robot voice now</Link>
            </p>
            <p className="doc-back">
              Step-by-step method: <Link href="/guides/how-to-make-a-robot-voice/">How to Make a Robot Voice</Link>
            </p>
          </div>
        </div>
      </main>
      <SiteFooter config={cfg} />
    </>
  );
}
