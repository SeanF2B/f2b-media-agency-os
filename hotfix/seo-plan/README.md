# Proposal keyword strategy (live hotfix module)

Deployed as `f2b-seoplan.js`, the Worker's main module, wrapping `f2b-findings.js` (the previous main).

- Adds a **Keyword strategy** slide after the core SEO / GEO service slides in every proposal
  (Proposal Studio live preview, share link, full screen and PDF).
- **Limits** (editable per proposal on the slide): SEO only → 10 keywords + 2 SEO blogs/month;
  GEO only → 8 keywords + 4 GEO blogs/month; SEO + GEO → 15 keywords + 2 SEO + 4 GEO blogs/month.
- Each keyword row: keyword · page/post title · type (Service page, Area page, SEO blog, GEO blog) · month.
  Suggested from the brief's services and areas until edited; "Rebuild" regenerates from the limits.
- Saved on the SEO slide (or GEO when there's no SEO) as the text field `seoPlan` — see `plan.ts`.

Build: `node build.mjs` (esbuild) → `dist/f2b-seoplan.js`.
