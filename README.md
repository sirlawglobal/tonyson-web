# Tonyson web (store and admin)

Two Next.js apps (App Router, TypeScript, Tailwind) in one repository, as npm workspaces:

- `store/`: the customer storefront (port 3000). Browse, cart, checkout and pay (Paystack), orders, addresses, points and referrals, notifications.
- `admin/`: the staff dashboard (port 3001). Orders, products, inventory, customers, payments and refunds, delivery and riders, promotions, rewards, campaigns, notifications, analytics, staff and permissions, audit log, settings.

Both talk to the Tonyson API over HTTP using the shared types from the private package `@sirlawglobal/contracts`. There is no mock data left in either app (CI fails if a mock import comes back).
See [../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).

## Run it

```bash
export NODE_AUTH_TOKEN=...   # GitHub token with read:packages (the contracts package is private)
npm ci
npm run dev:store            # http://localhost:3000
npm run dev:admin            # http://localhost:3001
npm run typecheck
npm run build                # production build of both
```

Each app reads one setting, `NEXT_PUBLIC_API_URL` (the API's address, no trailing slash; `.env.development` points at `http://localhost:4000`). The API must list the apps' origins in its `CORS_ORIGINS`.

## Layout

```
store/src/app/        pages (App Router)
store/src/lib/api/    every call to the API, one small function each (auth, account, ...)
admin/src/app/(dashboard)/   one folder per section
admin/src/lib/api/    the same idea for staff
e2e/                  browser tests in real Chrome against the real API (not part of the workspaces)
```

Sign-in keeps the short-lived access token in memory and the refresh token in an httpOnly cookie. The admin hides what a role cannot use, but the API enforces every permission itself.

## Deploying

Two Vercel projects (one per app), each with `NEXT_PUBLIC_API_URL` and `NODE_AUTH_TOKEN`. Keep the admin behind Vercel Authentication until you trust staff sign-in. Details, cookies and custom domains: [../docs/DEPLOYMENT.md](../docs/DEPLOYMENT.md) sections 3 and 4.
