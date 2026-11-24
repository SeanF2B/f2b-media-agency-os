import { Fragment, type ReactNode } from "react";

// Turns web addresses and email addresses in plain message text into clickable links (24 Nov).
// Used for chat bubbles, plain-text emails, approval previews and the AI assistant's replies.
const TOKEN = /(https?:\/\/[^\s<]+|www\.[^\s<]+\.[^\s<]+|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gi;

export function Linkify({ text, className = "chat-link" }: { text: string | null | undefined; className?: string }): ReactNode {
  const value = String(text || "");
  if (!value) return null;
  const out: ReactNode[] = [];
  let last = 0, i = 0;
  for (const m of value.matchAll(TOKEN)) {
    const at = m.index ?? 0; let raw = m[0];
    // Leave trailing punctuation outside the link ("…here: https://x.ie/book." → link stops before the full stop).
    const trail = (raw.match(/[.,;:!?)\]'"]+$/) || [""])[0]; if (trail) raw = raw.slice(0, -trail.length);
    if (at > last) out.push(value.slice(last, at));
    const email = !/^(https?:\/\/|www\.)/i.test(raw) && raw.includes("@");
    const href = email ? `mailto:${raw}` : /^www\./i.test(raw) ? `https://${raw}` : raw;
    out.push(<a key={i++} className={className} href={href} target={email ? undefined : "_blank"} rel={email ? undefined : "noopener noreferrer"} onClick={(e) => e.stopPropagation()}>{raw}</a>);
    if (trail) out.push(trail);
    last = at + m[0].length;
  }
  if (last < value.length) out.push(value.slice(last));
  return <Fragment>{out}</Fragment>;
}
