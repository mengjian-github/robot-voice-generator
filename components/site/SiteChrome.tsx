"use client";

// The shared header and footer for Robot Voice Generator (site-owned).
// One compact header row: brand on the left, a short nav group, the account control at the
// right end (never stretched across the bar); at phone width one drawer holds the same links.
// Every published page is reachable from the footer.

import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { AccountArea } from "@/components/AccountArea";
import { SiteEvents } from "../SiteEvents";
import { AnalyticsLoader } from "./AnalyticsLoader";

export type SiteChromeProps = {
  /** What each page passes: site_config.json. */
  config: SiteConfig;
  children: ReactNode;
  /** The page's title in <title>. */
  title?: string;
};

function pathOf(href: string): string {
  return href.split("#")[0].split("?")[0];
}

export function SiteHeader({
  config,
  currentPath,
}: {
  config: SiteConfig;
  /** Optional override; usePathname is the source of truth. */
  currentPath?: string;
}) {
  const [open, setOpen] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape") return;
      setOpen(false);
      menuTrigger.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  const pathname = usePathname();
  const current = currentPath ?? (pathOf(pathname ?? "/") || "/");
  const nav = config.nav;
  const brand = typeof config.brandLogo === "string" && config.brandLogo ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={config.brandLogo} alt={config.brandName} />
  ) : (
    <span className="site-mark" aria-hidden="true">
      RV
    </span>
  );

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <SiteEvents />
      <AnalyticsLoader />
      <header className="site-header" data-site-header>
      <div className="site-header-inner">
        <a className="site-brand" href="/" aria-label={`${config.brandName} home`}>
          <span className="site-brand-mark">{brand}</span>
          <span className="site-brand-name">{config.brandName}</span>
        </a>

        <nav className="site-nav" aria-label="Main">
          <ul>
            {nav.map((item) => {
              const active = item.href === current;
              return (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className={active ? "is-current" : undefined}
                    aria-current={active ? "page" : undefined}
                  >
                    {item.label}
                  </a>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="site-header-actions">
          <AccountArea />
          <button
            type="button"
            ref={menuTrigger} className="site-menu-button"
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="site-menu-bars" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </button>
        </div>
      </div>

      {open ? (
        <div className="site-menu" id="site-menu">
          <ul>
            {nav.map((item) => {
              const active = item.href === current;
              return (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className={active ? "is-current" : undefined}
                    aria-current={active ? "page" : undefined}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </a>
                </li>
              );
            })}
            <li className="site-menu-account">
              <AccountArea layout="list" />
            </li>
          </ul>
        </div>
      ) : null}
      </header>
    </>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  return (
    <>
      <SiteEvents />
      <AnalyticsLoader />
      <footer className="site-footer" data-site-footer>
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <span className="site-brand-mark" aria-hidden="true">
            <span className="site-mark">RV</span>
          </span>
          <p className="site-footer-note">{config.footerNote}</p>
        </div>
        <nav className="site-footer-groups" aria-label="Footer">
          {(config.footerGroups ?? []).map((group) => (
            <div className="site-footer-group" key={group.title}>
              <h2>{group.title}</h2>
              <ul>
                {group.links.map((link) => {
                  const external = /^https?:\/\//.test(link.href);
                  return (
                    <li key={`${link.href}:${link.label}`}>
                      <a
                        href={link.href}
                        {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})}
                      >
                        {link.label}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </div>
      <div className="site-footer-small">© {new Date().getFullYear()} {config.brandName}</div>
      </footer>
    </>
  );
}

export function SiteChrome({ config, children, title }: SiteChromeProps) {
  const current =
    typeof window === "undefined"
      ? ""
      : pathOf(window.location.pathname) || "/";
  // Re-render once on the client so the current link is marked after hydration.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const here = mounted && typeof window !== "undefined" ? pathOf(window.location.pathname) || "/" : current;

  return (
    <div className="site-chrome">
      <SiteHeader config={config} currentPath={here} />
      <main id="main" className="site-main">
        {title ? <h1 className="visually-hidden">{title}</h1> : null}
        {children}
      </main>
      <SiteFooter config={config} />
    </div>
  );
}
