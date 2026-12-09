# jazzbandofest.com: one-page event microsite

A static, single-file event page (`index.html`), with no build step and no external requests.
Everything not yet confirmed is marked `TBA` (class `tba`).

## Deploy to Cloudflare Pages

**Dashboard (Git):** Workers & Pages → Create → Pages → Connect to Git → pick `teddyhtsai/mylink`.
Framework preset: *None*. Build command: *(empty)*. Build output directory: `jazzbandofest`.

**CLI:**

```bash
npx wrangler pages deploy jazzbandofest --project-name jazzbandofest
```

Then add the custom domain under the Pages project → Custom domains → `jazzbandofest.com`
(and `www.jazzbandofest.com`). If the domain's DNS is on Cloudflare, records are created for you.
If it is registered elsewhere (e.g. Hostinger), either move its nameservers to Cloudflare or add a
CNAME to `jazzbandofest.pages.dev` at the registrar.

## Before launch

- Fill in dates, venue, lineup, schedule, ticket prices and FAQ answers.
- Wire the sign-up form to a mailing list (or a Cloudflare Pages Function).
- Replace the map placeholder with an embed.
- Add an `og:image` (1200×630) for link previews.
