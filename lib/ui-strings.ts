/** Every string the site's code uses, in the primary language.
 *
 * Page copy lives in content/*.json. Everything else a visitor reads comes
 * from here: the tool's labels, buttons, placeholders, progress and result
 * states, error messages and their fixes, aria-labels, the header's and the
 * footer's own words. A component never writes a sentence inline.
 *
 * How a page uses it: the page (a server component) knows its language
 * (the resolved locale's code, or siteConfig.language) and passes
 * `uiStringsFor(language)` to its "use client" tool as a prop; the tool
 * renders `t.someKey`. This module imports nothing, so a client component
 * that does import it ships only these strings, never lib/site-config.json.
 * A new language is then a data change: add its entry below and its pages
 * under /{code}/, and no component changes.
 */
export type UiStrings = Record<string, string>;

/** The strings of one language. Every key a component reads must exist here;
 * a key left out shows nothing, so keep this object complete. */
export const primary: UiStrings = {
  // ── Robot voice tool (robot-voice-render) ────────────────────────────
  scriptLabel: "Your line",
  scriptPlaceholder: "Type the line you want a machine to say…",
  scriptHint: "English, up to 1,000 characters. The first render loads a 21.5 MB voice on this device. Your text stays here.",
  fileEmpty: "0 / 1000",
  sampleAction: "Try a sample line",
  sampleLoaded: "Sample line loaded. Press Render robot voice.",
  clearAction: "Clear",
  cleared: "Cleared. The console is empty.",
  primaryNotReady: "Type a line first",
  primaryLabel: "Render robot voice",
  renderingLabel: "Rendering…",
  workingLabel: "Synthesizing speech, then applying the robot chain — nothing is uploaded.",
  optionsLabel: "More options",
  optionsHint: "Presets set the starting balance; tune by ear.",
  presetLabel: "Preset",
  presetOptions: JSON.stringify([
    { value: "1", label: "1 — Classic Metallic" },
    { value: "2", label: "2 — Retro Computer" },
    { value: "3", label: "3 — Sci-Fi Radio" },
  ]),
  carrierLabel: "Carrier frequency",
  depthLabel: "Modulation depth",
  resultLabel: "Your take",
  playLabel: "Play",
  pauseLabel: "Pause",
  seekLabel: "Position",
  downloadLabel: "Download WAV",
  audioFallback: "Your browser cannot play this take. Download the WAV instead.",
  errorTooLong: "This line is over the 1,000-character limit. Trim it, then render.",
  errorNoVoice: "The local English voice could not load. Check your connection and retry.",
  errorNoAudioEngine: "This browser has no offline audio engine, so the take cannot be rendered here. Try Chrome, Edge or Safari.",
  errorUnsupported: "This browser cannot render audio. Try Chrome, Edge or Safari.",
  errorGeneric: "Rendering failed. Your text is still here — try again.",
  retryAction: "Try again",

  // ── Contact form ─────────────────────────────────────────────────────
  contactNameLabel: "Name (optional)",
  contactTopicLabel: "What is this about?",
  contactTopicPreset: "Preset or pronunciation",
  contactTopicBilling: "Passes and billing",
  contactTopicBug: "Something is broken",
  contactTopicOther: "Something else",
  contactMessageLabel: "Message",
  contactMessagePlaceholder: "Tell us what happened, what line you rendered, and which preset.",
  contactEmailLabel: "Email for the reply",
  contactEmailPlaceholder: "you@example.com",
  contactSubmit: "Send message",
  contactSending: "Sending…",
  contactSuccess: "Message stored. We reply by email, usually within two working days.",
  contactError: "Could not send right now. Your text is still here — try again.",
  contactErrorEmail: "Add an email address so we can reply.",
  contactErrorShort: "Tell us a little more (at least 20 characters).",

  // ── Header / footer chrome ───────────────────────────────────────────
  navMenuLabel: "Menu",
  navHome: "Tool",
  navPricing: "Pricing",
  navContact: "Contact",
  footerGroupProduct: "Product",
  footerGroupLegal: "Legal",
  footerGroupCompany: "Company",
  footerHome: "Robot voice tool",
  footerPricing: "Pricing",
  footerContact: "Contact",
  footerPrivacy: "Privacy",
  footerTerms: "Terms",
  footerCookies: "Cookies",
  footerRefund: "Refunds",
  footerNote: "Renders run on your device. No account needed for personal use.",
  skipLink: "Skip to the tool",
};

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {};
// Partial<UiStrings> is the authoring shape; at lookup time the merged set
// must be a full UiStrings (every key present after { ...primary, ...own }).

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = (translations[code] ?? translations[code.split("-")[0]] ?? {}) as UiStrings;
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.errorTooLong, { limit: "1,000" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
