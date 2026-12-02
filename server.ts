import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const BOOTSTRAPPED_ADMIN_EMAIL = 'gml87518@gmail.com';

interface FirebaseConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId: string;
}

function loadFirebaseConfig(): FirebaseConfig {
  const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(cfgPath, 'utf-8');
  return JSON.parse(raw) as FirebaseConfig;
}

const firebaseConfig = loadFirebaseConfig();

export type ChannelType = 'whatsapp' | 'sms' | 'email';
export type PlanType = 'starter' | 'growth' | 'pro' | 'enterprise';

const PLAN_LIMITS: Record<PlanType, { whatsapp: number; sms: number; email: number }> = {
  starter: { whatsapp: 500, sms: 200, email: 1000 },
  growth: { whatsapp: 2000, sms: 1000, email: 5000 },
  pro: { whatsapp: 10000, sms: 5000, email: 25000 },
  enterprise: { whatsapp: 999999, sms: 999999, email: 999999 },
};

interface AuthIdentity {
  id: string;
  name: string;
  email: string;
  isAdmin: boolean;
  uid?: string;
  senderName: string;
  senderEmail: string;
  plan: PlanType;
  limits: { whatsapp: number; sms: number; email: number };
}

interface KeyRecord {
  tenantId: string;
  name: string;
  email: string;
  plan: PlanType;
  senderName: string;
  senderEmail: string;
  domain?: string;
  status: 'active' | 'suspended';
  limits: { whatsapp: number; sms: number; email: number };
}

// In-memory runtime registry for X-API-Key lookups & per-minute rate limits
const tenantKeyRegistry = new Map<string, KeyRecord>();
const minuteRateCounter = new Map<string, { count: number; expiresAt: number }>();
const monthlyUsageCounter = new Map<string, { whatsapp: number; sms: number; email: number }>();
const recentGatewayStatuses = new Map<string, { messageId: string; status: string; channel: ChannelType; provider: string; timestamp: string }>();

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpsUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getAllowedCorsOrigin(req: Request): string | null {
  const origin = req.headers.origin;
  if (!origin) return null;

  const allowedExact = new Set<string>([
    'https://colab.sunmedx.com',
    'https://academy.sunmedx.com',
    'https://connect.sunmedx.com',
    'https://sunmedx.com',
    'https://sunmedx-connect.krishnadigitalai.workers.dev',
    'http://localhost:3000',
    'http://127.0.0.1:3000',
  ]);

  if (process.env.APP_URL) {
    allowedExact.add(process.env.APP_URL.replace(/\/$/, ''));
  }

  for (const record of tenantKeyRegistry.values()) {
    if (record.domain) {
      allowedExact.add(`https://${record.domain}`);
    }
  }

  if (allowedExact.has(origin)) {
    return origin;
  }

  // Allow same-host AI Studio preview origins
  const host = req.get('host');
  if (host && (origin === `https://${host}` || origin === `http://${host}`)) {
    return origin;
  }

  return null;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email: string; emailVerified: boolean; name: string } | null> {
  if (!idToken || !firebaseConfig.apiKey) return null;
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean; displayName?: string }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user?.email || !user.emailVerified) {
      return null;
    }
    return {
      uid: user.localId,
      email: user.email,
      emailVerified: Boolean(user.emailVerified),
      name: user.displayName || user.email.split('@')[0],
    };
  } catch {
    return null;
  }
}

async function authenticateRequest(req: Request): Promise<AuthIdentity | null> {
  const apiKeyHeader = req.header('X-API-Key');
  const authHeader = req.header('Authorization');
  const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  // 1. Check API key (X-API-Key or Bearer smx_...)
  const candidateKey = apiKeyHeader || (bearerToken && bearerToken.startsWith('smx_') ? bearerToken : null);
  if (candidateKey) {
    const masterKey = process.env.MASTER_ADMIN_KEY;
    if (masterKey && masterKey.length > 0 && timingSafeEqualStr(candidateKey, masterKey)) {
      return {
        id: 'sunmedx_admin',
        name: 'SunMedX Admin',
        email: BOOTSTRAPPED_ADMIN_EMAIL,
        isAdmin: true,
        senderName: 'SunMedX Connect',
        senderEmail: 'noreply@sunmedx.com',
        plan: 'enterprise',
        limits: PLAN_LIMITS.enterprise,
      };
    }

    const hash = sha256Hex(candidateKey);
    const tenant = tenantKeyRegistry.get(hash);
    if (tenant && tenant.status === 'active') {
      return {
        id: tenant.tenantId,
        name: tenant.name,
        email: tenant.email,
        isAdmin: false,
        senderName: tenant.senderName,
        senderEmail: tenant.senderEmail,
        plan: tenant.plan,
        limits: tenant.limits,
      };
    }
    return null;
  }

  // 2. Check Firebase ID Token (Bearer <JWT>)
  if (bearerToken) {
    const verifiedUser = await verifyFirebaseIdToken(bearerToken);
    if (!verifiedUser) return null;
    const isAdmin = verifiedUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
    return {
      id: isAdmin ? 'sunmedx_admin' : verifiedUser.uid,
      uid: verifiedUser.uid,
      name: verifiedUser.name,
      email: verifiedUser.email,
      isAdmin,
      senderName: 'SunMedX Connect',
      senderEmail: verifiedUser.email,
      plan: isAdmin ? 'enterprise' : 'starter',
      limits: isAdmin ? PLAN_LIMITS.enterprise : PLAN_LIMITS.starter,
    };
  }

  return null;
}

function cleanSecret(val: string | undefined): string {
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

function resolveEnvBrevoSender(): string {
  const primary = cleanSecret(process.env.BREVO_EMAIL_SENDER);
  const secondary = cleanSecret(process.env.BREVO_SENDER_EMAIL);
  if (primary && primary.toLowerCase() !== 'noreply@sunmedx.com') return primary;
  if (secondary && secondary.toLowerCase() !== 'noreply@sunmedx.com') return secondary;
  return primary || secondary;
}

function getProviderReadiness() {
  const sid = cleanSecret(process.env.TWILIO_ACCOUNT_SID);
  const token = cleanSecret(process.env.TWILIO_AUTH_TOKEN);
  const waNum = cleanSecret(process.env.TWILIO_WHATSAPP_NUMBER);
  const smsNum = cleanSecret(process.env.TWILIO_SMS_NUMBER);
  const brevoKey = cleanSecret(process.env.BREVO_API_KEY);
  const brevoSender = resolveEnvBrevoSender();

  const waMissing: string[] = [];
  if (!sid) waMissing.push('TWILIO_ACCOUNT_SID');
  if (!token) waMissing.push('TWILIO_AUTH_TOKEN');
  if (!waNum) waMissing.push('TWILIO_WHATSAPP_NUMBER');

  const smsMissing: string[] = [];
  if (!sid) smsMissing.push('TWILIO_ACCOUNT_SID');
  if (!token) smsMissing.push('TWILIO_AUTH_TOKEN');
  if (!smsNum) smsMissing.push('TWILIO_SMS_NUMBER');

  const emailMissing: string[] = [];
  if (!brevoKey) emailMissing.push('BREVO_API_KEY');

  return {
    whatsapp: {
      provider: 'twilio',
      configured: waMissing.length === 0,
      missing: waMissing,
    },
    sms: {
      provider: 'twilio',
      configured: smsMissing.length === 0,
      missing: smsMissing,
    },
    email: {
      provider: 'brevo',
      configured: emailMissing.length === 0,
      missing: emailMissing,
      senderConfigured: Boolean(brevoSender),
      senderEmail: brevoSender || undefined,
    },
  };
}

function checkMinuteRateLimit(tenantId: string, channel: ChannelType): boolean {
  const limits: Record<ChannelType, number> = { whatsapp: 30, sms: 60, email: 100 };
  const minuteBucket = new Date().toISOString().slice(0, 16);
  const key = `${tenantId}:${channel}:${minuteBucket}`;
  const now = Date.now();
  const current = minuteRateCounter.get(key);
  if (!current || current.expiresAt < now) {
    minuteRateCounter.set(key, { count: 1, expiresAt: now + 60_000 });
    return true;
  }
  if (current.count >= limits[channel]) {
    return false;
  }
  current.count += 1;
  return true;
}

function incrementUsage(tenantId: string, channel: ChannelType) {
  const month = new Date().toISOString().slice(0, 7);
  const key = `${tenantId}:${month}`;
  const usage = monthlyUsageCounter.get(key) || { whatsapp: 0, sms: 0, email: 0 };
  usage[channel] += 1;
  monthlyUsageCounter.set(key, usage);
  return usage;
}

function getMonthlyUsage(tenantId: string) {
  const month = new Date().toISOString().slice(0, 7);
  return {
    month,
    usage: monthlyUsageCounter.get(`${tenantId}:${month}`) || { whatsapp: 0, sms: 0, email: 0 },
  };
}

function formatPhone(raw: string): string {
  const trimmed = raw.trim();
  let digits = trimmed.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) {
    const err = new Error('Invalid phone number. Include country code, e.g. +919876543210.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (digits.length === 10 && !trimmed.startsWith('+')) digits = `91${digits}`;
  return `+${digits}`;
}

function normalizeTwilioFrom(raw: string, isWhatsapp: boolean): string {
  const cleaned = cleanSecret(raw);
  if (!cleaned) return '';
  if (isWhatsapp) {
    const withoutPrefix = cleaned.replace(/^whatsapp:/i, '').trim();
    const digits = withoutPrefix.replace(/[\s()-]/g, '');
    const withPlus = digits.startsWith('+') ? digits : `+${digits.replace(/^\+/, '')}`;
    return `whatsapp:${withPlus}`;
  }
  if (/[a-zA-Z]/.test(cleaned)) return cleaned;
  const digits = cleaned.replace(/[\s()-]/g, '');
  return digits.startsWith('+') ? digits : `+${digits.replace(/^\+/, '')}`;
}

function describeTwilioError(errorCode: string | undefined, errorMessage: string | undefined, waNumber: string): string | undefined {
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

async function parseProviderJson(res: globalThis.Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { message: text.slice(0, 300) };
  }
}

async function dispatchWhatsApp(
  body: { to: string; message: string; mediaUrl?: string; contentSid?: string; contentVariables?: string },
  senderName: string,
  addFooter: boolean
) {
  const accountSid = cleanSecret(process.env.TWILIO_ACCOUNT_SID);
  const authToken = cleanSecret(process.env.TWILIO_AUTH_TOKEN);
  const normalizedFrom = normalizeTwilioFrom(process.env.TWILIO_WHATSAPP_NUMBER || '', true);

  if (!accountSid || !authToken || !normalizedFrom) {
    const err = new Error('WhatsApp provider secrets (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_NUMBER) are not configured on the server.');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'PROVIDER_NOT_CONFIGURED';
    throw err;
  }

  let messageBody = body.message;
  if (addFooter) {
    messageBody += `\n\n_Sent via ${senderName} · SunMedX Connect_`;
  }

  const formData = new URLSearchParams({
    From: normalizedFrom,
    To: `whatsapp:${formatPhone(body.to)}`,
  });

  if (body.contentSid) {
    formData.append('ContentSid', body.contentSid.trim());
    if (body.contentVariables) {
      formData.append('ContentVariables', body.contentVariables);
    }
  } else {
    formData.append('Body', messageBody);
  }

  if (body.mediaUrl) {
    if (!isSafeHttpsUrl(body.mediaUrl)) {
      const err = new Error('mediaUrl must be a valid public HTTPS URL.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    formData.append('MediaUrl', body.mediaUrl);
  }

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: formData.toString(),
  });

  const result = (await parseProviderJson(res)) as {
    sid?: string;
    status?: string;
    message?: string;
    error_code?: number | string;
    error_message?: string;
    code?: number | string;
  };
  if (!res.ok || result.status === 'failed' || result.status === 'undelivered' || result.error_code) {
    const codeStr = result.error_code || result.code ? ` [Code ${result.error_code || result.code}]` : '';
    throw new Error(`${result.error_message || result.message || `Twilio WhatsApp error (${res.status})`}${codeStr}`);
  }
  return { providerMessageId: result.sid || '', providerStatus: result.status || 'queued' };
}

async function dispatchSms(body: { to: string; message: string }) {
  const accountSid = cleanSecret(process.env.TWILIO_ACCOUNT_SID);
  const authToken = cleanSecret(process.env.TWILIO_AUTH_TOKEN);
  const fromNumber = normalizeTwilioFrom(process.env.TWILIO_SMS_NUMBER || '', false);

  if (!accountSid || !authToken || !fromNumber) {
    const err = new Error('SMS provider secrets (TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_SMS_NUMBER) are not configured on the server.');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'PROVIDER_NOT_CONFIGURED';
    throw err;
  }

  let msgBody = body.message;
  if (msgBody.length > 160) {
    msgBody = `${msgBody.slice(0, 157)}...`;
  }

  const formData = new URLSearchParams({
    From: fromNumber,
    To: formatPhone(body.to),
    Body: msgBody,
  });

  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: formData.toString(),
  });

  const result = (await parseProviderJson(res)) as {
    sid?: string;
    status?: string;
    message?: string;
    error_code?: number | string;
    error_message?: string;
  };
  if (!res.ok || result.status === 'failed' || result.status === 'undelivered' || result.error_code) {
    const codeStr = result.error_code ? ` [Code ${result.error_code}]` : '';
    throw new Error(`${result.error_message || result.message || `Twilio SMS error (${res.status})`}${codeStr}`);
  }
  return { providerMessageId: result.sid || '', providerStatus: result.status || 'queued' };
}

async function dispatchEmail(
  body: { to: string; toName?: string; subject?: string; message: string; html?: string; replyTo?: string },
  senderName: string,
  senderEmail: string
) {
  const brevoKey = cleanSecret(process.env.BREVO_API_KEY);
  if (!brevoKey) {
    const err = new Error('Email provider secret (BREVO_API_KEY) is not configured on the server.');
    (err as Error & { statusCode?: number; code?: string }).statusCode = 503;
    (err as Error & { statusCode?: number; code?: string }).code = 'PROVIDER_NOT_CONFIGURED';
    throw err;
  }

  const safeTitle = escapeHtml(senderName || 'SunMedX Connect');
  const safeBody = escapeHtml(body.message || '').replace(/\n/g, '<br/>');

  const toRecipient: { email: string; name?: string } = { email: body.to.trim() };
  if (body.toName && body.toName.trim()) {
    toRecipient.name = body.toName.trim();
  }

  const payload: Record<string, unknown> = {
    sender: {
      name: senderName || 'SunMedX Connect',
      email: senderEmail || 'noreply@sunmedx.com',
    },
    to: [toRecipient],
    subject: body.subject || 'Notification from SunMedX Connect',
    htmlContent:
      body.html ||
      `<div style="font-family:'DM Sans',Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;background:#f8fafc;">
        <div style="background:#0F172A;padding:18px 24px;border-radius:8px 8px 0 0;">
          <span style="color:#06B6D4;font-size:17px;font-weight:700;">${safeTitle}</span>
        </div>
        <div style="padding:24px;background:#ffffff;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 8px 8px;">
          <p style="color:#1e293b;font-size:15px;line-height:1.7;margin:0;">${safeBody}</p>
        </div>
        <p style="text-align:center;color:#64748b;font-size:11px;margin-top:16px;">Sent via SunMedX Connect</p>
      </div>`,
    textContent: body.message || '',
  };

  if (body.replyTo && body.replyTo.trim()) {
    payload.replyTo = { email: body.replyTo.trim() };
  }

  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': brevoKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const result = (await parseProviderJson(res)) as { messageId?: string; message?: string; code?: string };
  if (!res.ok) {
    const codeStr = result.code ? ` [${result.code}]` : '';
    throw new Error(`${result.message || `Brevo error (${res.status})`}${codeStr} (Sender: ${senderEmail || 'noreply@sunmedx.com'})`);
  }
  return { providerMessageId: result.messageId || '', providerStatus: 'sent', senderEmailUsed: senderEmail };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Scoped CORS middleware for /api/*
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    if (req.path === '/health') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    } else {
      const allowedOrigin = getAllowedCorsOrigin(req);
      if (allowedOrigin) {
        res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
        res.setHeader('Vary', 'Origin');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-Key, Authorization');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Public Health Endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    const providers = getProviderReadiness();
    res.json({
      status: 'operational',
      platform: 'SunMedX Connect',
      version: '1.0.0',
      channels: ['whatsapp', 'sms', 'email'],
      providers,
      infrastructure: {
        firebaseProjectId: firebaseConfig.projectId,
        firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
        cloudflareTarget: 'worker-with-assets',
      },
      timestamp: new Date().toISOString(),
    });
  });

  // Authenticated Routes
  const requireAuth = async (req: Request, res: Response, next: NextFunction) => {
    const auth = await authenticateRequest(req);
    if (!auth) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'Valid Firebase session token or X-API-Key header required.',
      });
      return;
    }
    (req as Request & { authIdentity?: AuthIdentity }).authIdentity = auth;
    next();
  };

  app.get('/api/usage', requireAuth, (req: Request, res: Response) => {
    const identity = (req as Request & { authIdentity: AuthIdentity }).authIdentity;
    const tenantId = typeof req.query.tenantId === 'string' && identity.isAdmin ? req.query.tenantId : identity.id;
    const { month, usage } = getMonthlyUsage(tenantId);
    res.json({
      tenantId,
      plan: identity.plan,
      month,
      usage,
      limits: identity.limits,
      remaining: {
        whatsapp: Math.max(0, identity.limits.whatsapp - usage.whatsapp),
        sms: Math.max(0, identity.limits.sms - usage.sms),
        email: Math.max(0, identity.limits.email - usage.email),
      },
    });
  });

  app.get('/api/status/:messageId', requireAuth, async (req: Request, res: Response) => {
    const messageId = String(req.params.messageId || '');
    const querySid = typeof req.query.providerMessageId === 'string' ? req.query.providerMessageId : '';
    const sidParam = querySid || (messageId.startsWith('SM') || messageId.startsWith('MM') ? messageId : '');

    if (sidParam && (sidParam.startsWith('SM') || sidParam.startsWith('MM'))) {
      const accountSid = cleanSecret(process.env.TWILIO_ACCOUNT_SID);
      const authToken = cleanSecret(process.env.TWILIO_AUTH_TOKEN);
      if (accountSid && authToken) {
        try {
          const twilioRes = await fetch(
            `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages/${encodeURIComponent(sidParam)}.json`,
            {
              headers: {
                Authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
              },
            }
          );
          const data = (await parseProviderJson(twilioRes)) as {
            status?: string;
            error_code?: number | string;
            error_message?: string;
          };
          if (twilioRes.ok) {
            const rawStatus = String(data.status || 'queued');
            const isFailed = rawStatus === 'failed' || rawStatus === 'undelivered';
            const errorCode = data.error_code ? String(data.error_code) : undefined;
            const errorMessage = data.error_message ? String(data.error_message) : undefined;
            const waNumber = cleanSecret(process.env.TWILIO_WHATSAPP_NUMBER) || '+14155238886';
            res.json({
              messageId,
              providerMessageId: sidParam,
              status: isFailed ? 'failed' : rawStatus === 'delivered' || rawStatus === 'read' ? 'delivered' : 'sent',
              providerStatus: rawStatus,
              errorCode,
              error: describeTwilioError(errorCode, errorMessage, waNumber),
            });
            return;
          }
        } catch {
          // Fall back to cached record below
        }
      }
    }

    const record = recentGatewayStatuses.get(messageId);
    if (!record) {
      res.json({
        messageId,
        status: 'sent',
        note: 'Pass ?providerMessageId=SM... to inspect live Twilio carrier delivery status.',
      });
      return;
    }
    res.json(record);
  });

  const handleSendRoute = async (req: Request, res: Response, forcedChannel?: ChannelType) => {
    const identity = (req as Request & { authIdentity: AuthIdentity }).authIdentity;
    const body = req.body as {
      channel?: ChannelType;
      to?: string;
      toName?: string;
      message?: string;
      subject?: string;
      html?: string;
      mediaUrl?: string;
      replyTo?: string;
      senderName?: string;
      senderEmail?: string;
      senderEmailOverride?: string;
      contentSid?: string;
      contentVariables?: string;
      addFooter?: boolean;
    };

    if (!body || typeof body.to !== 'string' || !body.to.trim()) {
      res.status(400).json({ error: '"to" field is required.' });
      return;
    }

    const to = body.to.trim();
    const channel: ChannelType = forcedChannel || body.channel || (to.includes('@') ? 'email' : 'whatsapp');

    if (!['whatsapp', 'sms', 'email'].includes(channel)) {
      res.status(400).json({ error: `Unsupported channel: ${channel}` });
      return;
    }

    if (channel === 'email' && !to.includes('@')) {
      res.status(400).json({ error: 'A valid email address is required for the email channel.' });
      return;
    }

    if (!(channel === 'whatsapp' && body.contentSid) && (typeof body.message !== 'string' || !body.message.trim())) {
      res.status(400).json({ error: '"message" field is required.' });
      return;
    }

    if (!checkMinuteRateLimit(identity.id, channel)) {
      res.status(429).json({
        error: 'Rate limit exceeded',
        message: `${channel} per-minute rate limit reached.`,
      });
      return;
    }

    const { usage } = getMonthlyUsage(identity.id);
    if (usage[channel] >= identity.limits[channel]) {
      res.status(402).json({
        error: 'Monthly limit exceeded',
        used: usage[channel],
        limit: identity.limits[channel],
      });
      return;
    }

    const messageId = `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const senderName = cleanSecret(body.senderName) || cleanSecret(process.env.BREVO_SENDER_NAME) || identity.senderName;
    const envSender = resolveEnvBrevoSender();
    const bodySender = cleanSecret(body.senderEmail);
    const senderEmail =
      cleanSecret(body.senderEmailOverride) ||
      envSender ||
      (bodySender && bodySender.toLowerCase() !== 'noreply@sunmedx.com' ? bodySender : '') ||
      (identity.senderEmail.toLowerCase() !== 'noreply@sunmedx.com' ? identity.senderEmail : '') ||
      bodySender ||
      identity.senderEmail;

    try {
      let result: { providerMessageId: string; providerStatus?: string; senderEmailUsed?: string };
      if (channel === 'whatsapp') {
        result = await dispatchWhatsApp(
          {
            to,
            message: (body.message || '').trim(),
            mediaUrl: body.mediaUrl,
            contentSid: body.contentSid,
            contentVariables: body.contentVariables,
          },
          senderName,
          body.addFooter === true
        );
      } else if (channel === 'sms') {
        result = await dispatchSms({ to, message: (body.message || '').trim() });
      } else {
        result = await dispatchEmail(
          {
            to,
            toName: body.toName,
            subject: body.subject,
            message: (body.message || '').trim(),
            html: body.html,
            replyTo: body.replyTo,
          },
          senderName,
          senderEmail
        );
      }

      incrementUsage(identity.id, channel);
      const timestamp = new Date().toISOString();
      recentGatewayStatuses.set(messageId, {
        messageId,
        status: 'sent',
        channel,
        provider: channel === 'email' ? 'brevo' : 'twilio',
        timestamp,
      });

      res.json({
        success: true,
        messageId,
        channel,
        to,
        status: 'sent',
        provider: channel === 'email' ? 'brevo' : 'twilio',
        providerMessageId: result.providerMessageId,
        providerStatus: result.providerStatus,
        senderEmailUsed: result.senderEmailUsed,
        timestamp,
      });
    } catch (err) {
      const typedErr = err as Error & { statusCode?: number; code?: string };
      res.status(typedErr.statusCode || 500).json({
        success: false,
        messageId,
        code: typedErr.code || 'GATEWAY_ERROR',
        error: typedErr.message,
      });
    }
  };

  app.post('/api/send', requireAuth, (req, res) => void handleSendRoute(req, res));
  app.post('/api/send/whatsapp', requireAuth, (req, res) => void handleSendRoute(req, res, 'whatsapp'));
  app.post('/api/send/sms', requireAuth, (req, res) => void handleSendRoute(req, res, 'sms'));
  app.post('/api/send/email', requireAuth, (req, res) => void handleSendRoute(req, res, 'email'));

  app.post('/api/send/bulk', requireAuth, async (req: Request, res: Response) => {
    const identity = (req as Request & { authIdentity: AuthIdentity }).authIdentity;
    const { recipients, channel = 'whatsapp', message, subject, senderName, senderEmail, senderEmailOverride } = req.body as {
      recipients?: string[];
      channel?: ChannelType;
      message?: string;
      subject?: string;
      senderName?: string;
      senderEmail?: string;
      senderEmailOverride?: string;
    };

    if (!Array.isArray(recipients) || recipients.length === 0) {
      res.status(400).json({ error: 'recipients array is required.' });
      return;
    }
    if (recipients.length > 50) {
      res.status(400).json({ error: 'Maximum 50 recipients per bulk request.' });
      return;
    }
    if (!message || !message.trim()) {
      res.status(400).json({ error: 'message is required.' });
      return;
    }

    const resolvedSenderName = cleanSecret(senderName) || cleanSecret(process.env.BREVO_SENDER_NAME) || identity.senderName;
    const envSender = resolveEnvBrevoSender();
    const bodySender = cleanSecret(senderEmail);
    const resolvedSenderEmail =
      cleanSecret(senderEmailOverride) ||
      envSender ||
      (bodySender && bodySender.toLowerCase() !== 'noreply@sunmedx.com' ? bodySender : '') ||
      (identity.senderEmail.toLowerCase() !== 'noreply@sunmedx.com' ? identity.senderEmail : '') ||
      bodySender ||
      identity.senderEmail;

    const batchId = `batch_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const results: Array<{ to: string; status: 'sent' | 'failed'; messageId?: string; error?: string }> = [];

    for (const rawTo of recipients) {
      const to = String(rawTo).trim();
      const messageId = `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      try {
        if (channel === 'whatsapp') {
          await dispatchWhatsApp({ to, message: message.trim() }, resolvedSenderName, false);
        } else if (channel === 'sms') {
          await dispatchSms({ to, message: message.trim() });
        } else {
          await dispatchEmail(
            { to, subject, message: message.trim() },
            resolvedSenderName,
            resolvedSenderEmail
          );
        }
        incrementUsage(identity.id, channel);
        results.push({ to, status: 'sent', messageId });
      } catch (err) {
        results.push({ to, status: 'failed', error: (err as Error).message });
      }
      await new Promise((r) => setTimeout(r, 120));
    }

    const sent = results.filter((r) => r.status === 'sent').length;
    res.json({
      success: sent > 0,
      batchId,
      total: recipients.length,
      sent,
      failed: results.filter((r) => r.status === 'failed').length,
      results,
    });
  });

  // Admin: Generate API Key + Register Tenant Key Hash
  app.post('/api/tenant/register', requireAuth, (req: Request, res: Response) => {
    const identity = (req as Request & { authIdentity: AuthIdentity }).authIdentity;
    if (!identity.isAdmin) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }

    const { name, email, plan = 'starter', domain, senderName, senderEmail } = req.body as {
      name?: string;
      email?: string;
      plan?: PlanType;
      domain?: string;
      senderName?: string;
      senderEmail?: string;
    };

    if (!name?.trim() || !email?.trim()) {
      res.status(400).json({ error: 'name and email are required.' });
      return;
    }

    const resolvedPlan: PlanType = plan in PLAN_LIMITS ? plan : 'starter';
    const tenantId = `tenant_${Date.now()}`;
    const rawKey = `smx_${crypto.randomBytes(24).toString('hex')}`;
    const keyHash = sha256Hex(rawKey);
    const keyPreview = `${rawKey.slice(0, 8)}••••${rawKey.slice(-4)}`;

    tenantKeyRegistry.set(keyHash, {
      tenantId,
      name: name.trim(),
      email: email.trim(),
      plan: resolvedPlan,
      domain: domain?.trim() || undefined,
      senderName: senderName?.trim() || name.trim(),
      senderEmail: senderEmail?.trim() || email.trim(),
      status: 'active',
      limits: PLAN_LIMITS[resolvedPlan],
    });

    const origin = req.get('host') ? `${req.protocol}://${req.get('host')}` : 'https://connect.sunmedx.com';

    res.status(201).json({
      success: true,
      tenant: {
        id: tenantId,
        name: name.trim(),
        email: email.trim(),
        plan: resolvedPlan,
        apiKey: rawKey,
        keyPreview,
        keyHash,
        limits: PLAN_LIMITS[resolvedPlan],
        endpoints: {
          health: `${origin}/api/health`,
          send: `${origin}/api/send`,
          whatsapp: `${origin}/api/send/whatsapp`,
          sms: `${origin}/api/send/sms`,
          email: `${origin}/api/send/email`,
          bulk: `${origin}/api/send/bulk`,
          usage: `${origin}/api/usage`,
        },
      },
    });
  });

  app.post('/api/tenant/rotate-key', requireAuth, (req: Request, res: Response) => {
    const identity = (req as Request & { authIdentity: AuthIdentity }).authIdentity;
    if (!identity.isAdmin) {
      res.status(403).json({ error: 'Admin access required.' });
      return;
    }

    const { tenantId, previousKeyHash, name, email, plan = 'starter', senderName, senderEmail } = req.body as {
      tenantId?: string;
      previousKeyHash?: string;
      name?: string;
      email?: string;
      plan?: PlanType;
      senderName?: string;
      senderEmail?: string;
    };

    if (!tenantId) {
      res.status(400).json({ error: 'tenantId is required.' });
      return;
    }

    if (previousKeyHash) {
      tenantKeyRegistry.delete(previousKeyHash);
    }

    const resolvedPlan: PlanType = plan in PLAN_LIMITS ? plan : 'starter';
    const rawKey = `smx_${crypto.randomBytes(24).toString('hex')}`;
    const keyHash = sha256Hex(rawKey);
    const keyPreview = `${rawKey.slice(0, 8)}••••${rawKey.slice(-4)}`;

    tenantKeyRegistry.set(keyHash, {
      tenantId,
      name: name || tenantId,
      email: email || identity.email,
      plan: resolvedPlan,
      senderName: senderName || name || 'SunMedX Connect',
      senderEmail: senderEmail || email || identity.email,
      status: 'active',
      limits: PLAN_LIMITS[resolvedPlan],
    });

    res.json({
      success: true,
      tenantId,
      newApiKey: rawKey,
      keyPreview,
      keyHash,
    });
  });

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SunMedX Connect server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
