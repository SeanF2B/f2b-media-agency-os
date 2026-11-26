"use client";
import { useEffect, useState } from "react";

// Dashboard → Google Business Profile: Google posts from the social calendar, with a preview of how each
// looks (image, text, date, status). Live posts read from Google need the Business Profile connection.
type Post = { id: string; postAt: string; platforms: string[]; caption: string; images: string[]; status: string; source?: "google" | "os"; url?: string };

// Sample posts follow the client's trade (never roofing posts for a tattoo studio).
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();
const SAMPLES: Array<[RegExp, string[]]> = [
  [/tattoo|ink|poppy/i, ["Fine-line florals are booked out this month. A few walk-in slots open on Saturday, so message us to grab one.", "Healed shot of last week’s blackwork sleeve. Aftercare matters: keep it clean, moisturised and out of the sun.", "Gift vouchers are back for Christmas, in any amount, and valid for 12 months."]],
  [/makeup|mua|beauty|lea/i, ["Bridal trials for 2027 are open. Book early for the summer weekends, as they go fast.", "A soft glam look for a winter wedding guest: dewy skin, warm brown eyes and a berry lip.", "Debs season tip: book your trial a month ahead so we can test lashes and shades."]],
  [/interior|island|design|project|renovat/i, ["Before and after: a dated Castleknock kitchen turned into a bright open-plan space.", "Planning an extension in 2027? Get in touch now and we’ll walk you through design, planning and budget.", "Small hallway, big impact: panelling, warm lighting and a runner rug."]],
  [/plumb|heat|boiler/i, ["Boiler service season: book before the cold snap and avoid the queue.", "New bathroom finished in Lucan this week, with walk-in shower, heated rail and a floating vanity.", "Tip: bleed your radiators if the top stays cold. It takes 5 minutes."]],
  [/clean|wash/i, ["Driveway and patio cleaning slots open next week. See the before and after on our page.", "Gutters full of leaves? We clear and flush them, with photo proof.", "Soft-wash render cleaning removes green algae without damaging the wall."]],
  [/handy|aldo/i, ["Flat-pack, shelves, small repairs: one visit sorts the whole list.", "Attic conversion finished in Douglas this week, with storage, flooring and a Velux.", "Winter jobs: draught-proofing doors and windows to cut heating bills."]],
  [/roof|gutter|slate/i, ["Storm season is here. Book a free roof check this week and we’ll spot loose slates and blocked gutters before the next downpour.", "Before and after: a full re-roof in Salthill finished in four days, with a 10-year guarantee.", "Tip: clear your gutters twice a year, in late autumn and spring."]],
];
function samplePosts(name: string): Post[] {
  const texts = (SAMPLES.find(([re]) => re.test(name))?.[1]) || ["We’re taking bookings for the new year. Get in touch for a free quote.", "Thanks to everyone who left us a review this month!", "Behind the scenes: a recent job we’re proud of."];
  return texts.map((caption, i) => ({ id: `s${i}`, postAt: day(i === 0 ? 2 : -3 - i * 7), platforms: ["google"], caption, images: [], status: i === 0 ? "scheduled" : "posted", source: i === 1 ? "google" : "os" }));
}

export function GbpPosts({ clientId, businessName = "", logo = "", onOpenCalendar, sample = false }: { clientId: string; businessName?: string; logo?: string; onOpenCalendar?: () => void; sample?: boolean }) {
  const [posts, setPosts] = useState<Post[] | null>(sample ? samplePosts(businessName) : null);
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    if (sample) { setPosts(samplePosts(businessName)); setConnected(true); return; }
    let live = true;
    const q = new URLSearchParams({ clientId, from: new Date(Date.now() - 90 * 86_400_000).toISOString(), to: new Date(Date.now() + 45 * 86_400_000).toISOString() });
    // Calendar posts for Google + the live posts on the Business Profile itself (when Google Business is connected).
    Promise.all([
      fetch(`/api/social-posts?${q}`, { cache: "no-store" }).then((r) => r.ok ? r.json() : { posts: [] }).catch(() => ({ posts: [] })),
      fetch(`/api/gbp?view=posts&clientId=${encodeURIComponent(clientId)}`, { cache: "no-store" }).then((r) => r.ok ? r.json() : { posts: [] }).catch(() => ({ posts: [] })),
    ]).then(([cal, gbp]: [{ posts?: Post[] }, { connected?: boolean; posts?: Array<{ id: string; summary: string; image: string; at: string; url?: string; state?: string }> }]) => {
      if (!live) return;
      setConnected(gbp.connected !== false);
      const planned = (cal.posts || []).filter((p) => p.platforms.includes("google"));
      const onGoogle: Post[] = (gbp.posts || []).map((g) => ({ id: g.id, postAt: g.at, platforms: ["google"], caption: g.summary, images: g.image ? [g.image] : [], status: g.state === "LIVE" || !g.state ? "posted" : g.state.toLowerCase(), source: "google", url: g.url }));
      const fromOs = (p: Post): Post => ({ ...p, source: "os" });
      // Posts the OS published also exist on Google: keep the Google copy (it has the live link), tagged by where it was made.
      const osText = new Set(planned.map((p) => p.caption.slice(0, 60)));
      const seen = new Set(onGoogle.map((p) => p.caption.slice(0, 60)));
      setPosts([...onGoogle.map((p) => osText.has(p.caption.slice(0, 60)) ? { ...p, source: "os" as const } : p), ...planned.filter((p) => !seen.has(p.caption.slice(0, 60))).map(fromOs)].sort((a, b) => b.postAt.localeCompare(a.postAt)).slice(0, 10));
    }).catch(() => { if (live) setPosts([]); });
    return () => { live = false; };
  }, [clientId, sample, businessName]);
  if (!posts) return null;
  const when = (s: string) => new Date(s).toLocaleDateString("en-IE", { day: "numeric", month: "short" });
  return <div className="gbpp">
    <style>{CSS}</style>
    <div className="gbpp-head"><b>Google posts</b><small>{posts.length ? "Newest first · from Google and the Content calendar" : ""}</small>{!connected && <a className="dh-golink" href="/api/gbp/connect">Connect Google Business →</a>}{onOpenCalendar && <button type="button" className="dh-golink" onClick={onOpenCalendar}>{posts.length ? "Open Content calendar →" : "Plan a Google post →"}</button>}</div>
    {!posts.length ? <p className="dh-muted">No Google posts yet. Plan one in the Content calendar and it will show here with a preview. {connected ? "" : "Posts made directly on Google show here once Google Business is connected."}</p> : <div className="gbpp-row">
      {posts.map((p) => { const upcoming = Date.parse(p.postAt) > Date.now(); return <article key={p.id} className="gbpp-card">
        <div className="gbpp-top">{logo ? <img className="gbpp-avatar gbpp-logo" src={logo} alt="" /> : <span className="gbpp-avatar">{(businessName || "B").slice(0, 1)}</span>}<span><b>{businessName || "Your business"}</b><small>{when(p.postAt)}</small></span><em className={`gbpp-status ${upcoming ? "next" : /publish|posted|live|done/i.test(p.status) ? "live" : ""}`}>{upcoming ? "Scheduled" : /publish|posted|live|done/i.test(p.status) ? "Posted" : p.status || "Draft"}</em></div>
        {p.images[0] ? <img className="gbpp-photo" src={p.images[0]} alt="" loading="lazy" /> : null}
        <p className="gbpp-text">{p.caption || "No text yet"}</p>
        <div className="gbpp-foot">{p.url ? <a className="gbpp-cta" href={p.url} target="_blank" rel="noopener noreferrer">View on Google</a> : <span className="gbpp-cta">Learn more</span>}<em className="gbpp-src">{p.source === "google" ? "Made on Google" : "Made in OS"}</em></div>
      </article>; })}
    </div>}
  </div>;
}

const CSS = `
.gbpp{margin-top:12px;display:flex;flex-direction:column;gap:8px}
.gbpp-head{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}.gbpp-head b{font-size:14px}.gbpp-head small{font-size:12px;opacity:.6}.gbpp-head .dh-golink{margin-left:auto}
.gbpp{contain:inline-size;width:100%;min-width:0;max-width:100%}
.gbpp-row{max-width:100%;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(220px,250px);align-items:start;gap:10px;overflow-x:auto;padding-bottom:6px;scroll-snap-type:x mandatory}
.gbpp-card{scroll-snap-align:start;border:1px solid rgba(127,127,127,.18);border-radius:14px;background:var(--f2b-white,#fff);overflow:hidden;display:flex;flex-direction:column}
body.f2b-dark .gbpp-card,.dark-mode .gbpp-card{background:rgba(255,255,255,.04)}
.gbpp-top{display:flex;align-items:center;gap:8px;padding:10px 12px}
.gbpp-card .gbpp-avatar{width:30px;height:30px;min-width:30px;max-width:30px;aspect-ratio:1;padding:2px;border-radius:999px;display:grid;place-items:center;background:#1a73e8;color:#fff;font-weight:800;font-size:13px;flex:none}
.gbpp-top{min-width:0}.gbpp-top span{flex:1;display:flex;flex-direction:column;min-width:0}.gbpp-top b{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.gbpp-top small{font-size:11.5px;opacity:.6}
.gbpp-status{margin-left:auto;font-style:normal;font-size:10.5px;font-weight:800;padding:2px 7px;border-radius:999px;background:#f1f5f9;color:#475569;white-space:nowrap}
.gbpp-status.live{background:#dcfce7;color:#166534}.gbpp-status.next{background:#e0f2fe;color:#075985}
.gbpp-card .gbpp-photo{width:100%;aspect-ratio:4/3;object-fit:cover;display:block}
.gbpp-card .gbpp-text{margin:0;padding:10px 12px 4px;font-size:13px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:4;line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;max-height:calc(1.45em * 4 + 14px)}
.gbpp-foot{display:flex;align-items:center;gap:8px;margin:auto 12px 12px;padding-top:4px}.gbpp-cta{font-size:13px;font-weight:700;color:#1a73e8;text-decoration:none}
.gbpp-src{margin-left:auto;font-style:normal;font-size:10.5px;font-weight:700;opacity:.6;white-space:nowrap}
.gbpp-logo{object-fit:contain;background:#fff;border:1px solid rgba(127,127,127,.18)}
`;
