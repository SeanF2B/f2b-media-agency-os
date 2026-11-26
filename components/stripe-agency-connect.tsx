"use client";

import { useState, type FormEvent } from "react";

/** Launchpad (agency): connect F2B's own Stripe in one paste. Saves the live key, creates the webhook in Stripe and
 *  switches payments to live. The same key powers one-click "Connect with Stripe" for every client account. */
export function StripeAgencyConnect({ onConnected }: { onConnected?: () => void }) {
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function connect(event?: FormEvent, pastedKey?: string) {
    event?.preventDefault();
    const value = (pastedKey ?? key).trim();
    if (!value || saving) return;
    setSaving(true); setError("");
    try {
      const live = value.startsWith("sk_live_") || value.startsWith("rk_live_");
      const response = await fetch("/api/onboarding", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "stripe", ...(live ? { liveKey: value } : { testKey: value }) }) });
      const payload = await response.json().catch(() => ({})) as { settings?: { stripe?: { liveKey?: boolean; testKey?: boolean } }; error?: string };
      if (!response.ok || !(live ? payload.settings?.stripe?.liveKey : payload.settings?.stripe?.testKey)) throw new Error(payload.error || "Stripe couldn't be connected.");
      setKey(""); setDone(true); onConnected?.();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Stripe couldn't be connected."); }
    finally { setSaving(false); }
  }

  if (done) return <p className="dfs-connect-ok" role="status"><span className="dfs-connect-dot" /> Stripe connected. Clients can now connect their own Stripe in one click from their Launchpad.</p>;
  return <form id="lp-stripe" className="dfs-connect" onSubmit={(event) => void connect(event)}>
    <div className="dfs-connect-head"><b>Connect F2B Media's Stripe</b><span>Card, Apple Pay, Google Pay and Revolut Pay on invoices, proposals and onboarding, and it turns on one-click Stripe for every client.</span></div>
    <a className="lp-button" href="https://dashboard.stripe.com/apikeys" target="_blank" rel="noopener noreferrer">1. Open Stripe and copy your secret key</a>
    <label><span>2. Paste it here</span><input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} onPaste={(event) => { const pasted = event.clipboardData.getData("text").trim(); if (/^(sk|rk)_(live|test)_[A-Za-z0-9]{20,}$/.test(pasted)) { event.preventDefault(); setKey(pasted); void connect(undefined, pasted); } }} placeholder="sk_live_…" required /></label>
    <button type="submit" className="primary-button" disabled={saving || !key.trim()}>{saving ? "Connecting…" : "Connect"}</button>
    <small>Pasting connects straight away. The payment webhook is created for you and the key is stored encrypted.</small>
    {error && <p className="dfs-connect-error" role="alert">{error}</p>}
  </form>;
}
