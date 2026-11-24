"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { EmojiIcons } from "./emoji-icons";
import { LiquidGlass } from "./liquid-glass";
import { AiFieldAssist } from "./ai-field-assist";
import { AppDialogHost } from "./app-dialog";
import { StaleDeployGuard } from "./stale-deploy-guard";
import { TapProbe } from "./tap-probe";
import { PhoneViewportFix } from "./phone-viewport-fix";

const AgencyApp = dynamic(() => import("./agency-app").then((module) => module.AgencyApp), {
  ssr: false,
  loading: () => <OpeningWorkspace />,
});

// If the app files don't arrive (e.g. the page opened mid-deploy and the old files are gone, or the request stalled),
// never leave "Opening your workspace…" on screen: reload once by itself, then offer a Reload button.
function OpeningWorkspace() {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      let tries = 0;
      try { const raw = JSON.parse(window.sessionStorage.getItem("f2b-open-retry") || "{}"); tries = Date.now() - Number(raw.at || 0) < 120_000 ? Number(raw.n || 0) : 0; } catch { /* storage unavailable */ }
      if (tries < 2) {
        try { window.sessionStorage.setItem("f2b-open-retry", JSON.stringify({ n: tries + 1, at: Date.now() })); } catch { /* storage unavailable */ }
        window.location.reload();
      } else setStuck(true);
    }, 12_000);
    return () => window.clearTimeout(timer);
  }, []);
  return <main className="app-loading-screen" role="status" aria-live="polite">{stuck ? <span>Still opening… <button type="button" onClick={() => { try { window.sessionStorage.removeItem("f2b-open-retry"); } catch { /* ignore */ } window.location.reload(); }}>Reload</button></span> : "Opening your workspace…"}</main>;
}

export function AgencyAppShell() {
  return <><AgencyApp /><EmojiIcons /><LiquidGlass /><AiFieldAssist /><AppDialogHost /><StaleDeployGuard /><TapProbe /><PhoneViewportFix /></>;
}
