"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";

/*
 * "Add the app to your home screen" card, shown after sign-in on phones.
 * - Android Chrome/Edge/Samsung: one-tap Install button (beforeinstallprompt).
 * - iPhone/iPad Safari: step-by-step guide with an arrow at the right Safari button
 *   (iOS 26 hides Share behind the ••• button; older iOS has Share in the bottom bar).
 * - Opened inside WhatsApp / Gmail / Instagram etc.: asks them to open it in Safari/Chrome
 *   first (those in-app browsers can't add to the home screen), with copy-link / open-in-Chrome.
 * - Never shows again once the app is opened from the home screen icon.
 * - "Maybe later" snoozes it for 3 days. It can always be reopened from the profile menu.
 */

export type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }> };

type Platform = "ios-safari" | "ios-other" | "in-app" | "android" | "desktop";

const SNOOZE_KEY = "f2b-install-snooze-until";
const INSTALLED_KEY = "f2b-app-installed";
const SNOOZE_DAYS = 3;

function readStore(key: string) { try { return window.localStorage.getItem(key); } catch { return null; } }
function writeStore(key: string, value: string) { try { window.localStorage.setItem(key, value); } catch { /* private mode: nothing to remember */ } }

export function isRunningAsApp() {
  if (typeof window === "undefined") return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches;
}

function detect(): { platform: Platform; ios26: boolean; ipad: boolean; inAppName: string; android: boolean } {
  const ua = navigator.userAgent || "";
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const ios = /iPhone|iPod/.test(ua) || ipad;
  const android = /Android/i.test(ua);
  const inApp = ua.match(/FBAN|FBAV|Instagram|WhatsApp|LinkedInApp|Line\/|Snapchat|TikTok|Twitter|GSA\/|MicroMessenger|; wv\)/i);
  const inAppName = !inApp ? "" : /WhatsApp/i.test(inApp[0]) ? "WhatsApp" : /Instagram/i.test(inApp[0]) ? "Instagram" : /FBAN|FBAV/i.test(inApp[0]) ? "Facebook" : /GSA/i.test(inApp[0]) ? "the Google app" : /LinkedIn/i.test(inApp[0]) ? "LinkedIn" : "this app";
  const safariVersion = Number((ua.match(/Version\/(\d+)/) || [])[1] || 0);
  const ios26 = safariVersion >= 26;
  if (inApp && (ios || android)) return { platform: "in-app", ios26, ipad, inAppName, android };
  if (ios) {
    const otherBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
    return { platform: otherBrowser ? "ios-other" : "ios-safari", ios26, ipad, inAppName, android };
  }
  if (android) return { platform: "android", ios26, ipad, inAppName, android };
  return { platform: "desktop", ios26, ipad, inAppName, android };
}

const ShareGlyph = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12" /><path d="m8 7 4-4 4 4" /><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" /></svg>;
const DotsGlyph = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>;
const VDotsGlyph = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>;
const AddGlyph = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4" /><path d="M12 8v8M8 12h8" /></svg>;
const CheckGlyph = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
const CompassGlyph = () => <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></svg>;

type Step = { icon: ReactNode; text: ReactNode };

export function InstallAppPrompt({ open, onClose, installPrompt, onInstalled, appName = "F2B", iconSrc = "/f2b-app-icon-v5-192.png?v=20261022-3" }: {
  /** Opened by hand (profile menu / Install app button). When false the card decides for itself after sign-in. */
  open: boolean;
  onClose: () => void;
  installPrompt: InstallPromptEvent | null;
  onInstalled: () => void;
  appName?: string;
  iconSrc?: string;
}) {
  const [auto, setAuto] = useState(false);
  const [info, setInfo] = useState<ReturnType<typeof detect> | null>(null);
  const [copied, setCopied] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (isRunningAsApp()) { writeStore(INSTALLED_KEY, "1"); return; }
    const found = detect();
    setInfo(found);
    const onAppInstalled = () => { writeStore(INSTALLED_KEY, "1"); setAuto(false); onInstalled(); };
    window.addEventListener("appinstalled", onAppInstalled);
    // Only nudge automatically on phones/tablets, once, a moment after sign-in.
    const touch = found.platform !== "desktop";
    const snoozedUntil = Number(readStore(SNOOZE_KEY) || 0);
    let timer = 0;
    if (touch && !readStore(INSTALLED_KEY) && Date.now() > snoozedUntil) timer = window.setTimeout(() => setAuto(true), 2500);
    return () => { window.clearTimeout(timer); window.removeEventListener("appinstalled", onAppInstalled); };
  }, [onInstalled]);

  const visible = (open || auto) && Boolean(info) && !isRunningAsApp();

  const close = useCallback((snooze: boolean) => {
    if (snooze) writeStore(SNOOZE_KEY, String(Date.now() + SNOOZE_DAYS * 86400000));
    setLeaving(true);
    window.setTimeout(() => { setLeaving(false); setAuto(false); onClose(); }, 220);
  }, [onClose]);

  if (!visible || !info) return null;

  const pageUrl = typeof window !== "undefined" ? window.location.origin + "/" : "/";
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(pageUrl); } catch {
      const area = document.createElement("textarea"); area.value = pageUrl; document.body.appendChild(area); area.select();
      try { document.execCommand("copy"); } catch { /* nothing else to try */ }
      area.remove();
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 2200);
    try { navigator.vibrate?.(12); } catch { /* not supported */ }
  };
  const installNow = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") { writeStore(INSTALLED_KEY, "1"); onInstalled(); close(false); }
    } catch { /* prompt already used: the manual steps stay on screen */ }
  };
  const chromeIntent = (() => {
    try { const url = new URL(pageUrl); return `intent://${url.host}${url.pathname}#Intent;scheme=https;package=com.android.chrome;end`; } catch { return ""; }
  })();

  let title = `Add ${appName} to your home screen`;
  let lead = "Open it like an app in one tap, full screen, and stay signed in.";
  let steps: Step[] = [];
  let arrow: "" | "bottom-center" | "bottom-right" | "top-right" = "";
  let oneTap = false;

  if (info.platform === "in-app") {
    title = `Open in ${info.android ? "Chrome" : "Safari"} to add the app`;
    lead = `You opened this from ${info.inAppName}, which can’t add apps to your home screen.`;
    steps = info.android
      ? [{ icon: <VDotsGlyph />, text: <>Tap <b>Open in Chrome</b> below (or the <b>⋮</b> menu → <b>Open in Chrome</b>)</> }, { icon: <AddGlyph />, text: <>Then tap <b>Install app</b> when it asks</> }]
      : [{ icon: <CompassGlyph />, text: <>Tap <b>Copy link</b>, open <b>Safari</b> and paste it in</> }, { icon: <ShareGlyph />, text: <>Sign in, then tap <b>Share</b> → <b>Add to Home Screen</b></> }];
  } else if (info.platform === "ios-safari" || info.platform === "ios-other") {
    if (info.ipad) {
      steps = [{ icon: <ShareGlyph />, text: <>Tap <b>Share</b> at the top right</> }, { icon: <AddGlyph />, text: <>Tap <b>Add to Home Screen</b></> }, { icon: <CheckGlyph />, text: <>Tap <b>Add</b></> }];
      arrow = "top-right";
    } else if (info.ios26 && info.platform === "ios-safari") {
      steps = [{ icon: <DotsGlyph />, text: <>Tap <b>•••</b> at the bottom right</> }, { icon: <ShareGlyph />, text: <>Tap <b>Share</b></> }, { icon: <AddGlyph />, text: <>Scroll down, tap <b>Add to Home Screen</b></> }, { icon: <CheckGlyph />, text: <>Tap <b>Add</b></> }];
      arrow = "bottom-right";
    } else if (info.platform === "ios-other") {
      steps = [{ icon: <ShareGlyph />, text: <>Tap <b>Share</b> beside the address bar</> }, { icon: <AddGlyph />, text: <>Tap <b>Add to Home Screen</b></> }, { icon: <CheckGlyph />, text: <>Tap <b>Add</b></> }];
    } else {
      steps = [{ icon: <ShareGlyph />, text: <>Tap <b>Share</b> in the bar below</> }, { icon: <AddGlyph />, text: <>Scroll down, tap <b>Add to Home Screen</b></> }, { icon: <CheckGlyph />, text: <>Tap <b>Add</b></> }];
      arrow = "bottom-center";
    }
  } else if (info.platform === "android") {
    oneTap = Boolean(installPrompt);
    steps = oneTap ? [] : [{ icon: <VDotsGlyph />, text: <>Tap the <b>⋮</b> menu at the top right</> }, { icon: <AddGlyph />, text: <>Tap <b>Install app</b> or <b>Add to Home screen</b></> }];
  } else {
    title = `Get ${appName} on your phone`;
    lead = "Open this same link on your phone and sign in. We’ll show you how to add it in a couple of taps.";
    oneTap = Boolean(installPrompt);
    steps = [{ icon: <ShareGlyph />, text: <><b>iPhone:</b> Safari → Share → Add to Home Screen</> }, { icon: <VDotsGlyph />, text: <><b>Android:</b> Chrome → ⋮ → Install app</> }];
  }

  return <>
    <div className={`iap-backdrop${leaving ? " out" : ""}`} onMouseDown={(event) => { if (event.target === event.currentTarget) close(true); }} />
    <section className={`iap-card${leaving ? " out" : ""}${open ? " manual" : ""}`} role="dialog" aria-modal="true" aria-labelledby="iap-title">
      <button type="button" className="iap-x" onClick={() => close(true)} aria-label="Close">×</button>
      <div className="iap-head">
        <img className="iap-icon" src={iconSrc} alt="" width={52} height={52} />
        <div><h2 id="iap-title">{title}</h2><p>{lead}</p></div>
      </div>
      {steps.length > 0 && <ol className="iap-steps">{steps.map((step, index) => <li key={index} style={{ animationDelay: `${120 + index * 90}ms` }}><span className="iap-num">{index + 1}</span><span className="iap-glyph">{step.icon}</span><span className="iap-text">{step.text}</span></li>)}</ol>}
      <div className="iap-actions">
        {oneTap && <button type="button" className="iap-primary" onClick={() => void installNow()}><AddGlyph />Install app</button>}
        {info.platform === "in-app" && info.android && chromeIntent && <a className="iap-primary" href={chromeIntent}>Open in Chrome</a>}
        {info.platform === "in-app" && <button type="button" className={info.android ? "iap-secondary" : "iap-primary"} onClick={() => void copyLink()}>{copied ? "Link copied ✓" : "Copy link"}</button>}
        <button type="button" className="iap-later" onClick={() => close(true)}>{open ? "Close" : "Maybe later"}</button>
      </div>
    </section>
    {arrow && !leaving && <div className={`iap-arrow ${arrow}`} aria-hidden="true"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v15" /><path d="m6 13 6 6 6-6" /></svg></div>}
  </>;
}
