# Local search launch and growth

## December 2, 2026 release

Target: families seeking youth track and field in Greater Pittsburgh; ages 7–18.
Primary practice area: RMU facilities on Neville Island, with locations confirmed per session. Do not advertise West Allegheny as a guaranteed venue or imply RMU endorsement.

Production originally returned `Disallow: /` and `noindex, nofollow, nocache`. Production indexing was enabled on December 2. Keep `DEPLOYMENT_ENVIRONMENT=production`, `PUBLIC_INDEXING_ENABLED=true`, and `SITE_URL=https://www.el1tespr1ntathlet1cs.org`. The production workflow now defaults indexing on; launch acknowledgements still apply. Demo and the private Azure origin remain noindex. Disabling indexing must be an intentional rollback, not a routine deploy default.

The public site includes local titles, practice context, and SportsOrganization JSON-LD. The Google verification tag belongs to the club Gmail account, not a personal account. Retain it after verification.

## Today: acceptance

- Public homepage, Programs, Registration, and Contact return 200 without noindex headers or metadata.
- robots.txt allows public crawling and advertises a nonempty canonical sitemap.
- Demo, private origin, admin, API, checkout, and order tracking remain excluded.
- Page canonicals resolve to their own public URLs; apex redirects preserve path and query.
- Club account Search Console property is verified, sitemap submitted, and homepage/Programs indexing requested. Record the actual Google response; a submission is not proof of indexing or ranking.

## Week 1 — club administrator

Check for an existing Business Profile before creating one. Confirm eligibility and actual venue authority; coaching affiliation or recurring use of a shared track alone does not establish an eligible permanent business location. Do not invent an address or use a service-area listing to work around eligibility.

Align name, website, public contact information, and Greater Pittsburgh description across existing Facebook, Instagram, athletics-association, and event profiles. Review the actual accounts before editing URLs. Do not create duplicate listings.

## Weeks 1–2 — club partnerships lead

Identify relevant community sports directories and established partner organizations. Request a useful club listing linking to the canonical website. Club staff sends outreach; no automated bulk messages.

Suggested request: “Could you include El1te Spr1nt Athlet1cs in your youth sports resources? We offer track and field training and competition for ages 7–18 across Greater Pittsburgh, primarily practicing on Neville Island. Families can find current details at https://www.el1tespr1ntathlet1cs.org/programs.”

## Weeks 2–4 — coaches and site maintainer

Confirm and publish answers about prior experience, season dates, costs, coaching, equipment, and practice locations. Use existing Programs and FAQs pages; avoid duplicated pages for nearby towns.

If an eligible Google listing is available, invite all participating families to leave honest reviews without incentives or positive-review screening. Suggested request: “If your family has participated in El1te Spr1nt Athlet1cs, you’re welcome to share an honest review of your experience: [verified review link]. Thank you for helping other families learn about the club.”

## Days 30, 60, 90 — site maintainer and club administrator

Review Search Console indexed pages, impressions, clicks, and query/page performance for Pittsburgh youth track terms. Separate branded searches from discovery searches. Compare equal date windows and note seasonality. Review registration inquiries and existing registration analytics alongside traffic without adding athlete information to analytics.

Investigate excluded pages and improve pages already receiving relevant impressions. Record review date, observations, changes, and next action. Search ranking varies by searcher location; one “near me” search is not a complete performance measure.

No paid advertising, new tracking tools, or scheduled automations are part of this release.
