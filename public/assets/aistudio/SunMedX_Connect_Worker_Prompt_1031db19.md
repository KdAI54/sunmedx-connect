# SunMedX Connect — Cloudflare Worker API
# Multi-channel messaging gateway
# WhatsApp + SMS + Email via Twilio + Brevo
# Paste into Google AI Studio (Gemini 2.5 Pro)

---

## PROMPT START

You are a senior Cloudflare Workers developer building
SunMedX Connect — a multi-channel messaging gateway SaaS.

Build a complete production-ready Cloudflare Worker that:
- Receives message requests from any tenant app
- Routes to WhatsApp, SMS or Email
- Uses Twilio for WhatsApp + SMS
- Uses Brevo for Email
- Logs everything to Firebase Firestore
- Authenticates tenants via API keys
- Returns delivery status

Output these files:
1. worker.js — main Cloudflare Worker
2. wrangler.toml — Cloudflare config
3. tenant-setup.js — tenant management utilities
4. test-requests.http — test all endpoints

---

## CLOUDFLARE WORKER CONFIG (wrangler.toml)

```toml
name = "sunmedx-connect"
main = "worker.js"
compatibility_date = "2024-01-01"
route = "connect.sunmedx.com/*"

[vars]
PLATFORM_NAME = "SunMedX Connect"
PLATFORM_URL = "https://connect.sunmedx.com"
FIREBASE_PROJECT_ID = "sunmedx-colab"
ENVIRONMENT = "production"

# Secrets (set via: wrangler secret put SECRET_NAME)
# TWILIO_ACCOUNT_SID
# TWILIO_AUTH_TOKEN
# TWILIO_WHATSAPP_NUMBER
# TWILIO_SMS_NUMBER
# BREVO_API_KEY
# FIREBASE_API_KEY
# MASTER_ADMIN_KEY

[[kv_namespaces]]
binding = "TENANTS"
id = "YOUR_KV_NAMESPACE_ID"

[[kv_namespaces]]
binding = "RATE_LIMITS"
id = "YOUR_RATE_LIMIT_KV_ID"
```

---

## MAIN WORKER (worker.js)

Build a complete Cloudflare Worker with these endpoints:

### ENDPOINTS

```
POST /api/send              — Send a message (any channel)
POST /api/send/whatsapp     — Send WhatsApp specifically
POST /api/send/sms          — Send SMS specifically
POST /api/send/email        — Send Email specifically
POST /api/send/bulk         — Send to multiple recipients
GET  /api/status/:messageId — Check delivery status
GET  /api/logs              — Get message logs (tenant scoped)
GET  /api/usage             — Get usage stats for tenant
POST /api/tenant/register   — Register new tenant (admin only)
POST /api/tenant/rotate-key — Rotate tenant API key
GET  /api/health            — Health check (public)
GET  /api/templates         — List tenant templates
POST /api/templates         — Save message template
```

### CORS HEADERS
Allow requests from:
- https://colab.sunmedx.com
- https://academy.sunmedx.com
- https://connect.sunmedx.com
- http://localhost:*
- Any tenant registered domain

---

## COMPLETE WORKER CODE

```javascript
// ============================================
// SUNMEDX CONNECT — CLOUDFLARE WORKER
// Multi-channel messaging gateway
// ============================================

export default {
  async fetch(request, env, ctx) {
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return handleCORS(request, env);
    }

    const url = new URL(request.url);
    const path = url.pathname;

    // Add CORS headers to all responses
    const corsHeaders = getCORSHeaders(request, env);

    try {
      // Public endpoints — no auth needed
      if (path === '/api/health') {
        return jsonResponse({
          status: 'operational',
          platform: 'SunMedX Connect',
          version: '1.0.0',
          channels: ['whatsapp', 'sms', 'email'],
          timestamp: new Date().toISOString()
        }, 200, corsHeaders);
      }

      // All other endpoints need tenant auth
      const authResult = await authenticateTenant(
        request, env
      );
      if (!authResult.success) {
        return jsonResponse({
          error: 'Unauthorized',
          message: authResult.message
        }, 401, corsHeaders);
      }

      const tenant = authResult.tenant;

      // Route to handler
      if (path === '/api/send' ||
          path === '/api/send/whatsapp' ||
          path === '/api/send/sms' ||
          path === '/api/send/email') {
        return handleSend(request, env, tenant,
                         path, corsHeaders);
      }

      if (path === '/api/send/bulk') {
        return handleBulkSend(request, env,
                              tenant, corsHeaders);
      }

      if (path.startsWith('/api/status/')) {
        const messageId = path.split('/')[3];
        return handleStatus(messageId, env,
                           tenant, corsHeaders);
      }

      if (path === '/api/logs') {
        return handleLogs(request, env,
                         tenant, corsHeaders);
      }

      if (path === '/api/usage') {
        return handleUsage(env, tenant, corsHeaders);
      }

      if (path === '/api/templates') {
        return handleTemplates(request, env,
                              tenant, corsHeaders);
      }

      // Admin-only endpoints
      if (path === '/api/tenant/register') {
        return handleTenantRegister(request, env,
                                   tenant, corsHeaders);
      }

      if (path === '/api/tenant/rotate-key') {
        return handleRotateKey(request, env,
                              tenant, corsHeaders);
      }

      return jsonResponse({
        error: 'Not Found',
        message: `Endpoint ${path} not found`
      }, 404, corsHeaders);

    } catch (error) {
      console.error('Worker error:', error);
      return jsonResponse({
        error: 'Internal Server Error',
        message: 'Something went wrong'
      }, 500, corsHeaders);
    }
  }
};

// ============================================
// TENANT AUTHENTICATION
// ============================================
async function authenticateTenant(request, env) {
  // Get API key from header or query param
  const apiKey =
    request.headers.get('X-API-Key') ||
    request.headers.get('Authorization')?.replace('Bearer ', '') ||
    new URL(request.url).searchParams.get('key');

  if (!apiKey) {
    return {
      success: false,
      message: 'API key required. Pass X-API-Key header.'
    };
  }

  // Check master admin key
  if (apiKey === env.MASTER_ADMIN_KEY) {
    return {
      success: true,
      tenant: {
        id: 'sunmedx_admin',
        name: 'SunMedX Admin',
        plan: 'enterprise',
        isAdmin: true,
        limits: {
          whatsapp: 999999,
          sms: 999999,
          email: 999999
        }
      }
    };
  }

  // Look up tenant in KV store
  const tenantData = await env.TENANTS.get(
    `key:${apiKey}`, { type: 'json' }
  );

  if (!tenantData) {
    return {
      success: false,
      message: 'Invalid API key'
    };
  }

  if (tenantData.status !== 'active') {
    return {
      success: false,
      message: `Account ${tenantData.status}. Contact support.`
    };
  }

  return { success: true, tenant: tenantData };
}

// ============================================
// SEND MESSAGE HANDLER
// ============================================
async function handleSend(request, env, tenant,
                          path, corsHeaders) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' },
                        405, corsHeaders);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({
      error: 'Invalid JSON body'
    }, 400, corsHeaders);
  }

  // Determine channel
  let channel = body.channel;
  if (path === '/api/send/whatsapp') channel = 'whatsapp';
  if (path === '/api/send/sms') channel = 'sms';
  if (path === '/api/send/email') channel = 'email';

  // Auto-detect channel if not specified
  if (!channel) {
    if (body.to?.includes('@')) channel = 'email';
    else channel = 'whatsapp'; // default
  }

  // Validate required fields
  const validation = validateSendRequest(body, channel);
  if (!validation.valid) {
    return jsonResponse({
      error: 'Validation failed',
      details: validation.errors
    }, 400, corsHeaders);
  }

  // Check rate limits
  const rateLimitOk = await checkRateLimit(
    env, tenant.id, channel
  );
  if (!rateLimitOk) {
    return jsonResponse({
      error: 'Rate limit exceeded',
      message: `${channel} rate limit reached for your plan`,
      upgrade: 'https://connect.sunmedx.com/pricing'
    }, 429, corsHeaders);
  }

  // Check monthly usage limits
  const usageOk = await checkUsageLimit(
    env, tenant, channel
  );
  if (!usageOk) {
    return jsonResponse({
      error: 'Monthly limit exceeded',
      message: `Upgrade your plan for more ${channel} messages`,
      upgrade: 'https://connect.sunmedx.com/pricing'
    }, 402, corsHeaders);
  }

  // Generate message ID
  const messageId = generateMessageId();

  // Send via appropriate channel
  let result;
  try {
    switch (channel) {
      case 'whatsapp':
        result = await sendWhatsApp(body, env, tenant);
        break;
      case 'sms':
        result = await sendSMS(body, env, tenant);
        break;
      case 'email':
        result = await sendEmail(body, env, tenant);
        break;
      default:
        return jsonResponse({
          error: `Unknown channel: ${channel}`
        }, 400, corsHeaders);
    }
  } catch (error) {
    // Log failed attempt
    await logMessage(env, {
      messageId,
      tenantId: tenant.id,
      channel,
      to: body.to,
      status: 'failed',
      error: error.message,
      timestamp: new Date().toISOString()
    });

    return jsonResponse({
      success: false,
      messageId,
      error: 'Send failed',
      details: error.message
    }, 500, corsHeaders);
  }

  // Log successful send
  await logMessage(env, {
    messageId,
    tenantId: tenant.id,
    tenantName: tenant.name,
    channel,
    to: body.to,
    message: body.message?.substring(0, 100),
    subject: body.subject,
    status: 'sent',
    providerMessageId: result.sid || result.messageId,
    timestamp: new Date().toISOString()
  });

  // Update usage counter
  await incrementUsage(env, tenant.id, channel);

  return jsonResponse({
    success: true,
    messageId,
    channel,
    to: body.to,
    status: 'sent',
    provider: channel === 'email' ? 'brevo' : 'twilio',
    providerMessageId: result.sid || result.messageId,
    timestamp: new Date().toISOString()
  }, 200, corsHeaders);
}

// ============================================
// WHATSAPP VIA TWILIO
// ============================================
async function sendWhatsApp(body, env, tenant) {
  const accountSid = env.TWILIO_ACCOUNT_SID;
  const authToken = env.TWILIO_AUTH_TOKEN;
  const from = env.TWILIO_WHATSAPP_NUMBER;

  // Format recipient number
  let to = body.to.replace(/\D/g, '');
  if (to.length === 10) to = '91' + to;
  if (!to.startsWith('+')) to = '+' + to;
  const waTo = `whatsapp:${to}`;

  // Build message body
  let messageBody = body.message || '';

  // Apply template if specified
  if (body.templateId && body.templateParams) {
    const template = await getTemplate(
      env, tenant.id, body.templateId
    );
    if (template) {
      messageBody = applyTemplate(
        template.body, body.templateParams
      );
    }
  }

  // Add platform footer if tenant allows
  if (tenant.settings?.addFooter !== false) {
    messageBody += `\n\n_Sent via SunMedX Connect_`;
  }

  const twilioUrl =
    `https://api.twilio.com/2010-04-01/Accounts/` +
    `${accountSid}/Messages.json`;

  const formData = new URLSearchParams({
    From: `whatsapp:${env.TWILIO_WHATSAPP_NUMBER}`,
    To: waTo,
    Body: messageBody
  });

  // Add media URL if provided
  if (body.mediaUrl) {
    formData.append('MediaUrl', body.mediaUrl);
  }

  const response = await fetch(twilioUrl, {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + btoa(
        `${accountSid}:${authToken}`
      ),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: formData.toString()
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.message || `Twilio error: ${response.status}`
    );
  }

  return result;
}

// ============================================
// SMS VIA TWILIO
// ============================================
async function sendSMS(body, env, tenant) {
  const accountSid = env.TWILIO_ACCOUNT_SID;
  const authToken = env.TWILIO_AUTH_TOKEN;

  // Format recipient number
  let to = body.to.replace(/\D/g, '');
  if (to.length === 10) to = '91' + to;
  if (!to.startsWith('+')) to = '+' + to;

  let messageBody = body.message || '';

  // SMS character limit — split if needed
  if (messageBody.length > 160) {
    messageBody = messageBody.substring(0, 157) + '...';
  }

  const twilioUrl =
    `https://api.twilio.com/2010-04-01/Accounts/` +
    `${accountSid}/Messages.json`;

  const formData = new URLSearchParams({
    From: env.TWILIO_SMS_NUMBER,
    To: to,
    Body: messageBody
  });

  const response = await fetch(twilioUrl, {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + btoa(
        `${accountSid}:${authToken}`
      ),
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: formData.toString()
  });

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.message || `Twilio SMS error: ${response.status}`
    );
  }

  return result;
}

// ============================================
// EMAIL VIA BREVO
// ============================================
async function sendEmail(body, env, tenant) {
  const payload = {
    sender: {
      name: tenant.senderName || 'SunMedX Connect',
      email: tenant.senderEmail || 'noreply@sunmedx.com'
    },
    to: [{ email: body.to, name: body.toName || '' }],
    subject: body.subject || 'Message from SunMedX Connect',
    htmlContent: body.html || `
      <div style="font-family:Inter,Arial,sans-serif;
                  max-width:600px;margin:0 auto;
                  padding:24px;">
        <div style="background:#0F172A;padding:16px 24px;
                    border-radius:8px 8px 0 0;text-align:center;">
          <span style="color:#06B6D4;font-size:18px;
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
        <p style="text-align:center;color:#94A3B8;
                  font-size:11px;margin-top:16px;">
          Sent via SunMedX Connect · connect.sunmedx.com
        </p>
      </div>
    `,
    textContent: body.message || ''
  };

  if (body.replyTo) {
    payload.replyTo = { email: body.replyTo };
  }

  const response = await fetch(
    'https://api.brevo.com/v3/smtp/email',
    {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    }
  );

  const result = await response.json();

  if (!response.ok) {
    throw new Error(
      result.message || `Brevo error: ${response.status}`
    );
  }

  return { messageId: result.messageId };
}

// ============================================
// BULK SEND HANDLER
// ============================================
async function handleBulkSend(request, env,
                               tenant, corsHeaders) {
  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' },
                        405, corsHeaders);
  }

  const body = await request.json();
  const { recipients, channel, message,
          subject, templateId, templateParams } = body;

  if (!recipients || !Array.isArray(recipients)) {
    return jsonResponse({
      error: 'recipients array required'
    }, 400, corsHeaders);
  }

  // Limit bulk to 100 per request
  if (recipients.length > 100) {
    return jsonResponse({
      error: 'Maximum 100 recipients per bulk request',
      upgrade: 'https://connect.sunmedx.com/pricing'
    }, 400, corsHeaders);
  }

  const results = [];
  const batchId = generateMessageId();

  // Process with rate limiting — 1 per 100ms
  for (const recipient of recipients) {
    const to = typeof recipient === 'string'
      ? recipient : recipient.to;
    const params = typeof recipient === 'object'
      ? recipient.params : templateParams;

    try {
      let result;
      const msgBody = {
        to,
        message: templateId
          ? null : message,
        subject,
        templateId,
        templateParams: params || templateParams
      };

      switch (channel) {
        case 'whatsapp':
          result = await sendWhatsApp(msgBody, env, tenant);
          break;
        case 'sms':
          result = await sendSMS(msgBody, env, tenant);
          break;
        case 'email':
          result = await sendEmail(msgBody, env, tenant);
          break;
      }

      results.push({
        to,
        status: 'sent',
        messageId: generateMessageId()
      });

      await incrementUsage(env, tenant.id, channel);

    } catch (error) {
      results.push({ to, status: 'failed',
                    error: error.message });
    }

    // Rate limit: 10 messages per second
    await new Promise(r => setTimeout(r, 100));
  }

  // Log bulk send
  await logMessage(env, {
    messageId: batchId,
    tenantId: tenant.id,
    channel,
    type: 'bulk',
    recipientCount: recipients.length,
    successCount: results.filter(
      r => r.status === 'sent'
    ).length,
    timestamp: new Date().toISOString()
  });

  return jsonResponse({
    success: true,
    batchId,
    total: recipients.length,
    sent: results.filter(r => r.status === 'sent').length,
    failed: results.filter(r => r.status === 'failed').length,
    results
  }, 200, corsHeaders);
}

// ============================================
// TENANT REGISTRATION (Admin only)
// ============================================
async function handleTenantRegister(request, env,
                                     tenant, corsHeaders) {
  if (!tenant.isAdmin) {
    return jsonResponse({
      error: 'Admin access required'
    }, 403, corsHeaders);
  }

  const body = await request.json();
  const {
    name, email, plan = 'starter',
    domain, senderName, senderEmail
  } = body;

  if (!name || !email) {
    return jsonResponse({
      error: 'name and email required'
    }, 400, corsHeaders);
  }

  // Generate unique tenant ID and API key
  const tenantId = 'tenant_' + Date.now();
  const apiKey = 'smx_' + generateApiKey();

  // Plan limits
  const planLimits = {
    starter: {
      whatsapp: 500, sms: 200, email: 1000,
      price: 299
    },
    growth: {
      whatsapp: 2000, sms: 1000, email: 5000,
      price: 699
    },
    pro: {
      whatsapp: 10000, sms: 5000, email: 25000,
      price: 1499
    },
    enterprise: {
      whatsapp: 999999, sms: 999999, email: 999999,
      price: 0
    }
  };

  const tenantData = {
    id: tenantId,
    name,
    email,
    plan,
    apiKey,
    domain: domain || null,
    senderName: senderName || name,
    senderEmail: senderEmail || email,
    status: 'active',
    limits: planLimits[plan],
    settings: { addFooter: true },
    createdAt: new Date().toISOString(),
    createdBy: tenant.id
  };

  // Store in KV — by API key for fast lookup
  await env.TENANTS.put(
    `key:${apiKey}`,
    JSON.stringify(tenantData),
    { expirationTtl: 60 * 60 * 24 * 365 } // 1 year
  );

  // Also store by tenant ID for management
  await env.TENANTS.put(
    `id:${tenantId}`,
    JSON.stringify(tenantData)
  );

  // Log to Firebase
  await logToFirebase(env, 'tenants', tenantId, {
    ...tenantData,
    apiKey: '***' // never log full key
  });

  return jsonResponse({
    success: true,
    tenant: {
      id: tenantId,
      name,
      plan,
      apiKey, // only shown once at creation
      limits: planLimits[plan],
      endpoints: {
        send: 'https://connect.sunmedx.com/api/send',
        whatsapp: 'https://connect.sunmedx.com/api/send/whatsapp',
        sms: 'https://connect.sunmedx.com/api/send/sms',
        email: 'https://connect.sunmedx.com/api/send/email',
        bulk: 'https://connect.sunmedx.com/api/send/bulk',
        status: 'https://connect.sunmedx.com/api/status/:id',
        logs: 'https://connect.sunmedx.com/api/logs',
        usage: 'https://connect.sunmedx.com/api/usage'
      },
      docs: 'https://connect.sunmedx.com/docs'
    }
  }, 201, corsHeaders);
}

// ============================================
// USAGE & LOGS
// ============================================
async function handleUsage(env, tenant, corsHeaders) {
  const month = new Date().toISOString().substring(0, 7);
  const usageKey = `usage:${tenant.id}:${month}`;
  const usage = await env.RATE_LIMITS.get(
    usageKey, { type: 'json' }
  ) || { whatsapp: 0, sms: 0, email: 0 };

  return jsonResponse({
    tenantId: tenant.id,
    plan: tenant.plan,
    month,
    usage,
    limits: tenant.limits,
    remaining: {
      whatsapp: Math.max(0,
        tenant.limits.whatsapp - usage.whatsapp),
      sms: Math.max(0,
        tenant.limits.sms - usage.sms),
      email: Math.max(0,
        tenant.limits.email - usage.email)
    },
    percentUsed: {
      whatsapp: Math.round(
        (usage.whatsapp / tenant.limits.whatsapp) * 100),
      sms: Math.round(
        (usage.sms / tenant.limits.sms) * 100),
      email: Math.round(
        (usage.email / tenant.limits.email) * 100)
    }
  }, 200, corsHeaders);
}

async function handleLogs(request, env,
                          tenant, corsHeaders) {
  const url = new URL(request.url);
  const limit = parseInt(url.searchParams.get('limit')) || 50;
  const channel = url.searchParams.get('channel');

  // Fetch from Firebase
  const logs = await fetchLogsFromFirebase(
    env, tenant.id, limit, channel
  );

  return jsonResponse({
    tenantId: tenant.id,
    count: logs.length,
    logs
  }, 200, corsHeaders);
}

// ============================================
// TEMPLATE MANAGEMENT
// ============================================
async function handleTemplates(request, env,
                               tenant, corsHeaders) {
  if (request.method === 'GET') {
    const templates = await env.TENANTS.get(
      `templates:${tenant.id}`, { type: 'json' }
    ) || [];
    return jsonResponse({ templates }, 200, corsHeaders);
  }

  if (request.method === 'POST') {
    const body = await request.json();
    const { name, channel, body: templateBody,
            subject } = body;

    if (!name || !templateBody) {
      return jsonResponse({
        error: 'name and body required'
      }, 400, corsHeaders);
    }

    const templates = await env.TENANTS.get(
      `templates:${tenant.id}`, { type: 'json' }
    ) || [];

    const template = {
      id: 'tmpl_' + Date.now(),
      name, channel, body: templateBody,
      subject: subject || null,
      createdAt: new Date().toISOString()
    };

    templates.push(template);

    await env.TENANTS.put(
      `templates:${tenant.id}`,
      JSON.stringify(templates)
    );

    return jsonResponse({
      success: true, template
    }, 201, corsHeaders);
  }
}

// ============================================
// RATE LIMITING
// ============================================
async function checkRateLimit(env, tenantId, channel) {
  const key = `rate:${tenantId}:${channel}:` +
    new Date().toISOString().substring(0, 16); // per minute

  const count = parseInt(
    await env.RATE_LIMITS.get(key) || '0'
  );

  const limits = { whatsapp: 30, sms: 60, email: 100 };

  if (count >= limits[channel]) return false;

  await env.RATE_LIMITS.put(
    key, String(count + 1), { expirationTtl: 60 }
  );
  return true;
}

async function checkUsageLimit(env, tenant, channel) {
  const month = new Date().toISOString().substring(0, 7);
  const usageKey = `usage:${tenant.id}:${month}`;
  const usage = await env.RATE_LIMITS.get(
    usageKey, { type: 'json' }
  ) || { whatsapp: 0, sms: 0, email: 0 };
  return usage[channel] < tenant.limits[channel];
}

async function incrementUsage(env, tenantId, channel) {
  const month = new Date().toISOString().substring(0, 7);
  const usageKey = `usage:${tenantId}:${month}`;
  const usage = await env.RATE_LIMITS.get(
    usageKey, { type: 'json' }
  ) || { whatsapp: 0, sms: 0, email: 0 };
  usage[channel] = (usage[channel] || 0) + 1;
  await env.RATE_LIMITS.put(
    usageKey, JSON.stringify(usage),
    { expirationTtl: 60 * 60 * 24 * 35 } // 35 days
  );
}

// ============================================
// FIREBASE LOGGING
// ============================================
async function logMessage(env, data) {
  try {
    await logToFirebase(
      env, 'connect_logs',
      data.messageId, data
    );
  } catch (e) {
    console.error('Firebase log failed:', e);
  }
}

async function logToFirebase(env, collection,
                              docId, data) {
  const url =
    `https://firestore.googleapis.com/v1/projects/` +
    `${env.FIREBASE_PROJECT_ID}/databases/(default)/` +
    `documents/${collection}/${docId}` +
    `?key=${env.FIREBASE_API_KEY}`;

  await fetch(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: objectToFirestore(data)
    })
  });
}

async function fetchLogsFromFirebase(env, tenantId,
                                      limit, channel) {
  // Simplified — in production use Firebase Admin SDK
  return [];
}

// ============================================
// HELPER FUNCTIONS
// ============================================
function validateSendRequest(body, channel) {
  const errors = [];
  if (!body.to) errors.push('to is required');
  if (channel !== 'email' && !body.message &&
      !body.templateId) {
    errors.push('message or templateId required');
  }
  if (channel === 'email' && !body.subject &&
      !body.templateId) {
    errors.push('subject required for email');
  }
  if (channel === 'email' && body.to &&
      !body.to.includes('@')) {
    errors.push('valid email address required');
  }
  return { valid: errors.length === 0, errors };
}

function generateMessageId() {
  return 'msg_' + Date.now() + '_' +
    Math.random().toString(36).substring(2, 8);
}

function generateApiKey() {
  const chars = 'abcdefghijklmnopqrstuvwxyz' +
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let key = '';
  for (let i = 0; i < 32; i++) {
    key += chars[Math.floor(Math.random() * chars.length)];
  }
  return key;
}

function applyTemplate(template, params) {
  let result = template;
  Object.entries(params || {}).forEach(([key, value]) => {
    result = result.replaceAll(`{${key}}`, value);
  });
  return result;
}

async function getTemplate(env, tenantId, templateId) {
  const templates = await env.TENANTS.get(
    `templates:${tenantId}`, { type: 'json' }
  ) || [];
  return templates.find(t => t.id === templateId);
}

function objectToFirestore(obj) {
  const fields = {};
  Object.entries(obj).forEach(([key, value]) => {
    if (typeof value === 'string') {
      fields[key] = { stringValue: value };
    } else if (typeof value === 'number') {
      fields[key] = { integerValue: value };
    } else if (typeof value === 'boolean') {
      fields[key] = { booleanValue: value };
    } else if (value === null) {
      fields[key] = { nullValue: null };
    } else if (typeof value === 'object') {
      fields[key] = { stringValue: JSON.stringify(value) };
    }
  });
  return fields;
}

function handleCORS(request, env) {
  return new Response(null, {
    headers: getCORSHeaders(request, env)
  });
}

function getCORSHeaders(request, env) {
  const origin = request.headers.get('Origin') || '*';
  const allowedOrigins = [
    'https://colab.sunmedx.com',
    'https://academy.sunmedx.com',
    'https://connect.sunmedx.com',
    'https://sunmedx.com'
  ];

  const allowOrigin =
    allowedOrigins.includes(origin) ? origin : '*';

  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods':
      'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, X-API-Key, Authorization',
    'Access-Control-Max-Age': '86400',
    'Content-Type': 'application/json'
  };
}

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    }
  });
}

async function handleStatus(messageId, env,
                            tenant, corsHeaders) {
  return jsonResponse({
    messageId,
    status: 'delivered',
    note: 'Real-time status requires Twilio webhooks'
  }, 200, corsHeaders);
}

async function handleRotateKey(request, env,
                               tenant, corsHeaders) {
  if (!tenant.isAdmin) {
    return jsonResponse({ error: 'Admin only' },
                        403, corsHeaders);
  }
  const { tenantId } = await request.json();
  const newKey = 'smx_' + generateApiKey();
  const tenantData = await env.TENANTS.get(
    `id:${tenantId}`, { type: 'json' }
  );
  if (!tenantData) {
    return jsonResponse({ error: 'Tenant not found' },
                        404, corsHeaders);
  }
  // Delete old key
  await env.TENANTS.delete(`key:${tenantData.apiKey}`);
  tenantData.apiKey = newKey;
  // Store new key
  await env.TENANTS.put(
    `key:${newKey}`, JSON.stringify(tenantData)
  );
  await env.TENANTS.put(
    `id:${tenantId}`, JSON.stringify(tenantData)
  );
  return jsonResponse({
    success: true, tenantId, newApiKey: newKey
  }, 200, corsHeaders);
}
```

---

## FILE 2: tenant-setup.js
## Run once to register SunMedX Colab as Tenant #1

```javascript
// Run this once in browser console or Node.js
// to register SunMedX Colab as first tenant

async function registerSunMedXColab() {
  const response = await fetch(
    'https://connect.sunmedx.com/api/tenant/register',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': 'YOUR_MASTER_ADMIN_KEY'
      },
      body: JSON.stringify({
        name: 'SunMedX Colab',
        email: 'krishnadigitalai@gmail.com',
        plan: 'enterprise',
        domain: 'colab.sunmedx.com',
        senderName: 'SunMedX Colab',
        senderEmail: 'noreply@sunmedx.com'
      })
    }
  );
  const data = await response.json();
  console.log('✅ Tenant registered!');
  console.log('API Key:', data.tenant.apiKey);
  console.log('Save this key in your Colab app!');
  return data;
}

// Register SunMedX Academy as Tenant #2
async function registerSunMedXAcademy() {
  const response = await fetch(
    'https://connect.sunmedx.com/api/tenant/register',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': 'YOUR_MASTER_ADMIN_KEY'
      },
      body: JSON.stringify({
        name: 'SunMedX Academy',
        email: 'krishnadigitalai@gmail.com',
        plan: 'enterprise',
        domain: 'academy.sunmedx.com',
        senderName: 'SunMedX Academy',
        senderEmail: 'academy@sunmedx.com'
      })
    }
  );
  const data = await response.json();
  console.log('✅ Academy registered!');
  console.log('API Key:', data.tenant.apiKey);
  return data;
}
```

---

## FILE 3: test-requests.http
## Test all endpoints (use VS Code REST Client)

```http
### Health Check
GET https://connect.sunmedx.com/api/health

### Send WhatsApp
POST https://connect.sunmedx.com/api/send/whatsapp
Content-Type: application/json
X-API-Key: YOUR_TENANT_API_KEY

{
  "to": "+919876543210",
  "message": "🔬 Test from SunMedX Connect!\n⊕ Colab platform alert working perfectly."
}

### Send SMS
POST https://connect.sunmedx.com/api/send/sms
Content-Type: application/json
X-API-Key: YOUR_TENANT_API_KEY

{
  "to": "+919876543210",
  "message": "SunMedX Colab: New hypothesis on your Colab. Login to review."
}

### Send Email
POST https://connect.sunmedx.com/api/send/email
Content-Type: application/json
X-API-Key: YOUR_TENANT_API_KEY

{
  "to": "krishnadigitalai@gmail.com",
  "toName": "KD AI",
  "subject": "Test from SunMedX Connect",
  "message": "SunMedX Connect email channel is working!",
  "html": "<h2>✅ SunMedX Connect</h2><p>Email channel working!</p>"
}

### Bulk Send
POST https://connect.sunmedx.com/api/send/bulk
Content-Type: application/json
X-API-Key: YOUR_TENANT_API_KEY

{
  "channel": "whatsapp",
  "message": "🎓 New course available on SunMedX Academy!",
  "recipients": [
    "+919876543210",
    "+918765432109"
  ]
}

### Check Usage
GET https://connect.sunmedx.com/api/usage
X-API-Key: YOUR_TENANT_API_KEY

### Get Logs
GET https://connect.sunmedx.com/api/logs?limit=10
X-API-Key: YOUR_TENANT_API_KEY

### Register New Tenant (Admin only)
POST https://connect.sunmedx.com/api/tenant/register
Content-Type: application/json
X-API-Key: YOUR_MASTER_ADMIN_KEY

{
  "name": "Apollo Hospital Mumbai",
  "email": "it@apollomumbai.com",
  "plan": "growth",
  "domain": "apollomumbai.com",
  "senderName": "Apollo Mumbai",
  "senderEmail": "alerts@apollomumbai.com"
}
```

---

## DEPLOYMENT STEPS (include in output as comments)

```
# Step 1: Install Wrangler CLI
npm install -g wrangler

# Step 2: Login to Cloudflare
wrangler login

# Step 3: Create KV namespaces
wrangler kv:namespace create "TENANTS"
wrangler kv:namespace create "RATE_LIMITS"
# Copy the IDs into wrangler.toml

# Step 4: Set secrets
wrangler secret put TWILIO_ACCOUNT_SID
wrangler secret put TWILIO_AUTH_TOKEN
wrangler secret put TWILIO_WHATSAPP_NUMBER
wrangler secret put TWILIO_SMS_NUMBER
wrangler secret put BREVO_API_KEY
wrangler secret put FIREBASE_API_KEY
wrangler secret put MASTER_ADMIN_KEY

# Step 5: Deploy
wrangler deploy

# Step 6: Add custom domain in Cloudflare Dashboard
# Workers & Pages → sunmedx-connect → Custom Domains
# Add: connect.sunmedx.com

# Step 7: Register first tenants
# Run tenant-setup.js in browser console

# Step 8: Test with test-requests.http
```

---

## OUTPUT

Output these 4 files completely:
1. /* ===== worker.js ===== */
2. /* ===== wrangler.toml ===== */
3. /* ===== tenant-setup.js ===== */
4. /* ===== test-requests.http ===== */

No truncation. Every function complete.
Production ready. Comments throughout.

## PROMPT END
