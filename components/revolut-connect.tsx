"use client";

import { useState, type FormEvent } from "react";

/** Launchpad: connect Revolut Business for invoice Pay now links, right here (no page jump). Same API as Books → Invoicing → Settings. */
export function RevolutConnect({ onConnected }: { onConnected?: () => void }) {
  const [key, setKey] = useState("");
  const [mode, setMode] = useState<"live" | "sandbox">("live");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  async function connect(event?: FormEvent, pastedKey?: string) {
    event?.preventDefault();
    const value = (pastedKey ?? key).trim();
    if (!value || saving) return;
    setSaving(true); setError("");
    try {
      const response = await fetch("/api/invoicing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "save-payments", scope: "agency", revolutKey: value, revolutMode: mode }) });
      const payload = await response.json().catch(() => ({})) as { payments?: { revolut?: { connected?: boolean } }; error?: string };
      if (!response.ok || !payload.payments?.revolut?.connected) throw new Error(payload.error || "Revolut couldn't be connected.");
      setKey(""); setDone(true); onConnected?.();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Revolut couldn't be connected."); }
    finally { setSaving(false); }
  }

  if (done) return <p className="dfs-connect-ok" role="status"><span className="dfs-connect-dot" /> Revolut connected. Every invoice now has a Pay now button.</p>;
  return <form id="lp-revolut" className="dfs-connect" onSubmit={(event) => void connect(event)}>
    <div className="dfs-connect-head"><b>Revolut Business (optional, lower fees)</b><span>Revolut Pay already comes with Stripe in one click. Connect Revolut directly only if you want Revolut's lower fees: pay by bank capped at €5, plus card, Apple Pay and Google Pay.</span></div>
    <a className="lp-button" href="https://business.revolut.com/settings/apis?tab=merchant-api" target="_blank" rel="noopener noreferrer">1. Open Revolut and copy your key</a>
    <label><span>2. Paste your Merchant API secret key</span><input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} onPaste={(event) => { const pasted = event.clipboardData.getData("text").trim(); if (/^sk_[A-Za-z0-9_-]{20,}$/.test(pasted)) { event.preventDefault(); setKey(pasted); void connect(undefined, pasted); } }} placeholder="sk_…" required /></label>
    <label><span>Mode</span><select value={mode} onChange={(event) => setMode(event.target.value as "live" | "sandbox")}><option value="live">Live</option><option value="sandbox">Sandbox (testing)</option></select></label>
    <button type="submit" className="primary-button" disabled={saving || !key.trim()}>{saving ? "Checking key…" : "Test & connect"}</button>
    <small>Pasting the key connects straight away. If Revolut asks, turn on online payments (Merchant) first. The key is stored encrypted and the payment webhook is set up for you.</small>
    {error && <p className="dfs-connect-error" role="alert">{error}</p>}
  </form>;
}
