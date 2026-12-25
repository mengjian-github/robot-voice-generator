/**
 * The page metadata every route builds its <head> from. Titles and
 * descriptions come from the page's own approved copy; the site name and
 * origin come from lib/site-config.json, never a hard-coded domain.
 */
import type { Metadata } from "next";
import config from "@/lib/site-config.json";

type CopyLike = {
  title?: string;
  description?: string;
};

const origin = (config as { domain?: string }).domain
  ? `https://${(config as { domain?: string }).domain}`
  : "";

export function metaFrom(copy: CopyLike, path: string): Metadata {
  const title = copy.title || (config as { title?: string }).title || "";
  const description =
    copy.description || (config as { description?: string }).description || "";
  const url = origin ? `${origin}${path}` : undefined;
  return {
    title,
    description,
    alternates: url ? { canonical: url } : undefined,
    openGraph: {
      title,
      description,
      url,
      siteName: (config as { brandName?: string }).brandName,
      type: "website",
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
    },
  };
}
