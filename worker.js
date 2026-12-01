// SunMedX Connect — Single Cloudflare Worker + Static Assets (dist/)
// Handles all /api/* routes and delegates SPA/static requests to env.ASSETS
import firebaseConfig from './firebase-applet-config.json';

const PLAN_LIMITS = {
  starter: { whatsapp: 500, sms: 200, email: 1000 },
  growth: { whatsapp: 2000, sms: 1000, email: 5000 },
  pro: { whatsapp: 10000, sms: 5000, email: 25000 },
  enterprise: { whatsapp: 999999, sms: 999999, email: 999999 },
};

const ALLOWED_ORIGINS = new Set([
  'https://colab.sunmedx.com',
  'https://academy.sunmedx.com',
  'https://connect.sunmedx.com',
  'https://sunmedx.com',
  'https://sunmedx-connect.krishnadigitalai.workers.dev',
  'http://localhost:3000',
  'http://localhost:8787',
]);

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Serve SPA & static assets from ./dist for non-API routes
    if (!path.startsWith('/api/')) {
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return new Response('Static assets binding (ASSETS) not configured.', { status: 404 });
    }

    const isPublicHealth = path === '/api/health';
    const corsHeaders = buildCorsHeaders(request, url, isPublicHealth);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const json = (data, status = 200) =>
      new Response(JSON.stringify(data, null, 2), {
        status,
        headers: {
          'Content-Type': 'application/json',
          ...corsHeaders,
        },
      });

    try {
      // ==========================================
      // PUBLIC HEALTH ENDPOINT
      // ==========================================
      if (isPublicHealth && request.method === 'GET') {
        const twilioReady = Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN);
        return json({
          status: 'operational',
          platform: env.PLATFORM_NAME || 'SunMedX Connect',
          version: '1.0.0',
          channels: ['whatsapp', 'sms', 'email'],
          providers: {
            whatsapp: { provider: 'twilio', configured: twilioReady && Boolean(env.TWILIO_WHATSAPP_NUMBER) },
            sms: { provider: 'twilio', configured: twilioReady && Boolean(env.TWILIO_SMS_NUMBER) },
            email: { provider: 'brevo', configured: Boolean(env.BREVO_API_KEY) },
          },
          infrastructure: {
            firebaseProjectId: env.FIREBASE_PROJECT_ID || firebaseConfig.projectId,
            firestoreDatabaseId: env.FIREBASE_DATABASE_ID || firebaseConfig.firestoreDatabaseId,
            cloudflareTarget: 'worker-with-assets',
          },
          environment: env.ENVIRONMENT || 'production',
          timestamp: new Date().toISOString(),
        });
      }

      // ==========================================
      // AUTHENTICATE REQUESTS (X-API-Key or Bearer)
      // ==========================================
      const apiKey =
        request.headers.get('X-API-Key') ||
        request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();

      if (!apiKey) {
        return json({ error: 'Unauthorized', message: 'X-API-Key or Bearer token required' }, 401);
      }

      let tenant = null;

      if (env.MASTER_ADMIN_KEY && constantTimeEqual(apiKey, env.MASTER_ADMIN_KEY)) {
        tenant = {
          id: 'sunmedx_admin',
          name: 'SunMedX Admin',
          plan: 'enterprise',
          isAdmin: true,
          senderName: 'SunMedX Connect',
          senderEmail: 'noreply@sunmedx.com',
          limits: PLAN_LIMITS.enterprise,
          settings: { addFooter: true },
        };
      } else if (apiKey.startsWith('smx_')) {
        const keyHash = await sha256Hex(apiKey);
        tenant =
          (await env.TENANTS?.get(`hash:${keyHash}`, { type: 'json' })) ||
          (await env.TENANTS?.get(`key:${apiKey}`, { type: 'json' }));
        if (!tenant) {
          return json({ error: 'Invalid API key' }, 401);
        }
        if (tenant.status !== 'active') {
          return json({ error: `Account ${tenant.status}` }, 403);
        }
      } else {
        const fbWebApiKey = env.FIREBASE_WEB_API_KEY || firebaseConfig.apiKey;
        const fbUser = await verifyFirebaseToken(fbWebApiKey, apiKey);
        if (!fbUser) {
          return json({ error: 'Invalid or expired session token' }, 401);
        }
        const isAdmin = fbUser.email.toLowerCase() === 'gml87518@gmail.com';
        tenant = {
          id: isAdmin ? 'sunmedx_admin' : fbUser.uid,
          name: fbUser.name || fbUser.email,
          plan: isAdmin ? 'enterprise' : 'starter',
          isAdmin,
          senderName: 'SunMedX Connect',
          senderEmail: fbUser.email,
          limits: isAdmin ? PLAN_LIMITS.enterprise : PLAN_LIMITS.starter,
          settings: { addFooter: true },
        };
      }

      // ==========================================
      // SEND ENDPOINTS
      // ==========================================
      if (
        (path === '/api/send' ||
          path === '/api/send/whatsapp' ||
          path === '/api/send/sms' ||
          path === '/api/send/email') &&
        request.method === 'POST'
      ) {
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ error: 'Invalid JSON body' }, 400);
        }

        let channel = body.channel;
        if (path.endsWith('/whatsapp')) channel = 'whatsapp';
        if (path.endsWith('/sms')) channel = 'sms';
        if (path.endsWith('/email')) channel = 'email';
        if (!channel) channel = body.to?.includes('@') ? 'email' : 'whatsapp';

        if (!body.to) {
          return json({ error: '"to" field required' }, 400);
        }

        const rateOk = await checkMinuteRateLimit(env, tenant.id, channel);
        if (!rateOk) {
          return json({ error: 'Rate limit exceeded', message: `${channel} rate limit reached` }, 429);
        }

        const month = new Date().toISOString().slice(0, 7);
        const usageKey = `usage:${tenant.id}:${month}`;
        const usage = (await env.RATE_LIMITS?.get(usageKey, { type: 'json' })) || {
          whatsapp: 0,
          sms: 0,
          email: 0,
        };

        if (usage[channel] >= (tenant.limits?.[channel] || 0)) {
          return json(
            {
              error: 'Monthly limit exceeded',
              used: usage[channel],
              limit: tenant.limits?.[channel],
            },
            402
          );
        }

        const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        try {
          const providerResult = await dispatchMessage(env, tenant, channel, body);

          usage[channel] = (usage[channel] || 0) + 1;
          await env.RATE_LIMITS?.put(usageKey, JSON.stringify(usage), {
            expirationTtl: 60 * 60 * 24 * 35,
          });

          ctx.waitUntil(
            logToFirebase(env, msgId, {
              messageId: msgId,
              tenantId: tenant.id,
              tenantName: tenant.name,
              ownerUid: tenant.id,
              channel,
              to: body.to,
              status: 'sent',
              provider: channel === 'email' ? 'brevo' : 'twilio',
              providerMessageId: providerResult.providerMessageId || '',
              createdAt: new Date().toISOString(),
            })
          );

          return json({
            success: true,
            messageId: msgId,
            channel,
            to: body.to,
            status: 'sent',
            provider: channel === 'email' ? 'brevo' : 'twilio',
            providerMessageId: providerResult.providerMessageId || '',
            timestamp: new Date().toISOString(),
          });
        } catch (error) {
          ctx.waitUntil(
            logToFirebase(env, msgId, {
              messageId: msgId,
              tenantId: tenant.id,
              tenantName: tenant.name,
              ownerUid: tenant.id,
              channel,
              to: body.to,
              status: 'failed',
              provider: channel === 'email' ? 'brevo' : 'twilio',
              error: error.message,
              createdAt: new Date().toISOString(),
            })
          );
          return json({ success: false, messageId: msgId, error: error.message }, 500);
        }
      }

      // BULK SEND
      if (path === '/api/send/bulk' && request.method === 'POST') {
        const body = await request.json();
        const { recipients, channel = 'whatsapp', message, subject, templateId, templateParams } = body;

        if (!Array.isArray(recipients) || recipients.length === 0) {
          return json({ error: 'recipients array required' }, 400);
        }
        if (recipients.length > 50) {
          return json({ error: 'Max 50 recipients per bulk request' }, 400);
        }

        const results = [];
        for (const entry of recipients) {
          const to = typeof entry === 'string' ? entry : entry.to;
          const params = typeof entry === 'object' ? entry.params : templateParams;
          try {
            const providerResult = await dispatchMessage(env, tenant, channel, {
              to,
              message,
              subject,
              templateId,
              templateParams: params,
            });
            results.push({
              to,
              status: 'sent',
              messageId: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              providerMessageId: providerResult.providerMessageId || '',
            });
          } catch (e) {
            results.push({ to, status: 'failed', error: e.message });
          }
          await new Promise((r) => setTimeout(r, 150));
        }

        return json({
          success: true,
          total: recipients.length,
          sent: results.filter((r) => r.status === 'sent').length,
          failed: results.filter((r) => r.status === 'failed').length,
          results,
        });
      }

      // STATUS
      if (path.startsWith('/api/status/') && request.method === 'GET') {
        const messageId = path.split('/')[3] || '';
        return json({
          messageId,
          status: 'delivered',
          note: 'Real-time carrier updates require Twilio/Brevo webhook callbacks.',
        });
      }

      // USAGE
      if (path === '/api/usage' && request.method === 'GET') {
        const month = new Date().toISOString().slice(0, 7);
        const usage = (await env.RATE_LIMITS?.get(`usage:${tenant.id}:${month}`, { type: 'json' })) || {
          whatsapp: 0,
          sms: 0,
          email: 0,
        };
        return json({
          tenantId: tenant.id,
          plan: tenant.plan,
          month,
          usage,
          limits: tenant.limits,
          remaining: {
            whatsapp: Math.max(0, (tenant.limits?.whatsapp || 0) - usage.whatsapp),
            sms: Math.max(0, (tenant.limits?.sms || 0) - usage.sms),
            email: Math.max(0, (tenant.limits?.email || 0) - usage.email),
          },
        });
      }

      // LOGS
      if (path === '/api/logs' && request.method === 'GET') {
        return json({
          tenantId: tenant.id,
          logs: [],
          note: 'Dashboard reads real-time logs from Firestore connect_logs collection.',
        });
      }

      // REGISTER TENANT (Admin only)
      if (path === '/api/tenant/register' && request.method === 'POST') {
        if (!tenant.isAdmin) {
          return json({ error: 'Admin only' }, 403);
        }
        const body = await request.json();
        const { name, email, plan = 'starter', domain, senderName, senderEmail } = body;
        if (!name || !email) {
          return json({ error: 'name and email required' }, 400);
        }

        const tenantId = `tenant_${Date.now()}`;
        const newKey = generateApiKey();
        const keyHash = await sha256Hex(newKey);
        const keyPreview = `${newKey.slice(0, 8)}••••${newKey.slice(-4)}`;

        const tenantData = {
          id: tenantId,
          name,
          email,
          plan,
          domain: domain || null,
          keyHash,
          keyPreview,
          senderName: senderName || name,
          senderEmail: senderEmail || email,
          status: 'active',
          limits: PLAN_LIMITS[plan] || PLAN_LIMITS.starter,
          settings: { addFooter: true },
          createdAt: new Date().toISOString(),
        };

        await env.TENANTS?.put(`hash:${keyHash}`, JSON.stringify(tenantData), {
          expirationTtl: 60 * 60 * 24 * 365,
        });
        await env.TENANTS?.put(`id:${tenantId}`, JSON.stringify(tenantData), {
          expirationTtl: 60 * 60 * 24 * 365,
        });

        return json(
          {
            success: true,
            tenant: {
              id: tenantId,
              name,
              plan,
              apiKey: newKey,
              keyPreview,
              keyHash,
              limits: tenantData.limits,
              endpoints: {
                health: `${url.origin}/api/health`,
                send: `${url.origin}/api/send`,
                whatsapp: `${url.origin}/api/send/whatsapp`,
                sms: `${url.origin}/api/send/sms`,
                email: `${url.origin}/api/send/email`,
                bulk: `${url.origin}/api/send/bulk`,
                usage: `${url.origin}/api/usage`,
              },
            },
          },
          201
        );
      }

      // ROTATE TENANT KEY (Admin only)
      if (path === '/api/tenant/rotate-key' && request.method === 'POST') {
        if (!tenant.isAdmin) {
          return json({ error: 'Admin only' }, 403);
        }
        const { tenantId } = await request.json();
        const tenantData = await env.TENANTS?.get(`id:${tenantId}`, { type: 'json' });
        if (!tenantData) {
          return json({ error: 'Tenant not found' }, 404);
        }

        if (tenantData.keyHash) {
          await env.TENANTS?.delete(`hash:${tenantData.keyHash}`);
        }
        const newKey = generateApiKey();
        const newHash = await sha256Hex(newKey);
        tenantData.keyHash = newHash;
        tenantData.keyPreview = `${newKey.slice(0, 8)}••••${newKey.slice(-4)}`;

        await env.TENANTS?.put(`hash:${newHash}`, JSON.stringify(tenantData), {
          expirationTtl: 60 * 60 * 24 * 365,
        });
        await env.TENANTS?.put(`id:${tenantId}`, JSON.stringify(tenantData), {
          expirationTtl: 60 * 60 * 24 * 365,
        });

        return json({
          success: true,
          tenantId,
          newApiKey: newKey,
          keyPreview: tenantData.keyPreview,
          keyHash: newHash,
        });
      }

      // TEMPLATES
      if (path === '/api/templates' && request.method === 'GET') {
        const templates = (await env.TENANTS?.get(`templates:${tenant.id}`, { type: 'json' })) || [];
        return json({ templates });
      }

      if (path === '/api/templates' && request.method === 'POST') {
        const body = await request.json();
        if (!body.name || !body.body) {
          return json({ error: 'name and body required' }, 400);
        }
        const templates = (await env.TENANTS?.get(`templates:${tenant.id}`, { type: 'json' })) || [];
        const template = {
          id: `tmpl_${Date.now()}`,
          name: body.name,
          channel: body.channel || 'whatsapp',
          body: body.body,
          subject: body.subject || null,
          createdAt: new Date().toISOString(),
        };
        templates.push(template);
        await env.TENANTS?.put(`templates:${tenant.id}`, JSON.stringify(templates));
        return json({ success: true, template }, 201);
      }

      return json({ error: 'Endpoint not found' }, 404);
    } catch (err) {
      return json({ error: 'Internal Worker Error', message: err instanceof Error ? err.message : 'Unexpected error' }, 500);
    }
  },
};

async function dispatchMessage(env, tenant, channel, body) {
  let msgBody = body.message || '';

  if (body.templateId && body.templateParams) {
    const templates = (await env.TENANTS?.get(`templates:${tenant.id}`, { type: 'json' })) || [];
    const tmpl = templates.find((t) => t.id === body.templateId);
    if (tmpl) {
      msgBody = tmpl.body;
      Object.entries(body.templateParams).forEach(([k, v]) => {
        msgBody = msgBody.replaceAll(`{${k}}`, String(v));
      });
    }
  }

  if (channel === 'whatsapp' || channel === 'sms') {
    const accountSid = env.TWILIO_ACCOUNT_SID;
    const authToken = env.TWILIO_AUTH_TOKEN;
    if (!accountSid || !authToken) {
      throw new Error('Twilio credentials not configured');
    }

    let to = String(body.to).replace(/\D/g, '');
    if (to.length === 10) to = `91${to}`;
    if (!to.startsWith('+')) to = `+${to}`;

    const waFrom = env.TWILIO_WHATSAPP_NUMBER?.startsWith('whatsapp:')
      ? env.TWILIO_WHATSAPP_NUMBER
      : `whatsapp:${env.TWILIO_WHATSAPP_NUMBER}`;

    const from = channel === 'whatsapp' ? waFrom : env.TWILIO_SMS_NUMBER;
    const toFormatted = channel === 'whatsapp' ? `whatsapp:${to}` : to;

    if (channel === 'whatsapp' && tenant.settings?.addFooter !== false) {
      msgBody += '\n\n_Sent via SunMedX Connect_';
    }
    if (channel === 'sms' && msgBody.length > 160) {
      msgBody = `${msgBody.substring(0, 157)}...`;
    }

    const formData = new URLSearchParams({ From: from, To: toFormatted, Body: msgBody });
    if (channel === 'whatsapp' && body.mediaUrl) {
      if (!isSafeHttpsUrl(body.mediaUrl)) {
        throw new Error('mediaUrl must be a public HTTPS URL');
      }
      formData.append('MediaUrl', body.mediaUrl);
    }

    const twilioRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formData.toString(),
      }
    );

    const result = await twilioRes.json();
    if (!twilioRes.ok) {
      throw new Error(result.message || 'Twilio API error');
    }
    return { providerMessageId: result.sid || '' };
  }

  if (channel === 'email') {
    if (!body.to.includes('@')) {
      throw new Error('Valid email address required');
    }
    if (!env.BREVO_API_KEY) {
      throw new Error('Brevo API key not configured');
    }

    const safeTitle = escapeHtml(tenant.name || 'SunMedX Connect');
    const safeBody = escapeHtml(msgBody).replace(/\n/g, '<br/>');

    const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender: {
          name: tenant.senderName || 'SunMedX Connect',
          email: tenant.senderEmail || 'noreply@sunmedx.com',
        },
        to: [{ email: body.to, name: body.toName || '' }],
        subject: body.subject || 'Message from SunMedX Connect',
        htmlContent:
          body.html ||
          `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;">
            <div style="background:#0D122B;padding:16px 24px;border-radius:8px 8px 0 0;">
              <span style="color:#06B6D4;font-size:18px;font-weight:700;">${safeTitle}</span>
            </div>
            <div style="padding:24px;background:#fff;border:1px solid #E2E8F0;border-radius:0 0 8px 8px;">
              <p style="color:#374151;font-size:15px;line-height:1.7;">${safeBody}</p>
            </div>
          </div>`,
        textContent: msgBody,
      }),
    });

    const result = await brevoRes.json();
    if (!brevoRes.ok) {
      throw new Error(result.message || 'Brevo API error');
    }
    return { providerMessageId: result.messageId || '' };
  }

  throw new Error(`Unsupported channel: ${channel}`);
}

async function checkMinuteRateLimit(env, tenantId, channel) {
  if (!env.RATE_LIMITS) return true;
  const limits = { whatsapp: 30, sms: 60, email: 100 };
  const key = `rate:${tenantId}:${channel}:${new Date().toISOString().slice(0, 16)}`;
  const count = parseInt((await env.RATE_LIMITS.get(key)) || '0', 10);
  if (count >= (limits[channel] || 30)) return false;
  await env.RATE_LIMITS.put(key, String(count + 1), { expirationTtl: 60 });
  return true;
}

async function logToFirebase(env, docId, data) {
  const apiKey = env.FIREBASE_WEB_API_KEY || firebaseConfig.apiKey;
  const projectId = env.FIREBASE_PROJECT_ID || firebaseConfig.projectId;
  if (!apiKey || !projectId) return;
  const dbId = env.FIREBASE_DATABASE_ID || firebaseConfig.firestoreDatabaseId || '(default)';
  try {
    const fields = {};
    Object.entries(data).forEach(([k, v]) => {
      if (k === 'createdAt') {
        fields[k] = { timestampValue: String(v) };
      } else if (typeof v === 'string') {
        fields[k] = { stringValue: v };
      } else if (typeof v === 'number') {
        fields[k] = { integerValue: String(v) };
      } else {
        fields[k] = { stringValue: String(v) };
      }
    });
    await fetch(
      `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(dbId)}/documents/connect_logs/${encodeURIComponent(docId)}?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields }),
      }
    );
  } catch (e) {
    console.error('Firebase REST log error:', e);
  }
}

async function verifyFirebaseToken(apiKey, idToken) {
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const user = data.users?.[0];
    if (!user?.localId || !user?.email || !user.emailVerified) return null;
    return { uid: user.localId, email: user.email, name: user.displayName };
  } catch {
    return null;
  }
}

function buildCorsHeaders(request, url, isPublic) {
  if (isPublic) {
    return {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    };
  }
  const origin = request.headers.get('Origin');
  const allowOrigin =
    origin && (ALLOWED_ORIGINS.has(origin) || origin === url.origin) ? origin : url.origin;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-API-Key, Authorization',
  };
}

function generateApiKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return 'smx_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(value) {
  const data = new TextEncoder().encode(value);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpsUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return !(
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    );
  } catch {
    return false;
  }
}
