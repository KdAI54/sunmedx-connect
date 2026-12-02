export type ChannelType = 'whatsapp' | 'sms' | 'email';
export type PlanType = 'starter' | 'growth' | 'pro' | 'enterprise';
export type TenantStatus = 'active' | 'suspended';
export type LogStatus = 'queued' | 'sent' | 'delivered' | 'failed';

export interface QuotaCounters {
  whatsapp: number;
  sms: number;
  email: number;
  month?: string;
}

export interface TenantRecord {
  id: string;
  name: string;
  email: string;
  plan: PlanType;
  status: TenantStatus;
  domain?: string;
  senderName: string;
  senderEmail: string;
  keyPreview: string;
  keyHash: string;
  ownerUid: string;
  addFooter: boolean;
  limits: QuotaCounters;
  usage: QuotaCounters;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TemplateRecord {
  id: string;
  tenantId: string;
  ownerUid: string;
  name: string;
  channel: ChannelType;
  subject?: string;
  body: string;
  variables: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConnectLogRecord {
  messageId: string;
  tenantId: string;
  tenantName: string;
  ownerUid: string;
  channel: ChannelType;
  to: string;
  subject?: string;
  messagePreview?: string;
  status: LogStatus;
  provider: 'twilio' | 'brevo' | 'gateway';
  providerMessageId?: string;
  error?: string;
  createdAt?: unknown;
}

export interface GatewayHealthResponse {
  status: string;
  platform: string;
  version: string;
  channels: string[];
  providers: {
    whatsapp: { provider: string; configured: boolean; missing?: string[] };
    sms: { provider: string; configured: boolean; missing?: string[] };
    email: { provider: string; configured: boolean; missing?: string[]; senderConfigured?: boolean; senderEmail?: string };
  };
  infrastructure?: {
    firebaseProjectId: string;
    firestoreDatabaseId: string;
    cloudflareTarget: string;
  };
  timestamp: string;
}

export const PLAN_LIMITS_MAP: Record<PlanType, { whatsapp: number; sms: number; email: number; label: string; audience: string; priceInr: number }> = {
  starter: {
    whatsapp: 500,
    sms: 200,
    email: 1000,
    label: 'Starter',
    audience: 'For early-stage clinics',
    priceInr: 299,
  },
  growth: {
    whatsapp: 2000,
    sms: 1000,
    email: 5000,
    label: 'Growth',
    audience: 'For expanding hospitals',
    priceInr: 699,
  },
  pro: {
    whatsapp: 10000,
    sms: 5000,
    email: 25000,
    label: 'Pro',
    audience: 'For multi-site networks',
    priceInr: 1499,
  },
  enterprise: {
    whatsapp: 999999,
    sms: 999999,
    email: 999999,
    label: 'Enterprise',
    audience: 'For SunMedX ecosystem apps',
    priceInr: 0,
  },
};
