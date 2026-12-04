# peloni.us — AI callback hardening (no SMS)

The live site is the Cloudflare Pages project behind **peloni.us** (worker `throbbing-unit-68b9`).
Its source is not in this repository; `callback.mjs` here was reconstructed from the deployed
bundle's source map and hardened.

## Deploy (Fedor)
1. In the peloni.us site project, **replace only `callback.mjs`** with `site-worker/callback.mjs`.
   Do not replace `highlevel.mjs` there (the site's copy also contains `saveInquiry`).
2. Redeploy the Pages project. No new secrets or bindings are needed (same `CALLBACK_GATE`
   Durable Object, `AI_CALLBACK_ENABLED`, `HIGHLEVEL_*`).
3. Check: `GET https://peloni.us/api/ai-callback` → `{"enabled":true,...}`.

## What changed
| Rule | Before | Now |
|---|---|---|
| Same phone | once per day | once per **30 days** |
| Same IP | 3 per day | **1** per day |
| Same network (/24, /48) | — | **3** per day |
| All calls | 20 per day | **10** per day |
| Toll-free / premium numbers (800, 833, 844, 855, 866, 877, 888, 900, 976) | allowed | refused |
| Cross-site request (`Sec-Fetch-Site`) / no User-Agent | allowed | refused |

Unchanged: consent checkbox, honeypot, same-origin JSON, weekday 12–17 New York hours,
US numbers only, fictional 555-01xx and own lines refused, HighLevel DND respected.

Not covered (owner decision: no SMS): proof that the requester owns the number.

Tests: `node --test site-worker/tests/*.test.mjs`
