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

function cleanSecret(val) {
  if (typeof val !== 'string') return '';
  let trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function resolveEnvBrevoSender(env) {
  const primary = cleanSecret(env.BREVO_EMAIL_SENDER);
  const secondary = cleanSecret(env.BREVO_SENDER_EMAIL);
  if (primary && primary.toLowerCase() !== 'noreply@sunmedx.com') return primary;
  if (secondary && secondary.toLowerCase() !== 'noreply@sunmedx.com') return secondary;
  return primary || secondary;
}

function getMissingVars(env) {
  const sid = cleanSecret(env.TWILIO_ACCOUNT_SID);
  const token = cleanSecret(env.TWILIO_AUTH_TOKEN);
  const waNum = cleanSecret(env.TWILIO_WHATSAPP_NUMBER);
  const smsNum = cleanSecret(env.TWILIO_SMS_NUMBER);
  const brevoKey = cleanSecret(env.BREVO_API_KEY);
  const brevoSender = resolveEnvBrevoSender(env);

  const waMissing = [];
  if (!sid) waMissing.push('TWILIO_ACCOUNT_SID');
  if (!token) waMissing.push('TWILIO_AUTH_TOKEN');
  if (!waNum) waMissing.push('TWILIO_WHATSAPP_NUMBER');

  const smsMissing = [];
  if (!sid) smsMissing.push('TWILIO_ACCOUNT_SID');
  if (!token) smsMissing.push('TWILIO_AUTH_TOKEN');
  if (!smsNum) smsMissing.push('TWILIO_SMS_NUMBER');

  const emailMissing = [];
  if (!brevoKey) emailMissing.push('BREVO_API_KEY');

  return {
    whatsapp: { provider: 'twilio', configured: waMissing.length === 0, missing: waMissing },
    sms: { provider: 'twilio', configured: smsMissing.length === 0, missing: smsMissing },
    email: {
      provider: 'brevo',
      configured: emailMissing.length === 0,
      missing: emailMissing,
      senderConfigured: Boolean(brevoSender),
      senderEmail: brevoSender || undefined,
    },
  };
}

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
        const providers = getMissingVars(env);
        return json({
          status: 'operational',
          platform: cleanSecret(env.PLATFORM_NAME) || 'SunMedX Connect',
          version: '1.0.0',
          channels: ['whatsapp', 'sms', 'email'],
          providers,
          infrastructure: {
            firebaseProjectId: cleanSecret(env.FIREBASE_PROJECT_ID) || firebaseConfig.projectId,
            firestoreDatabaseId: cleanSecret(env.FIREBASE_DATABASE_ID) || firebaseConfig.firestoreDatabaseId,
            cloudflareTarget: 'worker-with-assets',
          },
          environment: cleanSecret(env.ENVIRONMENT) || 'production',
          timestamp: new Date().toISOString(),
        });
      }

      // ==========================================
      // AUTHENTICATE REQUESTS (X-API-Key or Bearer)
      // ==========================================
      const rawAuth = request.headers.get('Authorization') || '';
      const bearerToken = rawAuth.toLowerCase().startsWith('bearer ') ? rawAuth.slice(7).trim() : '';
      const apiKey = cleanSecret(request.headers.get('X-API-Key')) || bearerToken;

      if (!apiKey) {
        return json({ error: 'Unauthorized', message: 'X-API-Key or Bearer token required' }, 401);
      }

      let tenant = null;
      let firebaseIdToken = '';
      const masterKey = cleanSecret(env.MASTER_ADMIN_KEY);

      if (masterKey && constantTimeEqual(apiKey, masterKey)) {
        tenant = {
          id: 'sunmedx_admin',
          name: 'SunMedX Admin',
          plan: 'enterprise',
          isAdmin: true,
          senderName: cleanSecret(env.BREVO_SENDER_NAME) || 'SunMedX Connect',
          senderEmail: resolveEnvBrevoSender(env) || 'noreply@sunmedx.com',
          limits: PLAN_LIMITS.enterprise,
          settings: { addFooter: false },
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
        const verification = await verifyFirebaseToken(env, apiKey);
        if (!verification.user) {
          return json(
            {
              error: verification.reason || 'Invalid or expired session token',
            },
            401
          );
        }
        firebaseIdToken = apiKey;
        const fbUser = verification.user;
        const isAdmin = fbUser.email.toLowerCase() === 'gml87518@gmail.com';
        tenant = {
          id: isAdmin ? 'sunmedx_admin' : fbUser.uid,
          name: fbUser.name || fbUser.email,
          plan: isAdmin ? 'enterprise' : 'starter',
          isAdmin,
          senderName: cleanSecret(env.BREVO_SENDER_NAME) || 'SunMedX Connect',
          senderEmail: resolveEnvBrevoSender(env) || fbUser.email,
          limits: isAdmin ? PLAN_LIMITS.enterprise : PLAN_LIMITS.starter,
          settings: { addFooter: false },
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

        if (!['whatsapp', 'sms', 'email'].includes(channel)) {
          return json({ error: `Unsupported channel: ${channel}` }, 400);
        }

        if (!body.to || typeof body.to !== 'string' || !body.to.trim()) {
          return json({ error: '"to" field required' }, 400);
        }

        if (!body.templateId && !body.contentSid && (typeof body.message !== 'string' || !body.message.trim())) {
          return json({ error: '"message" field required' }, 400);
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
          const providerResult = await dispatchMessage(env, tenant, channel, {
            ...body,
            to: body.to.trim(),
          });

          usage[channel] = (usage[channel] || 0) + 1;
          await env.RATE_LIMITS?.put(usageKey, JSON.stringify(usage), {
            expirationTtl: 60 * 60 * 24 * 35,
          });

          if (firebaseIdToken && body.tenantId) {
            ctx.waitUntil(
              logToFirebase(env, firebaseIdToken, msgId, {
                messageId: msgId,
                tenantId: body.tenantId,
                tenantName: tenant.name,
                ownerUid: tenant.id,
                channel,
                to: body.to.trim(),
                status: 'sent',
                provider: channel === 'email' ? 'brevo' : 'twilio',
                providerMessageId: providerResult.providerMessageId || '',
                createdAt: new Date().toISOString(),
              })
            );
          }

          return json({
            success: true,
            messageId: msgId,
            channel,
            to: body.to.trim(),
            status: 'sent',
            provider: channel === 'email' ? 'brevo' : 'twilio',
            providerMessageId: providerResult.providerMessageId || '',
            providerStatus: providerResult.providerStatus || undefined,
            senderEmailUsed: providerResult.senderEmailUsed || undefined,
            timestamp: new Date().toISOString(),
          });
        } catch (error) {
          const errMessage = error instanceof Error ? error.message : 'Provider dispatch error';
          if (firebaseIdToken && body.tenantId) {
            ctx.waitUntil(
              logToFirebase(env, firebaseIdToken, msgId, {
                messageId: msgId,
                tenantId: body.tenantId,
                tenantName: tenant.name,
                ownerUid: tenant.id,
                channel,
                to: body.to.trim(),
                status: 'failed',
                provider: channel === 'email' ? 'brevo' : 'twilio',
                error: errMessage,
                createdAt: new Date().toISOString(),
              })
            );
          }
          const status = error && typeof error === 'object' && 'statusCode' in error ? Number(error.statusCode) || 500 : 500;
          return json({ success: false, messageId: msgId, error: errMessage }, status);
        }
      }

      // BULK SEND
      if (path === '/api/send/bulk' && request.method === 'POST') {
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ error: 'Invalid JSON body' }, 400);
        }

        const {
          recipients,
          channel = 'whatsapp',
          message,
          subject,
          templateId,
          templateParams,
          senderName,
          senderEmail,
          senderEmailOverride,
          replyTo,
          addFooter,
        } = body;

        if (!['whatsapp', 'sms', 'email'].includes(channel)) {
          return json({ error: `Unsupported channel: ${channel}` }, 400);
        }
        if (!Array.isArray(recipients) || recipients.length === 0) {
          return json({ error: 'recipients array required' }, 400);
        }
        if (recipients.length > 50) {
          return json({ error: 'Max 50 recipients per bulk request' }, 400);
        }
        if (!templateId && (typeof message !== 'string' || !message.trim())) {
          return json({ error: 'message is required' }, 400);
        }

        const month = new Date().toISOString().slice(0, 7);
        const usageKey = `usage:${tenant.id}:${month}`;
        const usage = (await env.RATE_LIMITS?.get(usageKey, { type: 'json' })) || {
          whatsapp: 0,
          sms: 0,
          email: 0,
        };

        const results = [];
        for (const entry of recipients) {
          const to = String(typeof entry === 'string' ? entry : entry.to || '').trim();
          const params = typeof entry === 'object' ? entry.params : templateParams;
          if (!to) {
            results.push({ to: '', status: 'failed', error: 'Empty recipient' });
            continue;
          }
          try {
            const providerResult = await dispatchMessage(env, tenant, channel, {
              to,
              message,
              subject,
              templateId,
              templateParams: params,
              senderName,
              senderEmail,
              senderEmailOverride,
              replyTo,
              addFooter,
            });
            usage[channel] = (usage[channel] || 0) + 1;
            results.push({
              to,
              status: 'sent',
              messageId: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
              providerMessageId: providerResult.providerMessageId || '',
            });
          } catch (e) {
            results.push({ to, status: 'failed', error: e instanceof Error ? e.message : 'Failed' });
          }
          await new Promise((r) => setTimeout(r, 150));
        }

        await env.RATE_LIMITS?.put(usageKey, JSON.stringify(usage), {
          expirationTtl: 60 * 60 * 24 * 35,
        });

        const sent = results.filter((r) => r.status === 'sent').length;
        const failed = results.filter((r) => r.status === 'failed').length;
        return json({
          success: sent > 0,
          total: recipients.length,
          sent,
          failed,
          results,
        });
      }

      // STATUS (Real Twilio Lookup when SID provided)
      if (path.startsWith('/api/status/') && request.method === 'GET') {
        const messageId = path.split('/')[3] || '';
        const sidParam = url.searchParams.get('providerMessageId') || (messageId.startsWith('SM') || messageId.startsWith('MM') ? messageId : '');

        if (sidParam && (sidParam.startsWith('SM') || sidParam.startsWith('MM'))) {
          const accountSid = cleanSecret(env.TWILIO_ACCOUNT_SID);
          const authToken = cleanSecret(env.TWILIO_AUTH_TOKEN);
          if (accountSid && authToken) {
            const twilioRes = await fetch(
              `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages/${encodeURIComponent(sidParam)}.json`,
              {
                headers: {
                  Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
                },
              }
            );
            const data = await parseProviderJson(twilioRes);
            if (twilioRes.ok) {
              const rawStatus = String(data.status || 'queued');
              const isFailed = rawStatus === 'failed' || rawStatus === 'undelivered';
              const errorCode = data.error_code ? String(data.error_code) : undefined;
              const errorMessage = data.error_message ? String(data.error_message) : undefined;
              const waNumber = cleanSecret(env.TWILIO_WHATSAPP_NUMBER) || '+14155238886';
              return json({
                messageId,
                providerMessageId: sidParam,
                status: isFailed ? 'failed' : rawStatus === 'delivered' || rawStatus === 'read' ? 'delivered' : 'sent',
                providerStatus: rawStatus,
                errorCode,
                error: describeTwilioError(errorCode, errorMessage, waNumber),
              });
            }
          }
        }

        return json({
          messageId,
          status: 'sent',
          note: 'Pass ?providerMessageId=SM... to inspect live Twilio carrier delivery status.',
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
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ error: 'Invalid JSON body' }, 400);
        }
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
        let body;
        try {
          body = await request.json();
        } catch {
          return json({ error: 'Invalid JSON body' }, 400);
        }
        const { tenantId } = body;
        const tenantData = (await env.TENANTS?.get(`id:${tenantId}`, { type: 'json' })) || {
          id: tenantId,
          name: body.name || tenantId,
          email: body.email || 'ops@sunmedx.com',
          plan: body.plan || 'starter',
          senderName: body.senderName || body.name || 'SunMedX Connect',
          senderEmail: body.senderEmail || body.email || 'noreply@sunmedx.com',
          status: 'active',
          limits: PLAN_LIMITS[body.plan] || PLAN_LIMITS.starter,
          settings: { addFooter: true },
        };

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
      return json(
        { error: 'Internal Worker Error', message: err instanceof Error ? err.message : 'Unexpected error' },
        500
      );
    }
  },
};

function describeTwilioError(errorCode, errorMessage, waNumber) {
  if (errorCode === '63015') {
    return `Twilio WhatsApp Sandbox opt-in required (63015): Recipient must send your sandbox "join <keyword>" message on WhatsApp to ${waNumber} before receiving sandbox messages.`;
  }
  if (errorCode === '63016') {
    return 'Outside 24-hour WhatsApp session window (63016): Send an approved WhatsApp ContentSid template or have the recipient reply first.';
  }
  if (errorCode === '63007') {
    return `Twilio WhatsApp sender not found (63007): Verify ${waNumber} is activated in Twilio Messaging -> Try it out -> Send a WhatsApp message.`;
  }
  return errorMessage || (errorCode ? `Twilio error ${errorCode}` : undefined);
}

function createHttpError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizePhone(raw) {
  const trimmed = String(raw || '').trim();
  let digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    throw createHttpError('Invalid phone number. Include country code, e.g. +919876543210.', 400);
  }
  if (digits.length === 10 && !trimmed.startsWith('+')) {
    digits = `91${digits}`;
  }
  return `+${digits}`;
}

function normalizeTwilioFrom(raw, isWhatsapp) {
  const cleaned = cleanSecret(raw);
  if (!cleaned) return '';
  if (isWhatsapp) {
    const withoutPrefix = cleaned.replace(/^whatsapp:/i, '').trim();
    const digits = withoutPrefix.replace(/[\s()-]/g, '');
    const withPlus = digits.startsWith('+') ? digits : `+${digits.replace(/^\+/, '')}`;
    return `whatsapp:${withPlus}`;
  }
  // Support alphanumeric Sender ID for SMS if letters exist
  if (/[a-zA-Z]/.test(cleaned)) return cleaned;
  const digits = cleaned.replace(/[\s()-]/g, '');
  return digits.startsWith('+') ? digits : `+${digits.replace(/^\+/, '')}`;
}

async function parseProviderJson(res) {
  const raw = await res.text();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { message: raw.slice(0, 300) };
  }
}

async function dispatchMessage(env, tenant, channel, body) {
  let msgBody = typeof body.message === 'string' ? body.message.trim() : '';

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

  if (!msgBody && !(channel === 'whatsapp' && body.contentSid)) {
    throw createHttpError('Message body cannot be empty.', 400);
  }

  const resolvedSenderName =
    cleanSecret(body.senderName) || cleanSecret(env.BREVO_SENDER_NAME) || tenant.senderName || 'SunMedX Connect';

  if (channel === 'whatsapp' || channel === 'sms') {
    const accountSid = cleanSecret(env.TWILIO_ACCOUNT_SID);
    const authToken = cleanSecret(env.TWILIO_AUTH_TOKEN);
    if (!accountSid || !authToken) {
      throw createHttpError('Twilio credentials (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN) not configured.', 503);
    }

    const from =
      channel === 'whatsapp'
        ? normalizeTwilioFrom(env.TWILIO_WHATSAPP_NUMBER, true)
        : normalizeTwilioFrom(env.TWILIO_SMS_NUMBER, false);

    if (!from) {
      throw createHttpError(
        channel === 'whatsapp'
          ? 'TWILIO_WHATSAPP_NUMBER is not configured in Worker secrets.'
          : 'TWILIO_SMS_NUMBER is not configured in Worker secrets.',
        503
      );
    }

    const normalizedTo = normalizePhone(body.to);
    const toFormatted = channel === 'whatsapp' ? `whatsapp:${normalizedTo}` : normalizedTo;

    if (channel === 'whatsapp' && body.addFooter === true) {
      msgBody += `\n\n_Sent via ${resolvedSenderName} · SunMedX Connect_`;
    }
    if (channel === 'sms' && msgBody.length > 160) {
      msgBody = `${msgBody.substring(0, 157)}...`;
    }

    const formData = new URLSearchParams({ From: from, To: toFormatted });
    if (channel === 'whatsapp' && body.contentSid) {
      formData.append('ContentSid', String(body.contentSid).trim());
      if (body.contentVariables) {
        formData.append(
          'ContentVariables',
          typeof body.contentVariables === 'string'
            ? body.contentVariables
            : JSON.stringify(body.contentVariables)
        );
      }
    } else {
      formData.append('Body', msgBody);
    }

    if (channel === 'whatsapp' && body.mediaUrl) {
      if (!isSafeHttpsUrl(body.mediaUrl)) {
        throw createHttpError('mediaUrl must be a public HTTPS URL', 400);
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

    const result = await parseProviderJson(twilioRes);
    if (!twilioRes.ok || result.status === 'failed' || result.status === 'undelivered' || result.error_code) {
      const codeStr = result.error_code || result.code ? ` [Code ${result.error_code || result.code}]` : '';
      throw createHttpError(
        `${result.error_message || result.message || `Twilio ${channel.toUpperCase()} error (HTTP ${twilioRes.status})`}${codeStr}`,
        twilioRes.status >= 400 && twilioRes.status < 500 ? 400 : 502
      );
    }
    return { providerMessageId: result.sid || '', providerStatus: result.status || 'queued' };
  }

  if (channel === 'email') {
    if (!body.to.includes('@')) {
      throw createHttpError('Valid recipient email address required', 400);
    }
    const brevoKey = cleanSecret(env.BREVO_API_KEY);
    if (!brevoKey) {
      throw createHttpError('BREVO_API_KEY is not configured in Worker secrets.', 503);
    }

    const envSender = resolveEnvBrevoSender(env);
    const bodySender = cleanSecret(body.senderEmail);
    const tenantSender = cleanSecret(tenant.senderEmail);
    const resolvedSenderEmail =
      cleanSecret(body.senderEmailOverride) ||
      envSender ||
      (bodySender && bodySender.toLowerCase() !== 'noreply@sunmedx.com' ? bodySender : '') ||
      (tenantSender && tenantSender.toLowerCase() !== 'noreply@sunmedx.com' ? tenantSender : '') ||
      bodySender ||
      tenantSender ||
      'noreply@sunmedx.com';

    const safeTitle = escapeHtml(resolvedSenderName);
    const safeBody = escapeHtml(msgBody).replace(/\n/g, '<br/>');

    const toRecipient = { email: body.to.trim() };
    if (typeof body.toName === 'string' && body.toName.trim()) {
      toRecipient.name = body.toName.trim();
    }

    const payload = {
      sender: {
        name: resolvedSenderName,
        email: resolvedSenderEmail,
      },
      to: [toRecipient],
      subject: (typeof body.subject === 'string' && body.subject.trim()) || 'Notification from SunMedX Connect',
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
    };

    if (typeof body.replyTo === 'string' && body.replyTo.trim()) {
      payload.replyTo = { email: body.replyTo.trim() };
    }

    const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    const result = await parseProviderJson(brevoRes);
    if (!brevoRes.ok) {
      const codeStr = result.code ? ` [${result.code}]` : '';
      throw createHttpError(
        `${result.message || `Brevo API error (HTTP ${brevoRes.status})`}${codeStr} (Sender: ${resolvedSenderEmail})`,
        brevoRes.status >= 400 && brevoRes.status < 500 ? 400 : 502
      );
    }
    return {
      providerMessageId: result.messageId || '',
      providerStatus: 'sent',
      senderEmailUsed: resolvedSenderEmail,
    };
  }

  throw createHttpError(`Unsupported channel: ${channel}`, 400);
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

async function logToFirebase(env, idToken, docId, data) {
  const apiKey = cleanSecret(env.FIREBASE_WEB_API_KEY) || firebaseConfig.apiKey;
  const projectId = cleanSecret(env.FIREBASE_PROJECT_ID) || firebaseConfig.projectId;
  if (!apiKey || !projectId || !idToken) return;
  const dbId = cleanSecret(env.FIREBASE_DATABASE_ID) || firebaseConfig.firestoreDatabaseId || '(default)';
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
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ fields }),
      }
    );
  } catch (e) {
    console.error('Firebase REST log error:', e);
  }
}

async function lookupFirebaseUser(apiKey, idToken) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  const data = await parseProviderJson(res);
  return { ok: res.ok, status: res.status, data };
}

async function verifyFirebaseToken(env, idToken) {
  const customKey = cleanSecret(env.FIREBASE_WEB_API_KEY);
  const fallbackKey = firebaseConfig.apiKey;

  try {
    let resp = await lookupFirebaseUser(customKey || fallbackKey, idToken);
    if (!resp.ok && customKey && fallbackKey && customKey !== fallbackKey) {
      resp = await lookupFirebaseUser(fallbackKey, idToken);
    }

    if (!resp.ok) {
      const apiErr = resp.data?.error?.message || 'Invalid or expired Firebase session token';
      return { user: null, reason: `Auth failed (${apiErr})` };
    }

    const user = resp.data?.users?.[0];
    if (!user?.localId || !user?.email) {
      return { user: null, reason: 'Firebase user record missing UID or email' };
    }
    if (!user.emailVerified) {
      return { user: null, reason: 'Signed-in Google email is not verified' };
    }
    return { user: { uid: user.localId, email: user.email, name: user.displayName }, reason: null };
  } catch {
    return { user: null, reason: 'Unable to verify Firebase session token' };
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
