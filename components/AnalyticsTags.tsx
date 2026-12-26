"use client";

// The owner's analytics tags (Plausible, GA4, Microsoft Clarity, Google Tag
// Manager, the Cloudflare Web Analytics beacon) mount once in the rendered
// body and inject only in the production build — never in a preview, where
// tag traffic would be recorded against the site's own reporting.
// Every address in this file is one of the site's analytics vendors; none of
// them is written here — they come from lib/site-config.json's analyticsTags.
import { useEffect } from "react";
import siteConfig from "../lib/site-config.json";
import { track } from "../lib/shipsite-events";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string } | null;
};

const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags ?? {};

function appendScript(src: string, attribute?: { name: string; value: string }, defer = false): HTMLScriptElement {
  const script = document.createElement("script");
  script.src = src;
  if (defer) {
    script.defer = true;
  } else {
    script.async = true;
  }
  if (attribute) script.setAttribute(attribute.name, attribute.value);
  document.head.appendChild(script);
  return script;
}

export function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (typeof document === "undefined") return;

    const loaded: string[] = [];

    // Google Analytics 4: dataLayer, gtag(), then the gtag.js loader.
    if (tags.ga4) {
      const w = window as Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };
      w.dataLayer = w.dataLayer ?? [];
      w.gtag = function gtag() {
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
      loaded.push("ga4");
    }

    // Microsoft Clarity: the queue function, then the tag loader.
    if (tags.clarity) {
      // The queue function carries its own queue, so a vendor stub that later
      // replaces window.clarity cannot call into an undefined array.
      const w = window as Window & { clarity?: (...args: unknown[]) => void };
      w.clarity = function clarity() {
        const fn = w.clarity as unknown as { q?: unknown[] } | undefined;
        (fn?.q ?? (fn!.q = [])).push(arguments);
      };
      appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
      loaded.push("clarity");
    }

    // Google Tag Manager: its dataLayer event, then the container loader.
    if (tags.gtm) {
      const w = window as Window & { dataLayer?: unknown[] };
      w.dataLayer = w.dataLayer ?? [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      // Defer so GTM's own stubs (including its clarity shim) install after
      // Clarity's tag has run its queued calls against the original queue.
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`, undefined, true);
      loaded.push("gtm");
    }

    // Cloudflare Web Analytics: the beacon, carrying its token.
    if (tags.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        name: "data-cf-beacon",
        value: JSON.stringify({ token: tags.cloudflare }),
      });
      loaded.push("cloudflare");
    }

    // Plausible: the owner's configured source, reporting for their domain.
    // An address that is not https is skipped, never loaded.
    const plausible = tags.plausible;
    if (plausible?.src && plausible.domain) {
      try {
        if (new URL(plausible.src).protocol === "https:") {
          appendScript(plausible.src, { name: "data-domain", value: plausible.domain });
          loaded.push("plausible");
        }
      } catch {
        // An unparseable source contributes no tag.
      }
    }

    if (loaded.length) track("measurement_tags_loaded", { kits: loaded.join(",") });
  }, []);

  return null;
}

export default AnalyticsTags;
