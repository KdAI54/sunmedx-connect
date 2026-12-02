# SunMedX Connect

Unified multi-channel messaging gateway (WhatsApp, SMS, Email) and tenant administration console built for **Firebase**, **GitHub Actions**, and a **single Cloudflare Worker + Static Assets** deployment.

## Architecture

- **Dashboard & Admin Console**: React + TypeScript + Tailwind CSS SPA (`src/`) backed by Firebase Authentication (Google Sign-In) and Cloud Firestore (`tenants`, `templates`, `connect_logs`, `users`, `admins`).
- **Gateway API (Local / Container Runtime)**: Express server (`server.ts`) serving the SPA and `/api/*` endpoints on port `3000`.
- **Gateway API & SPA (Cloudflare Edge Deployment)**: Single Cloudflare Worker (`worker.js`) configured in `wrangler.toml` with `[assets]` (`directory = "./dist"`, `run_worker_first = ["/api/*"]`, `not_found_handling = "single-page-application"`) so `npx wrangler deploy` deploys both the UI and `/api/*` routes together.
- **CI/CD**: `.github/workflows/deploy.yml` builds `dist/` and runs `wrangler deploy` on push to `main`.

## Infrastructure Setup

### 1. Cloudflare Worker Secrets & KV Bindings
In **Cloudflare Dashboard → Workers & Pages → sunmedx-connect → Settings → Variables and Secrets**, add encrypted secrets:
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_WHATSAPP_NUMBER` (e.g. `whatsapp:+14155238886`)
- `TWILIO_SMS_NUMBER` (e.g. `+1xxxxxxxxxx`)
- `BREVO_API_KEY`
- `BREVO_SENDER_EMAIL` (your verified Brevo sender email address, e.g. `noreply@yourdomain.com`)
- `BREVO_SENDER_NAME` (optional display name, defaults to `SunMedX Connect`)
- `FIREBASE_WEB_API_KEY` (optional override; defaults to `firebase-applet-config.json`)
- `MASTER_ADMIN_KEY`

Optionally create two KV namespaces (`TENANTS` and `RATE_LIMITS`) and either bind them in Cloudflare Dashboard or uncomment their IDs in `wrangler.toml`.

### 2. Cloudflare Workers Git Build Settings
- **Build command**: `bun run build` (or `npm run build`)
- **Deploy command**: `npx wrangler deploy`

### 3. GitHub Actions Secrets
- `CF_API_TOKEN`
- `CF_ACCOUNT_ID`
