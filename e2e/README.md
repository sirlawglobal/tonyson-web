# Browser tests (real Chrome, real API)

Drives the actual store and admin UIs against a running API: register, verify, session restore on reload, silent token
refresh after a 401, sign out, forgot/reset password, session revocation, admin sign-in, route protection, staff invites,
permissions, last-Super-Admin rule, deactivation, audit-log filters. 23 checks.

Not part of the web workspaces and not run in CI (it needs the whole stack). It uses your installed Chrome or Edge, so there is no browser download.

```bash
# 1. stack (from the repo root)
cd api && npm run infra:up && npm run build
export MONGODB_URI='mongodb://localhost:27017/tonyson_e2e?replicaSet=rs0&directConnection=true' \
       JWT_ACCESS_SECRET='e2e-jwt-secret-0123456789-abcdefghijklmnopqr' TOKEN_HMAC_SECRET='e2e-hmac-secret-9876543210-rqponmlkjihgfedcba' NODE_ENV=development
SEED_ADMIN_EMAIL=admin-e2e@example.com SEED_ADMIN_PASSWORD='E2e-admin-password-1' npm run seed:super-admin
node dist/main.js > /tmp/api.log 2>&1 &          # NODE_ENV=development logs the emails the tests read
cd ../web && npm run dev:store &  npm run dev:admin &

# 2. run
cd e2e && npm install
API_LOG=/tmp/api.log SEED_ADMIN_EMAIL=admin-e2e@example.com SEED_ADMIN_PASSWORD='E2e-admin-password-1' npm test
```

Optional: `SHOTS=./shots` saves screenshots (and a screenshot of every failure), `CHROME_PATH`, `STORE_URL`, `ADMIN_URL`, `API_URL`.
The first run is slow because the Next dev servers compile each route on first request; the test warms them up first.

## Delivery, rewards and campaigns (`npm run test:delivery`)

`delivery-rewards.mjs` drives the Phase 10 screens in the same way (13 checks): adding and editing riders, the rule that an order cannot go out
without a rider, assigning one, a friend registering from a referral link, points and the referral reward appearing on the store pages after
delivery, an admin points adjustment, the rewards rules (including a stale save being refused), a refund taking points back, and campaigns.
It needs the same stack as the other tests. Points are credited by the background processing, so run the API with its dispatcher on (the default).

Two things to know before running any of these against a stack you start by hand:
- **Email:** the API loads `api/.env`, which may select the real Brevo provider. Export `EMAIL_PROVIDER=console` so test sign-ups do not try to send real email.
- **Rate limit:** `/auth/register` allows 5 per hour per IP (counted in the API's memory), and each of these tests registers a few accounts. Restart the API between runs if you hit a 429.

## Notifications, dashboard and analytics (`npm run test:notifications`)

`notifications-analytics.mjs` (8 checks): an order that moves along tells the customer in the notification centre, marking read sticks after a reload, preferences are saved on the server (and push and SMS say they do nothing), an admin broadcast reaches real customers (SMS and push are not offered, the audience count is real), a scheduled message waits, and the dashboard and analytics show the real figures. Run the API with `EMAIL_PROVIDER=console`.

## Reviews (`reviews.mjs`)

`npm run test:reviews` with the same environment as the delivery test (API, store, admin, a seeded catalogue and Super Admin). It delivers orders through the API, then checks in Chrome that: a signed-out visitor and a customer who has not received the product cannot review; a delivered order links to the review form; a rating is required; a posted review shows at once with a masked author; editing works; staff can find, hide, show and delete it; the product rating follows each change; and the audit log records the moderation. 11 checks.

## Profit and margin (`profit.mjs`)

`npm run test:profit` needs the API, the admin app, a seeded catalogue and Super Admin, and a database with no other paid orders (it checks exact figures). It places a paid order through the API (a 40% product, a product sold below cost, a product with no cost), then checks in Chrome that Analytics shows profit, margin and the coverage note, calls out the below-cost product, that the Products list has a Margin column, and that the product form shows profit per unit as you type and warns below cost. 7 checks.
