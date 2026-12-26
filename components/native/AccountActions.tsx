"use client";

// Post-launch finding [account access]: a visible sign-in and a guest
// purchase-restore action on home and pricing. Sign-in is only offered when
// /api/auth/config reports the Google client configured (sign_in_ready), so
// free use and guest checkout stay untouched. Restore asks the Worker to match
// the verified Google session's email to a paid order server-side; nothing is
// granted from a return URL and no payment is started here.

import { useEffect, useState } from "react";

import { AccountArea, useAccount } from "@/components/AccountArea";

// The page's own sign-in: when the Worker's Google sign-in is configured the
// page shows one working control (data-shipsite-google-login); while the config
// is being read it shows that same control disabled, never a broken one. It is
// replaced by the header avatar the moment the visitor signs in, so the page
// never shows a second account control.
export function PageSignIn({ className, layout = "menu" }: { className?: string; layout?: "menu" | "list" }) {
  const account = useAccount();
  if (account.status === "signed-in") return null;
  return <AccountArea className={className} layout={layout} />;
}

type State =
  | { kind: "loading" }
  | { kind: "hidden" }
  | { kind: "ready"; signIn: boolean; signedIn: boolean };

export default function AccountActions() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/auth/config", { credentials: "same-origin", cache: "no-store", headers: { accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then(async (body) => {
        if (!live) return;
        const signInReady = body?.sign_in_ready === true;
        if (!signInReady) return setState({ kind: "hidden" });
        let signedIn = false;
        try {
          const me = await fetch("/api/auth/me", { credentials: "same-origin", cache: "no-store" });
          signedIn = me.ok;
        } catch {
          signedIn = false;
        }
        if (live) setState({ kind: "ready", signIn: !signedIn, signedIn });
      })
      .catch(() => {
        if (live) setState({ kind: "hidden" });
      });
    return () => {
      live = false;
    };
  }, []);

  async function restore() {
    setBusy(true);
    setRestoreMsg(null);
    try {
      const r = await fetch("/api/pay/restore", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json", "x-requested-with": "fetch" },
      });
      const body = await r.json().catch(() => ({}));
      if (r.status === 401) setRestoreMsg("Sign in with Google first — your purchase is matched to your account's email.");
      else if (body?.restored) setRestoreMsg(`Restored: your ${body.plan} pass is active on this account.`);
      else if (body?.reason === "already_active" || body?.reason === "already_restored") setRestoreMsg("Your pass is already active on this account.");
      else setRestoreMsg("No paid purchase found for this account's email.");
    } catch {
      setRestoreMsg("Could not reach the server — try again.");
    } finally {
      setBusy(false);
    }
  }

  if (state.kind !== "ready") return null;
  // Restore stays visible once sign-in is configured, including while signed
  // in: that is the cross-device path (a guest purchase, then the same email
  // signed in on another device). The Google control itself only shows when
  // the visitor is signed out.
  const returnTo = typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;

  return (
    <div className="account-actions">
      {state.signIn ? (
        <a className="btn btn--ghost" data-shipsite-google-login href={`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`}>
          Sign in with Google
        </a>
      ) : null}
      <button type="button" className="btn btn--secondary" data-shipsite-restore-purchase onClick={restore} disabled={busy}>
        {busy ? "Checking…" : "Restore purchase"}
      </button>
      {restoreMsg ? (
        <p className="account-actions__msg" role="status" aria-live="polite">
          {restoreMsg}
        </p>
      ) : null}
    </div>
  );
}
