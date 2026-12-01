# SunMedX Connect

Unified multi-channel messaging gateway (WhatsApp, SMS, Email) and tenant administration console built for **Firebase**, **GitHub Actions**, and **Cloudflare Pages + Pages Functions**.

## Architecture

- **Dashboard & Admin Console**: React + TypeScript + Tailwind CSS SPA (`src/`) backed by Firebase Authentication (Google Sign-In) and Cloud Firestore (`tenants`, `templates`, `connect_logs`, `users`, `admins`).
- **Gateway API (Local / Container Runtime)**: Express server (`server.ts`) serving the SPA and `/api/*` endpoints on port `3000`.
- **Gateway API (Edge Deployment)**: Single Cloudflare Pages Function (`functions/api/[[path]].js`) deployed alongside the built `dist/` bundle via `wrangler.toml` and `_routes.json`.
- **CI/CD**: `.github/workflows/deploy.yml` builds `dist/` and deploys Pages + Functions on push to `main`.

## Infrastructure Setup

### 1. Cloudflare KV & Pages Secrets
Create two KV namespaces in Cloudflare (`TENANTS` and `RATE_LIMITS`) and paste their IDs into `wrangler.toml`.

Add encrypted secrets in **Cloudflare Pages → Settings → Environment Variables**:
- `TWILIO_ACCOUNT_SID`
- `TWILIO_AUTH_TOKEN`
- `TWILIO_WHATSAPP_NUMBER` (e.g. `whatsapp:+14155238886`)
- `TWILIO_SMS_NUMBER` (e.g. `+1xxxxxxxxxx`)
- `BREVO_API_KEY`
- `FIREBASE_WEB_API_KEY`
- `MASTER_ADMIN_KEY`

Bind `TENANTS` and `RATE_LIMITS` under **Settings → Functions → KV Namespace Bindings**.

### 2. GitHub Actions Secrets
Add these repository secrets in GitHub for `.github/workflows/deploy.yml`:
- `CF_API_TOKEN` (Cloudflare API token with Cloudflare Pages Edit permission)
- `CF_ACCOUNT_ID`

### 3. API Quick Reference
- `GET /api/health` (public)
- `POST /api/send` / `/api/send/whatsapp` / `/api/send/sms` / `/api/send/email`
- `POST /api/send/bulk`
- `GET /api/status/:messageId`
- `GET /api/usage`
- `GET / POST /api/templates`
- `POST /api/tenant/register` (admin)
- `POST /api/tenant/rotate-key` (admin)
