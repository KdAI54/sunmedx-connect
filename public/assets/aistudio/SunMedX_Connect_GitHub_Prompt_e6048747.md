# SunMedX Connect — GitHub Ready Files Prompt
# Paste into Google AI Studio (Gemini 2.5 Pro)
# Output: Complete GitHub repository files

---

## PROMPT START

You are building SunMedX Connect — a multi-channel messaging
gateway SaaS running on Cloudflare Workers.

Output a complete GitHub repository with ALL files ready
to push. Cloudflare will auto-deploy from GitHub.

The worker URL will be:
sunmedx-connect.krishnadigitalai.workers.dev

---

## OUTPUT THESE FILES EXACTLY

### File 1: worker.js
Complete Cloudflare Worker handling these routes:

GET  /api/health
POST /api/send
POST /api/send/whatsapp
POST /api/send/sms
POST /api/send/email
POST /api/send/bulk
GET  /api/usage
GET  /api/logs
POST /api/tenant/register
GET  /api/templates
POST /api/templates

Use env variables (set as Cloudflare secrets):
- env.TWILIO_ACCOUNT_SID
- env.TWILIO_AUTH_TOKEN
- env.TWILIO_WHATSAPP_NUMBER
- env.TWILIO_SMS_NUMBER
- env.BREVO_API_KEY
- env.FIREBASE_API_KEY
- env.MASTER_ADMIN_KEY
- env.TENANTS (KV namespace binding)
- env.RATE_LIMITS (KV namespace binding)

Channels:
- WhatsApp via Twilio API
- SMS via Twilio API
- Email via Brevo transactional API

Authentication:
- Every request needs X-API-Key header
- Master admin key = env.MASTER_ADMIN_KEY
- Tenant keys stored in TENANTS KV

Plan limits per tenant:
- starter: whatsapp 500, sms 200, email 1000
- growth: whatsapp 2000, sms 1000, email 5000
- pro: whatsapp 10000, sms 5000, email 25000
- enterprise: unlimited

Health check response:
{
  "status": "operational",
  "platform": "SunMedX Connect",
  "version": "1.0.0",
  "channels": ["whatsapp", "sms", "email"],
  "timestamp": "ISO date"
}

Send response:
{
  "success": true,
  "messageId": "msg_xxx",
  "channel": "whatsapp",
  "to": "+91xxx",
  "status": "sent",
  "timestamp": "ISO date"
}

CORS: allow all origins for now (*)

Log every message to Firebase Firestore:
Collection: connect_logs
Using Firebase REST API with env.FIREBASE_API_KEY

---

### File 2: wrangler.toml
```toml
name = "sunmedx-connect"
main = "worker.js"
compatibility_date = "2024-11-01"

[[kv_namespaces]]
binding = "TENANTS"
id = "REPLACE_WITH_TENANTS_KV_ID"

[[kv_namespaces]]
binding = "RATE_LIMITS"
id = "REPLACE_WITH_RATE_LIMITS_KV_ID"
```

---

### File 3: README.md
Complete setup guide:

# SunMedX Connect

Multi-channel messaging gateway.
WhatsApp + SMS + Email via Twilio + Brevo.

## Setup Steps

### 1. Clone and push to GitHub
### 2. Create KV Namespaces in Cloudflare
### 3. Update wrangler.toml with KV IDs
### 4. Connect GitHub to Cloudflare Workers
### 5. Add these secrets in Cloudflare Dashboard:
   - TWILIO_ACCOUNT_SID
   - TWILIO_AUTH_TOKEN
   - TWILIO_WHATSAPP_NUMBER (format: whatsapp:+14155238886)
   - TWILIO_SMS_NUMBER (format: +1xxxxxxxxxx)
   - BREVO_API_KEY
   - FIREBASE_API_KEY
   - MASTER_ADMIN_KEY (generate a strong key)
### 6. Add KV bindings: TENANTS and RATE_LIMITS
### 7. Test health check

## API Usage

### Send WhatsApp
POST /api/send/whatsapp
X-API-Key: your_tenant_key
{
  "to": "+919876543210",
  "message": "Hello from SunMedX Connect!"
}

### Send SMS
POST /api/send/sms
X-API-Key: your_tenant_key
{
  "to": "+919876543210",
  "message": "SMS alert from SunMedX"
}

### Send Email
POST /api/send/email
X-API-Key: your_tenant_key
{
  "to": "user@hospital.com",
  "subject": "Alert from SunMedX",
  "message": "Your message here",
  "html": "<p>Your HTML here</p>"
}

### Register Tenant (admin only)
POST /api/tenant/register
X-API-Key: MASTER_ADMIN_KEY
{
  "name": "Apollo Hospital",
  "email": "it@apollo.com",
  "plan": "growth"
}

### Check Usage
GET /api/usage
X-API-Key: your_tenant_key

### Health Check (public)
GET /api/health

---

### File 4: .gitignore
```
node_modules/
.env
.dev.vars
dist/
.wrangler/
```

---

### File 5: package.json
```json
{
  "name": "sunmedx-connect",
  "version": "1.0.0",
  "description": "SunMedX Connect - Multi-channel messaging gateway",
  "main": "worker.js",
  "scripts": {
    "deploy": "wrangler deploy",
    "dev": "wrangler dev"
  },
  "devDependencies": {
    "wrangler": "^3.0.0"
  }
}
```

---

### File 6: .github/workflows/deploy.yml
Auto-deploy to Cloudflare on every GitHub push:

```yaml
name: Deploy SunMedX Connect

on:
  push:
    branches: [main]

jobs:
  deploy:
    runs-on: ubuntu-latest
    name: Deploy Worker
    steps:
      - uses: actions/checkout@v4
      - name: Deploy to Cloudflare Workers
        uses: cloudflare/wrangler-action@v3
        with:
          apiToken: ${{ secrets.CF_API_TOKEN }}
          accountId: ${{ secrets.CF_ACCOUNT_ID }}
```

GitHub Secrets needed:
- CF_API_TOKEN: Cloudflare API token
  (Cloudflare Dashboard → My Profile → API Tokens
   → Create Token → Workers template)
- CF_ACCOUNT_ID: 8410485afad7941386b921da9a79bad9

---

## OUTPUT FORMAT

Output each file with clear header:

=== worker.js ===
[complete code]

=== wrangler.toml ===
[complete config]

=== README.md ===
[complete readme]

=== .gitignore ===
[content]

=== package.json ===
[content]

=== .github/workflows/deploy.yml ===
[content]

No truncation. Every file complete.
Production ready code with comments.

## PROMPT END
