# Proposal SEO & AEO focus + keyword strategy slide (live hotfix module)

Deployed as `f2b-seoplan.js`, the Worker's main module, wrapping `f2b-findings.js` (the previous main).

- **Brief → "SEO & AEO focus"** (shown when SEO or GEO & AEO is picked): services to focus on, areas,
  extra keywords/questions, and limits (keywords, SEO blogs/month, GEO blogs/month).
  Recommended limits: SEO only 10 keywords + 2 SEO blogs/month; GEO only 8 keywords + 4 GEO blogs/month;
  SEO + GEO 15 keywords + 2 SEO + 4 GEO blogs/month. Blank = recommended.
- **"Keyword strategy" slide** after the core SEO / GEO slides (studio preview, share link, full screen, PDF):
  each keyword → the page/blog we'll create → type (Service page, Area page, SEO blog, GEO blog) → month.
  Editable on the slide; "Rebuild from the brief" resets it. Changing the brief rebuilds it.
- Saved per proposal in D1 table `f2b_proposal_seo` (created on first use) via `/api/f2b-seo`, which uses the
  same access check as `/api/proposals?id=`.

Build: `node build.mjs` (esbuild) → `dist/f2b-seoplan.js`. Roll back: set main module back to `f2b-findings.js`.
