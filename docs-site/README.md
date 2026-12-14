# SteadyRenew Docs Site

This directory is the canonical Mintlify documentation site for SteadyRenew, published at `https://steadyrenew.com/docs`.

## Structure

```text
docs-site/
  docs.json          # Mintlify configuration and bilingual navigation
  api/openapi.yaml   # OpenAPI 3.1 spec (drives API Reference + /agent/openapi.yaml)
  api/ai-tools.json  # Canonical 11-tool schema (drives MCP + /agent/ai-tools.json)
  en/                # English documentation
  zh-CN/             # Simplified Chinese documentation
```

English and Simplified Chinese pages are maintained side by side. When product behavior, API/MCP behavior, configuration, deployment, Supabase, notification, or payment flows change, update both language folders. If API paths, request/response schemas, rate limits, or tool semantics change, update `api/openapi.yaml` and `api/ai-tools.json` in the same pass.

## Local preview

```bash
npm i -g mint
cd docs-site
mint dev
```

Open `http://localhost:3000`.

## Validate

```bash
cd docs-site
mint broken-links
mint validate
```

## Production subpath & Edge proxy

The public documentation URL is `https://steadyrenew.com/docs`. In Mintlify Domain setup, keep `steadyrenew.com/docs` as the custom domain and base path while keeping root DNS pointed at Netlify (adding only Mintlify's TXT verification records).

`netlify/edge-functions/docs-proxy.ts` forwards `/docs`, `/docs/*`, and `/.well-known/vercel/*` to `https://subscriptionmanager.mintlify.site` (overrideable via `MINTLIFY_UPSTREAM_ORIGIN`) ahead of the SPA fallback:

- Rewrites legacy `docs.sub.jerrylu.xyz` and `sub.jerrylu.xyz/docs` requests with `301` redirects to `https://steadyrenew.com/docs`.
- Caches hashed Mintlify bundles (`/docs/_next/static/*`) with `public, max-age=31536000, immutable` and static docs media (`/docs/images/*`, `/docs/logo/*`, `/docs/favicon.*`) with `stale-while-revalidate`, while keeping HTML pages and dynamic routes `no-store`.
- Strips app cookies and `Authorization` headers before forwarding upstream.

After deploying, verify both language tabs, CSS/JS asset caching, search, `/docs/llms.txt`, and a missing-page `404`.

## Refresh product media

The root READMEs and both language guides share `images/product/` and `images/guides/`. Capture the app locally with the same synthetic records, fixed clock and sample exchange rates as the landing page. English uses USD and Simplified Chinese uses CNY for the spending summary; upcoming charges stay in the billing currencies.

From the repository root, with Node, the app dependencies and FFmpeg installed:

```bash
npx playwright install chromium
npm run dev -- --host 127.0.0.1
# In a second terminal, use the port Vite printed:
CAPTURE_ORIGIN=http://127.0.0.1:5173 node scripts/capture-docs.mjs
node scripts/capture-docs-settings.mjs
```

- The first script captures the desktop dashboard, the expanded 30-day charge list, the cancellation check, the billing form, mobile dark mode and the dashboard tour in both languages. The mobile images use a 390 × 844 CSS viewport. It accepts loopback origins only.
- The settings script renders real components with a synthetic account and a placeholder Bark URL. It runs offline and does not test delivery or OAuth. The iOS Service screenshot is a separate illustration; replace it only with a redacted device capture.
- Check each dashboard, both videos and the first and last frames before publishing. Do not reuse the retired AI/manual demo clips or legacy device photo as current screenshots.
- For changes to the print layout, run `npx tsx --tsconfig tsconfig.app.json scripts/render-pdf-previews.ts` with Poppler installed. Inspect all pages of `/tmp/pdf-report-previews/{snapshot,annual}.pdf`. Both PNGs show a first page at the same A4 aspect ratio.
