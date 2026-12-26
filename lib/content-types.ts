/**
 * The shape of a page's approved copy (content/<page>.json). One type for
 * every long-copy page so the legal, pricing and contact routes share it.
 */

export type ContentTable = {
  caption?: string;
  columns: string[];
  rows: { cells: string[]; status?: string }[];
  lastCheckedAt?: string;
};

export type ContentSection = {
  id: string;
  title: string;
  body?: string;
  items?: { title: string; body: string }[];
  steps?: { title: string; body: string }[];
  table?: ContentTable;
};

export type ContentPage = {
  title: string;
  description: string;
  h1?: string;
  heroText?: string;
  ctas?: { label: string; href?: string; action?: string; product?: string; primary?: boolean }[];
  sections: ContentSection[];
  faq?: { question: string; answer: string }[];
  /** Owner-approved copy flag: show the page's last-updated marker. */
  show_last_updated?: boolean;
  /** The date the marker prints (YYYY-MM-DD). */
  lastChecked?: string;
  schema?: unknown;
};
