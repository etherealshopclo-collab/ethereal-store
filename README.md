# ethereal-store

ETHEREAL — Dark gothic anime streetwear storefront and separate owner admin panel built for Cloudflare Pages, Cloudflare Workers, D1, and R2.

## Architecture
- `apps/storefront` — Customer-facing storefront (Cloudflare Pages)
- `apps/admin` — Separate owner-only admin panel (Cloudflare Pages)
- `apps/api` — Cloudflare Workers API, D1 migrations, R2 media/backup handlers, and daily 30-day retention Cron engine
- `packages/shared` — Shared TypeScript contracts, PKR integer `paisa` formatting, `Asia/Karachi` date utilities, and centralized CMS/theme defaults

## Local Development
```bash
npm install
npm run dev
```
- Storefront: `http://localhost:3000/`
- Admin Panel: `http://localhost:3000/admin`
- Worker API Health: `http://localhost:3000/api/health`

See `docs/SETUP_AND_DEPLOYMENT.md` for Cloudflare D1, R2, Pages, and secret configuration.
