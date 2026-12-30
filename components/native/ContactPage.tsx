"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import type { ContentPage } from "@/lib/content-types";
import type { SiteConfig } from "@/lib/site-config";
import { Copy } from "@/lib/copy";

type Props = { content: ContentPage; config?: unknown };

export default function ContactPage({ content, config }: Props) {
  const cfg = config as SiteConfig | undefined;
  const [status, setStatus] = useState("");
  const [sending, setSending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setSending(true);
    setStatus("");
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && out.ok) {
        setStatus("Your message was stored. We reply to the address you left.");
        form.reset();
      } else {
        setStatus(out.error ? `The message was not stored: ${out.error}` : "The message was not stored. Please try again.");
      }
    } catch {
      setStatus("The message could not be sent. Check your connection and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <>
      {cfg ? <SiteHeader config={cfg} currentPath="/contact/" /> : null}
      <main id="main" className="page-shell">
        <div className="page-narrow">
          <h1>{content.h1}</h1>
          <p className="page-lede"><Copy text={content.heroText ?? ""} /></p>
          {(content as { show_last_updated?: boolean; lastChecked?: string }).show_last_updated === true
            && (content as { lastChecked?: string }).lastChecked ? (
            <p className="page-updated">
              <time dateTime={(content as { lastChecked?: string }).lastChecked}>
                {`Last checked ${(content as { lastChecked?: string }).lastChecked}.`}
              </time>
            </p>
          ) : null}

          <form data-shipsite-contact onSubmit={onSubmit} className="contact-form">
            <div className="field">
              <label htmlFor="contact-email">Your email</label>
              <input
                id="contact-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@example.com"
              />
            </div>
            <div className="field">
              <label htmlFor="contact-message">Message</label>
              <textarea
                id="contact-message"
                name="message"
                required
                rows={7}
                placeholder="What you were making, what happened, and how we can reproduce it."
              />
            </div>
            <button type="submit" className="btn btn--primary" disabled={sending} aria-busy={sending}>
              {sending ? "Sending…" : "Send message"}
            </button>
            <p data-shipsite-status role="status" aria-live="polite" className="contact-status">
              {status}
            </p>
          </form>

          {content.sections.map((s) => (
            <section key={s.id} id={s.id} className="page-section">
              <h2>{s.title}</h2>
              {s.body ? <p><Copy text={s.body} /></p> : null}
              {s.items && s.id === "what-to-write" ? (
                <div className="ss-scroll">
                  <table>
                    <caption>Each kind of report and the details that let us reproduce it</caption>
                    <thead>
                      <tr>
                        <th scope="col">Report type</th>
                        <th scope="col">What to include</th>
                      </tr>
                    </thead>
                    <tbody>
                      {s.items.map((it) => (
                        <tr key={it.title}>
                          <th scope="row" className="cell-title"><Copy text={it.title} /></th>
                          <td><Copy text={it.body} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : s.items ? (
                <ul className="doc-list">
                  {s.items.map((it) => (
                    <li key={it.title}>
                      <strong>{it.title}</strong>
                      <p><Copy text={it.body} /></p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}

          <p className="doc-back">
            <Link href="/#tool">Back to the robot voice generator</Link>
          </p>
        </div>
      </main>
      {cfg ? <SiteFooter config={cfg} /> : null}
    </>
  );
}
