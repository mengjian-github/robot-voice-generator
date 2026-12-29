"use client";

// The site's analytics tags (GA4, Clarity, GTM, Cloudflare beacon, Plausible),
// loaded from lib/site-config.json's analyticsTags on the production build
// only. Renders nothing: each tag is appended to document.head from one
// effect. Skips itself if it already ran, so mounting it beside SiteEvents in
// both SiteHeader and SiteFooter stays a single load.

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

export function AnalyticsLoader() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const doc = document as Document & { __rvAnalyticsLoaded?: boolean };
    if (doc.__rvAnalyticsLoaded) return;
    doc.__rvAnalyticsLoaded = true;

    const tags = siteConfig.analyticsTags;
    if (!tags) return;

    const script = (src: string, attrs: Record<string, string> = {}) => {
      const el = document.createElement("script");
      el.src = src;
      el.async = true;
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      document.head.appendChild(el);
    };

    if (tags.ga4) {
      const w = window as typeof window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag(...args: unknown[]) {
        w.dataLayer!.push(args);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      script(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    if (tags.clarity) {
      const w = window as typeof window & {
        clarity?: (...args: unknown[]) => void;
      };
      w.clarity =
        w.clarity ||
        function clarity(...args: unknown[]) {
          const q = (w.clarity as unknown as { q?: unknown[] }).q || [];
          (w.clarity as unknown as { q: unknown[] }).q = q;
          q.push(args);
        };
      script(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    if (tags.gtm) {
      const w = window as typeof window & { dataLayer?: Record<string, unknown>[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      script(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    if (tags.cloudflare) {
      script("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    if (tags.plausible) {
      try {
        if (new URL(tags.plausible.src).protocol === "https:") {
          script(tags.plausible.src, { "data-domain": tags.plausible.domain });
        }
      } catch {
        // Invalid URL: skip the tag.
      }
    }
  }, []);

  return null;
}
