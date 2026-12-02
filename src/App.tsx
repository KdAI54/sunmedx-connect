import React, { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowRight,
  CheckCircle2,
  FileText,
  KeyRound,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  ScrollText,
  Send,
  Server,
  Shield,
  Smartphone,
  X,
} from 'lucide-react';
import { AdminTenantsView } from './components/AdminTenantsView';
import { BrandLogo } from './components/BrandLogo';
import { InfrastructureView } from './components/InfrastructureView';
import { LogsView } from './components/LogsView';
import { OverviewView } from './components/OverviewView';
import { SendMessageView } from './components/SendMessageView';
import { TemplatesView } from './components/TemplatesView';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import {
  PLAN_LIMITS_MAP,
  type ChannelType,
  type ConnectLogRecord,
  type GatewayHealthResponse,
  type PlanType,
  type TemplateRecord,
  type TenantRecord,
} from './types/connect';

const BOOTSTRAPPED_ADMIN_EMAIL = 'gml87518@gmail.com';

type TabKey = 'overview' | 'send' | 'templates' | 'logs' | 'tenants' | 'infrastructure';

const TAB_LABELS: Record<TabKey, string> = {
  overview: 'Overview',
  send: 'Send & Bulk',
  templates: 'Templates',
  logs: 'Delivery Logs',
  tenants: 'Tenants & Keys',
  infrastructure: 'Infrastructure',
};

function sortByCreatedAtDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const getMs = (val: unknown): number => {
      if (!val) return 0;
      if (
        typeof val === 'object' &&
        val !== null &&
        'toMillis' in val &&
        typeof (val as { toMillis: () => number }).toMillis === 'function'
      ) {
        return (val as { toMillis: () => number }).toMillis();
      }
      const parsed = Date.parse(String(val));
      return Number.isNaN(parsed) ? 0 : parsed;
    };
    return getMs(b.createdAt) - getMs(a.createdAt);
  });
}

async function parseJsonSafe(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  if (!text) {
    return { error: `Empty response from gateway (HTTP ${res.status})` };
  }
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {
      error: `Unexpected non-JSON response from gateway (HTTP ${res.status}). Verify /api/* Worker routing.`,
      rawPreview: text.slice(0, 200),
    };
  }
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [health, setHealth] = useState<GatewayHealthResponse | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState('');

  const [tenants, setTenants] = useState<TenantRecord[]>([]);
  const [templates, setTemplates] = useState<TemplateRecord[]>([]);
  const [logs, setLogs] = useState<ConnectLogRecord[]>([]);

  const fetchHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError('');
    try {
      const res = await fetch('/api/health');
      const data = await parseJsonSafe(res);
      if (res.ok && data.providers) {
        setHealth(data as unknown as GatewayHealthResponse);
      } else {
        setHealthError(String(data.error || `Gateway health returned HTTP ${res.status}`));
      }
    } catch (err) {
      setHealthError(err instanceof Error ? err.message : 'Unable to reach /api/health gateway.');
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHealth();
  }, [fetchHealth]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setIsAdmin(false);
        setTenants([]);
        setTemplates([]);
        setLogs([]);
        setAuthReady(true);
        return;
      }

      try {
        const emailMatch =
          Boolean(nextUser.emailVerified) &&
          nextUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

        let adminGrant = emailMatch;
        if (!adminGrant) {
          try {
            const adminDoc = await getDoc(doc(db, 'admins', nextUser.uid));
            adminGrant = adminDoc.exists();
          } catch {
            adminGrant = false;
          }
        }
        setIsAdmin(adminGrant);

        const userRef = doc(db, 'users', nextUser.uid);
        try {
          const existingProfile = await getDoc(userRef);
          if (!existingProfile.exists() && nextUser.email) {
            await setDoc(userRef, {
              uid: nextUser.uid,
              displayName: (nextUser.displayName || nextUser.email.split('@')[0]).slice(0, 120),
              email: nextUser.email.slice(0, 180),
              ...(nextUser.photoURL ? { photoURL: nextUser.photoURL.slice(0, 500) } : {}),
              role: adminGrant ? 'admin' : 'tenant',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (profileErr) {
          console.error('Profile sync skipped:', profileErr);
        }
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;

    const tenantsQuery = isAdmin
      ? collection(db, 'tenants')
      : query(collection(db, 'tenants'), where('ownerUid', '==', user.uid));

    const unsubTenants = onSnapshot(
      tenantsQuery,
      (snap) => {
        const rows = snap.docs.map((d) => d.data() as TenantRecord);
        setTenants(sortByCreatedAtDesc(rows));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'tenants')
    );

    const templatesQuery = isAdmin
      ? collection(db, 'templates')
      : query(collection(db, 'templates'), where('ownerUid', '==', user.uid));

    const unsubTemplates = onSnapshot(
      templatesQuery,
      (snap) => {
        const rows = snap.docs.map((d) => d.data() as TemplateRecord);
        setTemplates(sortByCreatedAtDesc(rows));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'templates')
    );

    const logsQuery = isAdmin
      ? collection(db, 'connect_logs')
      : query(collection(db, 'connect_logs'), where('ownerUid', '==', user.uid));

    const unsubLogs = onSnapshot(
      logsQuery,
      (snap) => {
        const rows = snap.docs.map((d) => d.data() as ConnectLogRecord);
        setLogs(sortByCreatedAtDesc(rows));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'connect_logs')
    );

    return () => {
      unsubTenants();
      unsubTemplates();
      unsubLogs();
    };
  }, [authReady, user, isAdmin]);

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/unauthorized-domain') {
        const host = window.location.hostname;
        setAuthError(
          `Domain "${host}" is not yet authorized in Firebase Authentication. Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else {
        setAuthError(err instanceof Error ? err.message : 'Unable to sign in with Google.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActiveTab('overview');
  };

  const recordLogEntry = useCallback(
    async (entry: {
      messageId: string;
      tenant?: TenantRecord;
      channel: ChannelType;
      to: string;
      subject?: string;
      messagePreview: string;
      status: 'sent' | 'failed';
      provider: 'twilio' | 'brevo' | 'gateway';
      providerMessageId?: string;
      error?: string;
    }): Promise<{ logged: boolean; warning?: string }> => {
      if (!user) return { logged: false };
      if (!entry.tenant) {
        return {
          logged: false,
          warning: 'No workspace tenant registered yet; message dispatched without Firestore log.',
        };
      }
      const safeMessageId = entry.messageId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
      const logDoc: Record<string, unknown> = {
        messageId: safeMessageId,
        tenantId: entry.tenant.id,
        tenantName: (entry.tenant.name || 'Workspace').slice(0, 120),
        ownerUid: entry.tenant.ownerUid,
        channel: entry.channel,
        to: entry.to.slice(0, 180),
        messagePreview: entry.messagePreview.slice(0, 300),
        status: entry.status,
        provider: entry.provider,
        createdAt: serverTimestamp(),
      };
      if (entry.subject) logDoc.subject = entry.subject.slice(0, 200);
      if (entry.providerMessageId) logDoc.providerMessageId = entry.providerMessageId.slice(0, 160);
      if (entry.error) logDoc.error = entry.error.slice(0, 500);

      try {
        await setDoc(doc(db, 'connect_logs', safeMessageId), logDoc);
        if (entry.status === 'sent' && isAdmin) {
          await updateDoc(doc(db, 'tenants', entry.tenant.id), {
            [`usage.${entry.channel}`]: increment(1),
            updatedAt: serverTimestamp(),
          });
        }
        return { logged: true };
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `connect_logs/${safeMessageId}`);
        } catch (wrappedErr) {
          const msg = wrappedErr instanceof Error ? wrappedErr.message : String(err);
          return { logged: false, warning: `Firestore log write warning: ${msg}` };
        }
      }
      return { logged: false };
    },
    [user, isAdmin]
  );

  const handleSendSingle = async (payload: {
    channel: ChannelType;
    to: string;
    toName?: string;
    subject?: string;
    message: string;
    mediaUrl?: string;
    tenantId?: string;
    senderEmailOverride?: string;
    contentSid?: string;
    contentVariables?: string;
  }) => {
    if (!user) return { ok: false, data: { error: 'Authentication required' } };
    const token = await user.getIdToken();
    const targetTenant = tenants.find((t) => t.id === payload.tenantId) || tenants[0];

    const res = await fetch(`/api/send/${payload.channel}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        to: payload.to,
        toName: payload.toName,
        subject: payload.subject,
        message: payload.message,
        mediaUrl: payload.mediaUrl,
        tenantId: targetTenant?.id,
        senderName: targetTenant?.senderName,
        senderEmail: targetTenant?.senderEmail,
        senderEmailOverride: payload.senderEmailOverride,
        contentSid: payload.contentSid,
        contentVariables: payload.contentVariables,
        addFooter: false,
      }),
    });

    const data = await parseJsonSafe(res);
    const msgId = String(data.messageId || `msg_${Date.now()}`);
    const logRes = await recordLogEntry({
      messageId: msgId,
      tenant: targetTenant,
      channel: payload.channel,
      to: payload.to,
      subject: payload.subject,
      messagePreview: payload.message || (payload.contentSid ? `Template ${payload.contentSid}` : ''),
      status: res.ok && data.success ? 'sent' : 'failed',
      provider: payload.channel === 'email' ? 'brevo' : 'twilio',
      providerMessageId: typeof data.providerMessageId === 'string' ? data.providerMessageId : undefined,
      error: !res.ok ? String(data.error || 'Gateway error') : undefined,
    });

    if (logRes.warning) {
      data.logWarning = logRes.warning;
    }

    return { ok: res.ok, data };
  };

  const handleCheckStatus = async (messageId: string, providerMessageId: string) => {
    if (!user || !providerMessageId) return null;
    const token = await user.getIdToken();
    const res = await fetch(
      `/api/status/${encodeURIComponent(messageId)}?providerMessageId=${encodeURIComponent(providerMessageId)}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      }
    );
    const data = await parseJsonSafe(res);
    if (!res.ok) return null;

    const nextStatus = data.status === 'failed' || data.status === 'delivered' ? data.status : 'sent';
    if (isAdmin && (nextStatus === 'delivered' || nextStatus === 'failed')) {
      const safeMessageId = messageId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
      try {
        const updatePayload: Record<string, unknown> = {
          status: nextStatus,
          providerMessageId: providerMessageId.slice(0, 160),
        };
        if (typeof data.error === 'string' && data.error) {
          updatePayload.error = data.error.slice(0, 500);
        }
        await updateDoc(doc(db, 'connect_logs', safeMessageId), updatePayload);
      } catch {
        // Ignore if log doesn't exist or already in terminal state
      }
    }

    return data;
  };

  const handleSendBulk = async (payload: {
    channel: ChannelType;
    recipients: string[];
    subject?: string;
    message: string;
    tenantId?: string;
    senderEmailOverride?: string;
  }) => {
    if (!user) return { ok: false, data: { error: 'Authentication required' } };
    const token = await user.getIdToken();
    const targetTenant = tenants.find((t) => t.id === payload.tenantId) || tenants[0];

    const res = await fetch('/api/send/bulk', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        channel: payload.channel,
        recipients: payload.recipients,
        subject: payload.subject,
        message: payload.message,
        tenantId: targetTenant?.id,
        senderName: targetTenant?.senderName,
        senderEmail: targetTenant?.senderEmail,
        senderEmailOverride: payload.senderEmailOverride,
      }),
    });

    const data = (await parseJsonSafe(res)) as Record<string, unknown> & {
      batchId?: string;
      results?: Array<{ to: string; status: 'sent' | 'failed'; messageId?: string; error?: string }>;
    };

    if (Array.isArray(data.results)) {
      for (const item of data.results) {
        await recordLogEntry({
          messageId: item.messageId || `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tenant: targetTenant,
          channel: payload.channel,
          to: item.to,
          subject: payload.subject,
          messagePreview: payload.message,
          status: item.status,
          provider: payload.channel === 'email' ? 'brevo' : 'twilio',
          error: item.error,
        });
      }
    }

    return { ok: res.ok, data };
  };

  const handleCreateTemplate = async (input: {
    tenantId: string;
    name: string;
    channel: ChannelType;
    subject?: string;
    body: string;
    variables: string[];
  }) => {
    if (!user) return;
    const id = `tmpl_${Date.now()}`;
    const targetTenant = tenants.find((t) => t.id === input.tenantId);
    const ownerUid = targetTenant?.ownerUid || user.uid;

    const payload: Record<string, unknown> = {
      id,
      tenantId: input.tenantId,
      ownerUid,
      name: input.name,
      channel: input.channel,
      body: input.body,
      variables: input.variables,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.subject) payload.subject = input.subject;

    try {
      await setDoc(doc(db, 'templates', id), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `templates/${id}`);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      await deleteDoc(doc(db, 'templates', id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `templates/${id}`);
    }
  };

  const handleRegisterTenant = async (input: {
    name: string;
    email: string;
    plan: PlanType;
    domain?: string;
    senderName: string;
    senderEmail: string;
    ownerUid?: string;
  }) => {
    if (!user) throw new Error('Authentication required');
    const token = await user.getIdToken();
    const res = await fetch('/api/tenant/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(input),
    });

    const data = (await parseJsonSafe(res)) as {
      error?: string;
      tenant?: {
        id: string;
        name: string;
        email: string;
        plan: PlanType;
        apiKey: string;
        keyPreview: string;
        keyHash: string;
        limits: { whatsapp: number; sms: number; email: number };
      };
    };

    if (!res.ok || !data.tenant) {
      throw new Error(data.error || 'Failed to register tenant on gateway');
    }

    const planCfg = PLAN_LIMITS_MAP[input.plan] || PLAN_LIMITS_MAP.starter;
    const tenantId = data.tenant.id;
    const ownerUid = input.ownerUid && /^[a-zA-Z0-9_-]+$/.test(input.ownerUid) ? input.ownerUid : user.uid;

    const docPayload: Record<string, unknown> = {
      id: tenantId,
      name: input.name.slice(0, 120),
      email: input.email.slice(0, 180),
      plan: input.plan,
      status: 'active',
      senderName: input.senderName.slice(0, 120),
      senderEmail: input.senderEmail.slice(0, 180),
      keyPreview: data.tenant.keyPreview,
      keyHash: data.tenant.keyHash,
      ownerUid,
      addFooter: true,
      limits: {
        whatsapp: planCfg.whatsapp,
        sms: planCfg.sms,
        email: planCfg.email,
      },
      usage: {
        whatsapp: 0,
        sms: 0,
        email: 0,
        month: new Date().toISOString().slice(0, 7),
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (input.domain) {
      docPayload.domain = input.domain.slice(0, 180);
    }

    try {
      await setDoc(doc(db, 'tenants', tenantId), docPayload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}`);
    }

    return { rawApiKey: data.tenant.apiKey, tenantName: input.name };
  };

  const handleRotateKey = async (tenant: TenantRecord) => {
    if (!user) throw new Error('Authentication required');
    const token = await user.getIdToken();
    const res = await fetch('/api/tenant/rotate-key', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        tenantId: tenant.id,
        previousKeyHash: tenant.keyHash,
        name: tenant.name,
        email: tenant.email,
        plan: tenant.plan,
        senderName: tenant.senderName,
        senderEmail: tenant.senderEmail,
      }),
    });

    const data = (await parseJsonSafe(res)) as {
      error?: string;
      newApiKey?: string;
      keyPreview?: string;
      keyHash?: string;
    };

    if (!res.ok || !data.newApiKey || !data.keyPreview || !data.keyHash) {
      throw new Error(data.error || 'Failed to rotate tenant key');
    }

    try {
      await updateDoc(doc(db, 'tenants', tenant.id), {
        keyPreview: data.keyPreview,
        keyHash: data.keyHash,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.id}`);
    }

    return { rawApiKey: data.newApiKey };
  };

  const handleToggleStatus = async (tenant: TenantRecord) => {
    const nextStatus = tenant.status === 'active' ? 'suspended' : 'active';
    try {
      await updateDoc(doc(db, 'tenants', tenant.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenant.id}`);
    }
  };

  const handleGrantAdmin = async (uid: string, email: string) => {
    if (!/^[a-zA-Z0-9_-]+$/.test(uid)) {
      throw new Error('Invalid Firebase UID format.');
    }
    try {
      await setDoc(doc(db, 'admins', uid), {
        uid,
        email: email.slice(0, 180),
        grantedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `admins/${uid}`);
    }
  };

  const handleBootstrapColab = async () => {
    await handleRegisterTenant({
      name: 'SunMedX Colab',
      email: user?.email || 'ops@sunmedx.com',
      plan: 'enterprise',
      domain: 'colab.sunmedx.com',
      senderName: 'SunMedX Colab',
      senderEmail: 'noreply@sunmedx.com',
    });
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F8FC] flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-600 font-medium">
          <BrandLogo size={28} showWordmark={false} />
          <span>Loading SunMedX Connect...</span>
        </div>
      </div>
    );
  }

  // Twilio-Style Split-Screen Sign-In Window
  if (!user) {
    return (
      <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 items-stretch bg-white">
        {/* Left Sign-In Form Column (Clean White Twilio Console Aesthetic) */}
        <div className="lg:col-span-5 flex flex-col justify-between px-8 py-8 sm:px-14 sm:py-12 bg-white">
          <div>
            <BrandLogo size={36} variant="dark" />
          </div>

          <div className="w-full max-w-sm mx-auto my-12">
            <h1 className="text-2xl sm:text-3xl font-bold text-[#0D122B] tracking-tight text-balance">
              Sign in to Console
            </h1>
            <p className="text-sm text-slate-600 mt-2 leading-relaxed">
              Access your multi-channel messaging workspace, templates, delivery logs, and tenant keys.
            </p>

            <div className="mt-8 space-y-5">
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleGoogleSignIn()}
                className="w-full flex items-center justify-center gap-3 py-3 px-5 text-sm font-semibold text-white bg-[#0263E0] hover:bg-[#004EB3] rounded-lg transition-colors shadow-xs cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0263E0]"
              >
                <span className="w-5 h-5 rounded-sm bg-white flex items-center justify-center shrink-0">
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                    />
                  </svg>
                </span>
                <span>{signingIn ? 'Connecting Google Account...' : 'Continue with Google'}</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              {authError && (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800">
                  {authError}
                </div>
              )}

              <div className="pt-5 border-t border-slate-200 space-y-2.5 text-xs text-slate-600">
                <div className="flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-[#0263E0] shrink-0" />
                  <span>Verified Google identity &amp; role-isolated Firestore access</span>
                </div>
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#059669] shrink-0" />
                  <span>
                    Gateway {health?.status === 'operational' ? 'Operational' : 'Online'} · WhatsApp · SMS · Email
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500 pt-4 border-t border-slate-100">
            <span>SunMedX Ecosystem</span>
            <span>Firebase · Cloudflare · GitHub</span>
          </div>
        </div>

        {/* Right Showcase Panel (Twilio Midnight Navy + Colorful Channel Cards) */}
        <div className="lg:col-span-7 relative overflow-hidden bg-[#0D122B] text-white px-8 py-12 sm:px-14 flex flex-col justify-between">
          {/* Clean radial atmospheric washes inspired by Twilio & Brevo */}
          <div
            className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full opacity-25 blur-3xl"
            style={{ background: '#0263E0' }}
          />
          <div
            className="pointer-events-none absolute bottom-0 left-0 w-80 h-80 rounded-full opacity-20 blur-3xl"
            style={{ background: '#10B981' }}
          />
          <div
            className="pointer-events-none absolute top-1/2 right-12 w-64 h-64 rounded-full opacity-15 blur-3xl"
            style={{ background: '#F22F46' }}
          />

          <div className="relative z-10 max-w-xl my-auto space-y-8">
            <div>
              <p className="text-xs font-medium text-cyan-300 tracking-wide">
                Multi-Channel Messaging Gateway
              </p>
              <h2 className="text-3xl sm:text-4xl font-bold text-white mt-3 leading-tight text-balance">
                Deliver clinical alerts and tenant messaging from one edge API.
              </h2>
              <p className="text-sm text-slate-300 mt-4 leading-relaxed">
                Route WhatsApp and SMS through Twilio, dispatch transactional HTML emails with Brevo, and audit every delivery inside Cloud Firestore.
              </p>
            </div>

            {/* Three Color-Coded Channel Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="bg-white/[0.06] border border-white/10 rounded-xl p-4">
                <div className="w-9 h-9 rounded-lg bg-[#10B981]/20 text-[#34D399] flex items-center justify-center mb-3">
                  <MessageSquare className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-white">WhatsApp</h3>
                <p className="text-xs text-slate-300 mt-1">Twilio Messaging</p>
                <p className="text-xs font-mono text-emerald-300 mt-2">/api/send/whatsapp</p>
              </div>

              <div className="bg-white/[0.06] border border-white/10 rounded-xl p-4">
                <div className="w-9 h-9 rounded-lg bg-[#2563EB]/25 text-[#60A5FA] flex items-center justify-center mb-3">
                  <Smartphone className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-white">SMS</h3>
                <p className="text-xs text-slate-300 mt-1">Twilio Programmable</p>
                <p className="text-xs font-mono text-blue-300 mt-2">/api/send/sms</p>
              </div>

              <div className="bg-white/[0.06] border border-white/10 rounded-xl p-4">
                <div className="w-9 h-9 rounded-lg bg-[#F22F46]/25 text-[#FB7185] flex items-center justify-center mb-3">
                  <Mail className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-semibold text-white">Email</h3>
                <p className="text-xs text-slate-300 mt-1">Brevo Transactional</p>
                <p className="text-xs font-mono text-rose-300 mt-2">/api/send/email</p>
              </div>
            </div>

            {/* Clean Architectural Summary */}
            <div className="grid grid-cols-3 gap-6 pt-6 border-t border-white/10 text-xs">
              <div>
                <p className="text-slate-400">Edge Runtime</p>
                <p className="text-sm font-semibold text-white mt-1">Cloudflare Workers</p>
              </div>
              <div>
                <p className="text-slate-400">Audit Store</p>
                <p className="text-sm font-semibold text-white mt-1">Cloud Firestore</p>
              </div>
              <div>
                <p className="text-slate-400">Automation</p>
                <p className="text-sm font-semibold text-white mt-1">GitHub Actions</p>
              </div>
            </div>
          </div>

          <div className="relative z-10 text-xs text-slate-400 pt-8">
            Connected apps: SunMedX Colab · SunMedX Academy · Partner Hospitals
          </div>
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: TabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'send', label: 'Send & Bulk', icon: Send },
    { id: 'templates', label: 'Templates', icon: FileText },
    { id: 'logs', label: 'Delivery Logs', icon: ScrollText },
    { id: 'tenants', label: 'Tenants & Keys', icon: KeyRound, adminOnly: true },
    { id: 'infrastructure', label: 'Infrastructure', icon: Server },
  ];

  const visibleNavItems = navItems.filter((item) => !item.adminOnly || isAdmin);

  return (
    <div className="min-h-screen bg-[#F6F8FC] flex">
      {/* Desktop Sidebar (Twilio Midnight Navy) */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-[#0D122B] text-slate-100 shrink-0">
        <div className="px-6 py-5 border-b border-white/10">
          <BrandLogo size={30} variant="light" />
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1">
          {visibleNavItems.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#0263E0] text-white shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.07]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-[#0263E0]/25 text-cyan-300 flex items-center justify-center text-xs font-semibold shrink-0">
              {(user.displayName || user.email || 'U').charAt(0).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-white truncate">
                {user.displayName || user.email}
              </p>
              <p className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
                {isAdmin && <Shield className="w-3 h-3 text-emerald-400 shrink-0" />}
                <span>{isAdmin ? 'Admin' : 'Tenant'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-slate-200 hover:text-white bg-white/[0.07] hover:bg-white/[0.12] rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#0D122B]/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-[#0D122B] text-slate-100 flex flex-col z-10">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <BrandLogo size={28} variant="light" />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-3 space-y-1">
              {visibleNavItems.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setActiveTab(id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors cursor-pointer ${
                    activeTab === id
                      ? 'bg-[#0263E0] text-white'
                      : 'text-slate-300 hover:text-white hover:bg-white/[0.07]'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </button>
              ))}
            </nav>
            <div className="p-4 border-t border-white/10">
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="w-full flex items-center justify-center gap-2 py-2 px-3 text-xs font-medium text-slate-200 bg-white/[0.07] rounded-lg cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Workspace */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="text-slate-500">SunMedX Connect</span>
              <span className="text-slate-300">/</span>
              <span className="font-semibold text-[#0D122B]">{TAB_LABELS[activeTab]}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('send')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0263E0] hover:bg-[#004EB3] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              New Dispatch
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeTab === 'overview' && (
            <OverviewView
              health={health}
              healthLoading={healthLoading}
              healthError={healthError}
              onRefreshHealth={() => void fetchHealth()}
              tenants={tenants}
              logs={logs}
              isAdmin={isAdmin}
              userEmail={user.email || ''}
              onQuickSend={handleSendSingle}
              onCheckStatus={handleCheckStatus}
              onNavigate={(tab) => setActiveTab(tab as TabKey)}
              onBootstrapColab={handleBootstrapColab}
            />
          )}

          {activeTab === 'send' && (
            <SendMessageView
              health={health}
              tenants={tenants}
              templates={templates}
              userEmail={user.email || ''}
              onSendSingle={handleSendSingle}
              onSendBulk={handleSendBulk}
              onCheckStatus={handleCheckStatus}
            />
          )}

          {activeTab === 'templates' && (
            <TemplatesView
              templates={templates}
              tenants={tenants}
              onCreateTemplate={handleCreateTemplate}
              onDeleteTemplate={handleDeleteTemplate}
            />
          )}

          {activeTab === 'logs' && <LogsView logs={logs} onCheckStatus={handleCheckStatus} />}

          {activeTab === 'tenants' && isAdmin && (
            <AdminTenantsView
              tenants={tenants}
              onRegisterTenant={handleRegisterTenant}
              onRotateKey={handleRotateKey}
              onToggleStatus={handleToggleStatus}
              onGrantAdmin={handleGrantAdmin}
            />
          )}

          {activeTab === 'infrastructure' && (
            <InfrastructureView health={health} onRefreshHealth={() => void fetchHealth()} />
          )}
        </main>
      </div>
    </div>
  );
}
