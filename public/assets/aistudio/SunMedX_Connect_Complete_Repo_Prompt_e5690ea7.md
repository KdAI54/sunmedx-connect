# SunMedX Connect — Complete GitHub Repository Prompt
# ONE repo for both Dashboard + API
# Cloudflare Pages + Pages Functions
# Paste into Google AI Studio (Gemini 2.5 Pro)

---

## PROMPT START

You are building SunMedX Connect — a multi-channel messaging
gateway SaaS. Build a complete GitHub repository that deploys
to Cloudflare Pages with Pages Functions handling the API.

This is ONE repository that handles BOTH:
- The dashboard (index.html → Cloudflare Pages)
- The API (functions/api/[[path]].js → Cloudflare Pages Functions)

When deployed, everything runs on:
sunmedx-connect.krishnadigitalai.workers.dev

OR after custom domain:
connect.sunmedx.com

---

## REPOSITORY STRUCTURE

Output these files exactly:

```
sunmedx-connect/
├── index.html
├── wrangler.toml
├── package.json
├── .gitignore
├── README.md
├── _routes.json
└── functions/
    └── api/
        └── [[path]].js
```

---

## FILE 1: functions/api/[[path]].js
THE MOST IMPORTANT FILE — Cloudflare Pages Function
Handles ALL /api/* routes automatically

```javascript
// SunMedX Connect — Cloudflare Pages Function
// Handles all /api/* routes
// Uses same env variables as Worker secrets

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;

  // CORS headers
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, X-API-Key, Authorization',
    'Content-Type': 'application/json'
  };

  // Handle preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  // Helper: JSON response
  const json = (data, status = 200) =>
    new Response(JSON.stringify(data, null, 2), {
      status, headers: corsHeaders
    });

  // ==========================================
  // PUBLIC ENDPOINT — no auth needed
  // ==========================================
  if (path === '/api/health') {
    return json({
      status: 'operational',
      platform: 'SunMedX Connect',
      version: '1.0.0',
      channels: ['whatsapp', 'sms', 'email'],
      timestamp: new Date().toISOString(),
      environment: env.ENVIRONMENT || 'production'
    });
  }

  // ==========================================
  // AUTHENTICATE ALL OTHER REQUESTS
  // ==========================================
  const apiKey =
    request.headers.get('X-API-Key') ||
    request.headers.get('Authorization')
      ?.replace('Bearer ', '');

  if (!apiKey) {
    return json({
      error: 'Unauthorized',
      message: 'X-API-Key header required'
    }, 401);
  }

  // Check master admin key
  let tenant;
  if (apiKey === env.MASTER_ADMIN_KEY) {
    tenant = {
      id: 'sunmedx_admin',
      name: 'SunMedX Admin',
      plan: 'enterprise',
      isAdmin: true,
      limits: {
        whatsapp: 999999,
        sms: 999999,
        email: 999999
      }
    };
  } else {
    // Look up tenant in KV
    tenant = await env.TENANTS?.get(
      `key:${apiKey}`, { type: 'json' }
    );
    if (!tenant) {
      return json({
        error: 'Invalid API key'
      }, 401);
    }
    if (tenant.status !== 'active') {
      return json({
        error: `Account ${tenant.status}`
      }, 403);
    }
  }

  // ==========================================
  // ROUTE HANDLERS
  // ==========================================

  // SEND — any channel
  if ((path === '/api/send' ||
       path === '/api/send/whatsapp' ||
       path === '/api/send/sms' ||
       path === '/api/send/email') &&
      request.method === 'POST') {

    let body;
    try { body = await request.json(); }
    catch { return json({ error: 'Invalid JSON' }, 400); }

    // Determine channel
    let channel = body.channel;
    if (path.endsWith('/whatsapp')) channel = 'whatsapp';
    if (path.endsWith('/sms')) channel = 'sms';
    if (path.endsWith('/email')) channel = 'email';
    if (!channel) channel = 'whatsapp';

    // Validate
    if (!body.to) {
      return json({ error: '"to" field required' }, 400);
    }

    // Check monthly limit
    const month = new Date().toISOString().slice(0, 7);
    const usageKey = `usage:${tenant.id}:${month}`;
    const usage = await env.RATE_LIMITS?.get(
      usageKey, { type: 'json' }
    ) || { whatsapp: 0, sms: 0, email: 0 };

    if (usage[channel] >= (tenant.limits?.[channel] || 0)) {
      return json({
        error: 'Monthly limit exceeded',
        used: usage[channel],
        limit: tenant.limits?.[channel],
        upgrade: 'https://connect.sunmedx.com/pricing'
      }, 402);
    }

    // Send via channel
    const msgId = 'msg_' + Date.now() + '_' +
      Math.random().toString(36).slice(2, 7);

    try {
      let result;

      if (channel === 'whatsapp' || channel === 'sms') {
        // Twilio
        const accountSid = env.TWILIO_ACCOUNT_SID;
        const authToken = env.TWILIO_AUTH_TOKEN;

        // Format number
        let to = body.to.replace(/\D/g, '');
        if (to.length === 10) to = '91' + to;
        if (!to.startsWith('+')) to = '+' + to;

        const from = channel === 'whatsapp'
          ? `whatsapp:${env.TWILIO_WHATSAPP_NUMBER}`
          : env.TWILIO_SMS_NUMBER;

        const toFormatted = channel === 'whatsapp'
          ? `whatsapp:${to}` : to;

        let msgBody = body.message || '';
        if (channel === 'sms' && msgBody.length > 160) {
          msgBody = msgBody.substring(0, 157) + '...';
        }

        const formData = new URLSearchParams({
          From: from,
          To: toFormatted,
          Body: msgBody
        });

        const twilioRes = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/` +
          `${accountSid}/Messages.json`,
          {
            method: 'POST',
            headers: {
              'Authorization': 'Basic ' +
                btoa(`${accountSid}:${authToken}`),
              'Content-Type':
                'application/x-www-form-urlencoded'
            },
            body: formData.toString()
          }
        );

        result = await twilioRes.json();
        if (!twilioRes.ok) {
          throw new Error(result.message || 'Twilio error');
        }

      } else if (channel === 'email') {
        // Brevo
        if (!body.to.includes('@')) {
          return json({
            error: 'Valid email address required'
          }, 400);
        }

        const brevoRes = await fetch(
          'https://api.brevo.com/v3/smtp/email',
          {
            method: 'POST',
            headers: {
              'api-key': env.BREVO_API_KEY,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              sender: {
                name: tenant.senderName ||
                      'SunMedX Connect',
                email: tenant.senderEmail ||
                       'noreply@sunmedx.com'
              },
              to: [{ email: body.to,
                     name: body.toName || '' }],
              subject: body.subject ||
                       'Message from SunMedX Connect',
              htmlContent: body.html || `
                <div style="font-family:Inter,Arial,sans-serif;
                            max-width:600px;margin:0 auto;
                            padding:24px;">
                  <div style="background:#0F172A;
                              padding:16px 24px;
                              border-radius:8px 8px 0 0;
                              text-align:center;">
                    <span style="color:#06B6D4;
                                 font-size:18px;
                                 font-weight:700;">
                      🔬 ${tenant.name || 'SunMedX Connect'}
                    </span>
                  </div>
                  <div style="padding:24px;background:#fff;
                              border:1px solid #E2E8F0;
                              border-radius:0 0 8px 8px;">
                    <p style="color:#374151;font-size:15px;
                              line-height:1.7;">
                      ${body.message || ''}
                    </p>
                  </div>
                  <p style="text-align:center;
                            color:#94A3B8;font-size:11px;
                            margin-top:16px;">
                    Sent via SunMedX Connect
                  </p>
                </div>`,
              textContent: body.message || ''
            })
          }
        );

        result = await brevoRes.json();
        if (!brevoRes.ok) {
          throw new Error(result.message || 'Brevo error');
        }
      }

      // Update usage
      usage[channel] = (usage[channel] || 0) + 1;
      await env.RATE_LIMITS?.put(
        usageKey,
        JSON.stringify(usage),
        { expirationTtl: 60 * 60 * 24 * 35 }
      );

      // Log to Firebase
      await logToFirebase(env, msgId, {
        tenantId: tenant.id,
        tenantName: tenant.name,
        channel,
        to: body.to,
        status: 'sent',
        timestamp: new Date().toISOString()
      });

      return json({
        success: true,
        messageId: msgId,
        channel,
        to: body.to,
        status: 'sent',
        provider: channel === 'email' ? 'brevo' : 'twilio',
        timestamp: new Date().toISOString()
      });

    } catch (error) {
      await logToFirebase(env, msgId, {
        tenantId: tenant.id,
        channel,
        to: body.to,
        status: 'failed',
        error: error.message,
        timestamp: new Date().toISOString()
      });

      return json({
        success: false,
        messageId: msgId,
        error: error.message
      }, 500);
    }
  }

  // BULK SEND
  if (path === '/api/send/bulk' &&
      request.method === 'POST') {
    const body = await request.json();
    const { recipients, channel = 'whatsapp',
            message, subject } = body;

    if (!recipients || !Array.isArray(recipients)) {
      return json({ error: 'recipients array required' },
                  400);
    }
    if (recipients.length > 50) {
      return json({ error: 'Max 50 per bulk request' },
                  400);
    }

    const results = [];
    for (const to of recipients) {
      try {
        const r = await fetch(
          `${url.origin}/api/send/${channel}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-API-Key': apiKey
            },
            body: JSON.stringify({ to, message, subject })
          }
        );
        const data = await r.json();
        results.push({ to, status: 'sent',
                       messageId: data.messageId });
      } catch (e) {
        results.push({ to, status: 'failed',
                       error: e.message });
      }
      await new Promise(r => setTimeout(r, 200));
    }

    return json({
      success: true,
      total: recipients.length,
      sent: results.filter(r => r.status === 'sent').length,
      failed: results.filter(
        r => r.status === 'failed').length,
      results
    });
  }

  // USAGE
  if (path === '/api/usage' && request.method === 'GET') {
    const month = new Date().toISOString().slice(0, 7);
    const usage = await env.RATE_LIMITS?.get(
      `usage:${tenant.id}:${month}`, { type: 'json' }
    ) || { whatsapp: 0, sms: 0, email: 0 };

    return json({
      tenantId: tenant.id,
      plan: tenant.plan,
      month,
      usage,
      limits: tenant.limits,
      remaining: {
        whatsapp: Math.max(0,
          (tenant.limits?.whatsapp || 0) - usage.whatsapp),
        sms: Math.max(0,
          (tenant.limits?.sms || 0) - usage.sms),
        email: Math.max(0,
          (tenant.limits?.email || 0) - usage.email)
      }
    });
  }

  // REGISTER TENANT
  if (path === '/api/tenant/register' &&
      request.method === 'POST') {
    if (!tenant.isAdmin) {
      return json({ error: 'Admin only' }, 403);
    }

    const body = await request.json();
    const { name, email,
            plan = 'starter',
            senderName, senderEmail } = body;

    if (!name || !email) {
      return json({ error: 'name and email required' },
                  400);
    }

    const planLimits = {
      starter: { whatsapp: 500, sms: 200, email: 1000 },
      growth: { whatsapp: 2000, sms: 1000, email: 5000 },
      pro: { whatsapp: 10000, sms: 5000, email: 25000 },
      enterprise: {
        whatsapp: 999999, sms: 999999, email: 999999
      }
    };

    const tenantId = 'tenant_' + Date.now();
    const newKey = 'smx_' + Array.from(
      { length: 32 },
      () => 'abcdefghijklmnopqrstuvwxyz' +
            'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
        [Math.floor(Math.random() * 62)]
    ).join('');

    const tenantData = {
      id: tenantId, name, email, plan,
      apiKey: newKey,
      senderName: senderName || name,
      senderEmail: senderEmail || email,
      status: 'active',
      limits: planLimits[plan] || planLimits.starter,
      createdAt: new Date().toISOString()
    };

    await env.TENANTS?.put(
      `key:${newKey}`,
      JSON.stringify(tenantData),
      { expirationTtl: 60 * 60 * 24 * 365 }
    );

    return json({
      success: true,
      tenant: {
        id: tenantId, name, plan,
        apiKey: newKey,
        limits: tenantData.limits,
        endpoints: {
          health: `${url.origin}/api/health`,
          send: `${url.origin}/api/send`,
          whatsapp: `${url.origin}/api/send/whatsapp`,
          sms: `${url.origin}/api/send/sms`,
          email: `${url.origin}/api/send/email`,
          bulk: `${url.origin}/api/send/bulk`,
          usage: `${url.origin}/api/usage`
        }
      }
    }, 201);
  }

  // TEMPLATES GET
  if (path === '/api/templates' &&
      request.method === 'GET') {
    const templates = await env.TENANTS?.get(
      `templates:${tenant.id}`, { type: 'json' }
    ) || [];
    return json({ templates });
  }

  // TEMPLATES POST
  if (path === '/api/templates' &&
      request.method === 'POST') {
    const body = await request.json();
    if (!body.name || !body.body) {
      return json({ error: 'name and body required' },
                  400);
    }
    const templates = await env.TENANTS?.get(
      `templates:${tenant.id}`, { type: 'json' }
    ) || [];
    const template = {
      id: 'tmpl_' + Date.now(),
      name: body.name,
      channel: body.channel || 'whatsapp',
      body: body.body,
      subject: body.subject || null,
      createdAt: new Date().toISOString()
    };
    templates.push(template);
    await env.TENANTS?.put(
      `templates:${tenant.id}`,
      JSON.stringify(templates)
    );
    return json({ success: true, template }, 201);
  }

  return json({ error: 'Endpoint not found' }, 404);
}

// Firebase logger
async function logToFirebase(env, docId, data) {
  if (!env.FIREBASE_API_KEY ||
      !env.FIREBASE_PROJECT_ID) return;
  try {
    const fields = {};
    Object.entries(data).forEach(([k, v]) => {
      fields[k] = typeof v === 'string'
        ? { stringValue: v }
        : typeof v === 'number'
        ? { integerValue: v }
        : { stringValue: String(v) };
    });
    await fetch(
      `https://firestore.googleapis.com/v1/projects/` +
      `${env.FIREBASE_PROJECT_ID}/databases/(default)/` +
      `documents/connect_logs/${docId}` +
      `?key=${env.FIREBASE_API_KEY}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields })
      }
    );
  } catch (e) {
    console.error('Firebase log error:', e);
  }
}
```

---

## FILE 2: index.html
Beautiful SunMedX Connect dashboard SPA.

Brand colors:
- Primary: #0F172A
- Accent: #06B6D4 (cyan)
- Gold: #F4A724
- Success: #10B981
- Violet: #7C3AED

Screens (tab navigation):
1. Dashboard — gateway status + stats
2. Send Message — test send form
3. Tenants — manage tenants
4. Templates — message templates
5. Logs — message history
6. Settings — API keys + config

Dashboard screen shows:
- Gateway status card:
  Calls /api/health on load
  Shows: operational ✅ or error ❌
  Shows channels: WhatsApp · SMS · Email
- Stats row: Messages today · Tenants · Success rate
- Quick send form (WhatsApp/SMS/Email tabs)
- Recent logs table

Send Message screen:
- Channel selector: WhatsApp | SMS | Email
- To: input (phone or email)
- Message textarea
- Subject (email only)
- API Key input (pre-filled from settings)
- Send button → calls /api/send/{channel}
- Response card showing success/error

Tenants screen (admin only):
- List of tenants from KV
- Register new tenant form:
  Name, Email, Plan selector, Send email, Send name
- Shows each tenant: name, plan, usage bar, API key (masked)
- Copy API key button

Templates screen:
- List templates per tenant
- Create template form:
  Name, Channel, Body (with {variable} hint), Subject

Logs screen:
- Table: Time | Channel | To | Status | Message ID
- Filter by channel
- Refresh button

Settings screen:
- Master Admin Key input (password field)
- Save to localStorage
- Worker URL display
- Test connection button → calls /api/health
- Cloudflare setup guide (collapsible):
  Step by step KV and secrets setup

---

## FILE 3: wrangler.toml

```toml
name = "sunmedx-connect"
pages_build_output_dir = "."
compatibility_date = "2024-11-01"

[[kv_namespaces]]
binding = "TENANTS"
id = "REPLACE_WITH_YOUR_TENANTS_KV_ID"

[[kv_namespaces]]
binding = "RATE_LIMITS"
id = "REPLACE_WITH_YOUR_RATE_LIMITS_KV_ID"

[vars]
ENVIRONMENT = "production"
FIREBASE_PROJECT_ID = "sunmedx-colab"
PLATFORM_NAME = "SunMedX Connect"
```

---

## FILE 4: _routes.json

```json
{
  "version": 1,
  "include": ["/api/*"],
  "exclude": []
}
```

---

## FILE 5: package.json

```json
{
  "name": "sunmedx-connect",
  "version": "1.0.0",
  "description": "SunMedX Connect - Multi-channel messaging gateway",
  "scripts": {
    "deploy": "wrangler pages deploy .",
    "dev": "wrangler pages dev ."
  },
  "devDependencies": {
    "wrangler": "^3.0.0"
  }
}
```

---

## FILE 6: .gitignore

```
node_modules/
.env
.dev.vars
.wrangler/
dist/
*.log
```

---

## FILE 7: README.md

# SunMedX Connect 🔬

Multi-channel messaging gateway.
WhatsApp + SMS + Email.
Built for the SunMedX ecosystem.

## Live URLs
Dashboard: https://sunmedx-connect.krishnadigitalai.workers.dev
API: https://sunmedx-connect.krishnadigitalai.workers.dev/api/health

## Setup

### 1. KV Namespaces
Cloudflare Dashboard → Workers & Pages → KV
Create: TENANTS → copy ID → paste in wrangler.toml
Create: RATE_LIMITS → copy ID → paste in wrangler.toml

### 2. Cloudflare Pages Secrets
Workers & Pages → sunmedx-connect → Settings → Variables
Add encrypted:
- TWILIO_ACCOUNT_SID
- TWILIO_AUTH_TOKEN
- TWILIO_WHATSAPP_NUMBER (whatsapp:+14155238886)
- TWILIO_SMS_NUMBER (+1xxxxxxxxxx)
- BREVO_API_KEY
- FIREBASE_API_KEY
- FIREBASE_PROJECT_ID (sunmedx-colab)
- MASTER_ADMIN_KEY (your strong key)

### 3. KV Bindings
Settings → Functions → KV Namespace Bindings
TENANTS → select TENANTS namespace
RATE_LIMITS → select RATE_LIMITS namespace

### 4. Push to GitHub → auto deploys!

## API Quick Reference

Health: GET /api/health (no auth)
Send WhatsApp: POST /api/send/whatsapp
Send SMS: POST /api/send/sms
Send Email: POST /api/send/email
Bulk Send: POST /api/send/bulk
Usage: GET /api/usage
Register Tenant: POST /api/tenant/register (admin)
Templates: GET/POST /api/templates

All requests need: X-API-Key header

---

## OUTPUT FORMAT

Output every file completely with clear headers:

=== functions/api/[[path]].js ===
[complete code — no truncation]

=== index.html ===
[complete dashboard — no truncation]

=== wrangler.toml ===
[complete config]

=== _routes.json ===
[content]

=== package.json ===
[content]

=== .gitignore ===
[content]

=== README.md ===
[complete readme]

CRITICAL: No truncation on any file.
Every function fully implemented.
index.html must be complete working SPA.

## PROMPT END
