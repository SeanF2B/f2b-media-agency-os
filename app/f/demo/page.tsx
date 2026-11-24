import type { Metadata } from "next";
import { AgencyAppShell } from "../../../components/agency-app-shell";
import { DEMO_SHIM_JS } from "@/lib/demo/demo-shim";

// Proposal demo: our real app in Sample mode, branded for a prospect (shown inside proposal slides).
// Static page; the shim below answers every API call with demo data, so nothing real is ever loaded.
export const dynamic = "force-static";
export const metadata: Metadata = { title: "Demo", robots: { index: false, follow: false } };

export default function DemoPage() {
  return <><script dangerouslySetInnerHTML={{ __html: DEMO_SHIM_JS }} /><AgencyAppShell /></>;
}
