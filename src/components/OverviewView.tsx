import React, { useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Layers,
  Mail,
  MessageSquare,
  RefreshCw,
  Send,
  Smartphone,
  Zap,
} from 'lucide-react';
import type {
  ChannelType,
  ConnectLogRecord,
  GatewayHealthResponse,
  TenantRecord,
} from '../types/connect';

interface OverviewViewProps {
  health: GatewayHealthResponse | null;
  healthLoading: boolean;
  healthError?: string;
  onRefreshHealth: () => void;
  tenants: TenantRecord[];
  logs: ConnectLogRecord[];
  isAdmin: boolean;
  userEmail?: string;
  onQuickSend: (payload: {
    channel: ChannelType;
    to: string;
    message: string;
    subject?: string;
    tenantId?: string;
    senderEmailOverride?: string;
  }) => Promise<{ ok: boolean; data: Record<string, unknown> }>;
  onCheckStatus?: (messageId: string, providerMessageId: string) => Promise<Record<string, unknown> | null>;
  onNavigate: (tab: string) => void;
  onBootstrapColab?: () => Promise<void>;
}

function formatTimestamp(ts: unknown): string {
  if (!ts) return '—';
  if (
    typeof ts === 'object' &&
    ts !== null &&
    'toDate' in ts &&
    typeof (ts as { toDate: () => Date }).toDate === 'function'
  ) {
    return (ts as { toDate: () => Date }).toDate().toLocaleString([], {
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  const d = new Date(String(ts));
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString([], { month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  health,
  healthLoading,
  healthError,
  onRefreshHealth,
  tenants,
  logs,
  isAdmin,
  userEmail,
  onQuickSend,
  onCheckStatus,
  onNavigate,
  onBootstrapColab,
}) => {
  const [quickChannel, setQuickChannel] = useState<ChannelType>('whatsapp');
  const [quickTo, setQuickTo] = useState('');
  const [quickSubject, setQuickSubject] = useState('');
  const [quickSenderEmail, setQuickSenderEmail] = useState('');
  const [quickMessage, setQuickMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [quickResult, setQuickResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [bootstrapError, setBootstrapError] = useState('');

  const totalMessages = logs.length;
  const sentCount = logs.filter((l) => l.status === 'sent' || l.status === 'delivered').length;
  const successRate = totalMessages > 0 ? Math.round((sentCount / totalMessages) * 100) : 100;
  const activeTenants = tenants.filter((t) => t.status === 'active').length;
  const totalQuotaUsed = tenants.reduce(
    (acc, t) => acc + (t.usage?.whatsapp || 0) + (t.usage?.sms || 0) + (t.usage?.email || 0),
    0
  );

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTo.trim() || !quickMessage.trim()) return;
    setSending(true);
    setQuickResult(null);
    try {
      const res = await onQuickSend({
        channel: quickChannel,
        to: quickTo.trim(),
        message: quickMessage.trim(),
        subject: quickChannel === 'email' ? quickSubject.trim() || 'Notification from SunMedX Connect' : undefined,
        tenantId: tenants[0]?.id,
        senderEmailOverride: quickChannel === 'email' && quickSenderEmail.trim() ? quickSenderEmail.trim() : undefined,
      });
      if (res.ok) {
        const msgId = String(res.data.messageId || 'sent');
        const providerSid = typeof res.data.providerMessageId === 'string' ? res.data.providerMessageId : '';
        const warningNote = res.data.logWarning ? ` (${String(res.data.logWarning)})` : '';
        const senderNote = res.data.senderEmailUsed ? ` from ${String(res.data.senderEmailUsed)}` : '';
        setQuickResult({
          ok: true,
          message: `Dispatched via ${quickChannel.toUpperCase()}${senderNote} (${msgId})${warningNote}`,
        });
        setQuickTo('');
        setQuickMessage('');
        setQuickSubject('');

        if (onCheckStatus && providerSid && (providerSid.startsWith('SM') || providerSid.startsWith('MM'))) {
          setTimeout(() => {
            void onCheckStatus(msgId, providerSid).then((statusData) => {
              if (!statusData) return;
              if (statusData.status === 'failed') {
                setQuickResult({
                  ok: false,
                  message: `Twilio carrier failed (${String(statusData.providerStatus || 'failed')}): ${String(statusData.error || statusData.errorCode || 'Delivery rejected')}`,
                });
              } else if (statusData.providerStatus) {
                setQuickResult({
                  ok: true,
                  message: `Twilio status: ${String(statusData.providerStatus)} (${providerSid})${warningNote}`,
                });
              }
            });
          }, 2500);
        }
      } else {
        setQuickResult({
          ok: false,
          message: String(res.data.error || res.data.message || 'Gateway dispatch failed'),
        });
      }
    } catch (err) {
      setQuickResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Unexpected dispatch error',
      });
    } finally {
      setSending(false);
    }
  };

  const handleBootstrap = async () => {
    if (!onBootstrapColab) return;
    setBootstrapping(true);
    setBootstrapError('');
    try {
      await onBootstrapColab();
    } catch (err) {
      setBootstrapError(err instanceof Error ? err.message : 'Unable to register SunMedX Colab tenant.');
    } finally {
      setBootstrapping(false);
    }
  };

  const providers = health?.providers;
  const selectedProvider = providers?.[quickChannel];

  return (
    <div className="space-y-6">
      {/* Bootstrap prompt for admin when no tenants exist yet */}
      {isAdmin && tenants.length === 0 && (
        <div className="bg-[#0D122B] text-white rounded-xl p-6 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-white">Initialize Primary Workspace</h2>
              <p className="text-sm text-slate-300 mt-1">
                Register SunMedX Colab as your first enterprise tenant to issue API keys and log dispatches.
              </p>
            </div>
            <button
              type="button"
              disabled={bootstrapping}
              onClick={handleBootstrap}
              className="px-4 py-2.5 text-sm font-semibold text-white bg-[#059669] hover:bg-[#047857] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {bootstrapping ? 'Creating...' : 'Create SunMedX Colab Tenant'}
            </button>
          </div>
          {bootstrapError && (
            <p className="text-xs text-rose-300 bg-rose-950/50 border border-rose-500/40 rounded-lg px-3 py-2">
              {bootstrapError}
            </p>
          )}
        </div>
      )}

      {healthError && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>Gateway API unreachable: {healthError}</span>
        </div>
      )}

      {/* Color-Coded KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Logged Dispatches</p>
            <p className="text-2xl font-bold text-[#0D122B] mt-2 font-mono tabular-nums">
              {totalMessages}
            </p>
            <p className="text-xs text-slate-500 mt-1">WhatsApp · SMS · Email</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-blue-50 text-[#0263E0] flex items-center justify-center shrink-0">
            <Zap className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Delivery Rate</p>
            <p className="text-2xl font-bold text-[#0D122B] mt-2 font-mono tabular-nums">
              {successRate}%
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {sentCount} succeeded · {totalMessages - sentCount} failed
            </p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-emerald-50 text-[#059669] flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Active Workspaces</p>
            <p className="text-2xl font-bold text-[#0D122B] mt-2 font-mono tabular-nums">
              {activeTenants}
            </p>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">
              {tenants.length} total registered
            </p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-rose-50 text-[#E11D48] flex items-center justify-center shrink-0">
            <Layers className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-slate-500">Monthly Quota Used</p>
            <p className="text-2xl font-bold text-[#0D122B] mt-2 font-mono tabular-nums">
              {totalQuotaUsed}
            </p>
            <p className="text-xs text-slate-500 mt-1">Current billing cycle</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-cyan-50 text-cyan-700 flex items-center justify-center shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Main Split: Gateway Readiness + Quick Dispatch */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Gateway Health & Channel Matrix */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-[#0263E0] flex items-center justify-center">
                  <Activity className="w-4 h-4" />
                </div>
                <h2 className="text-base font-semibold text-[#0D122B]">Gateway Health</h2>
              </div>
              <button
                type="button"
                onClick={onRefreshHealth}
                disabled={healthLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${healthLoading ? 'animate-spin' : ''}`} />
                Check
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between py-2.5 border-b border-slate-100 text-sm">
                <span className="text-slate-600">Gateway Core</span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#059669]">
                  <CheckCircle2 className="w-4 h-4" />
                  {health?.status === 'operational' ? 'Operational' : 'Checking'}
                </span>
              </div>

              <div className="flex items-center justify-between py-2.5 border-b border-slate-100 text-sm">
                <span className="inline-flex items-center gap-2.5 text-slate-800 font-medium">
                  <span className="w-7 h-7 rounded-md bg-emerald-50 text-[#059669] flex items-center justify-center">
                    <MessageSquare className="w-3.5 h-3.5" />
                  </span>
                  WhatsApp · Twilio
                </span>
                {providers?.whatsapp.configured ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059669]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Configured
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Secrets Needed
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between py-2.5 border-b border-slate-100 text-sm">
                <span className="inline-flex items-center gap-2.5 text-slate-800 font-medium">
                  <span className="w-7 h-7 rounded-md bg-blue-50 text-[#0263E0] flex items-center justify-center">
                    <Smartphone className="w-3.5 h-3.5" />
                  </span>
                  SMS · Twilio
                </span>
                {providers?.sms.configured ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059669]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Configured
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Secrets Needed
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between py-2.5 text-sm">
                <span className="inline-flex items-center gap-2.5 text-slate-800 font-medium">
                  <span className="w-7 h-7 rounded-md bg-rose-50 text-[#E11D48] flex items-center justify-center">
                    <Mail className="w-3.5 h-3.5" />
                  </span>
                  Email · Brevo
                </span>
                {providers?.email.configured ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#059669]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Configured
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                    <AlertCircle className="w-3.5 h-3.5" />
                    Secrets Needed
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono tabular-nums">
              {health?.timestamp ? `Checked ${formatTimestamp(health.timestamp)}` : 'Live probe'}
            </span>
            <button
              type="button"
              onClick={() => onNavigate('infrastructure')}
              className="inline-flex items-center gap-1 text-[#0263E0] hover:text-[#004EB3] font-semibold whitespace-nowrap cursor-pointer"
            >
              Setup guide
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Quick Send Composer */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
            <h2 className="text-base font-semibold text-[#0D122B]">Quick Dispatch</h2>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['whatsapp', 'sms', 'email'] as ChannelType[]).map((ch) => {
                const active = quickChannel === ch;
                const activeColors =
                  ch === 'whatsapp'
                    ? 'bg-[#059669] text-white'
                    : ch === 'sms'
                    ? 'bg-[#0263E0] text-white'
                    : 'bg-[#E11D48] text-white';
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setQuickChannel(ch)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active ? activeColors : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {ch === 'whatsapp' ? 'WhatsApp' : ch === 'sms' ? 'SMS' : 'Email'}
                  </button>
                );
              })}
            </div>
          </div>

          <form onSubmit={handleQuickSubmit} className="mt-4 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {quickChannel === 'email' ? 'Recipient Email' : 'Recipient Phone'}
                </label>
                <input
                  type={quickChannel === 'email' ? 'email' : 'text'}
                  required
                  value={quickTo}
                  onChange={(e) => setQuickTo(e.target.value)}
                  placeholder={quickChannel === 'email' ? 'doctor@hospital.com' : '+919876543210'}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0263E0]/20 focus:border-[#0263E0]"
                />
              </div>

              {quickChannel === 'email' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Subject
                  </label>
                  <input
                    type="text"
                    value={quickSubject}
                    onChange={(e) => setQuickSubject(e.target.value)}
                    placeholder="Lab report ready for review"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0263E0]/20 focus:border-[#0263E0]"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Active Workspace
                  </label>
                  <div className="px-3 py-2 text-sm text-slate-600 bg-slate-50 border border-slate-200 rounded-lg truncate">
                    {tenants[0]?.name || 'SunMedX Gateway'}
                  </div>
                </div>
              )}
            </div>

            {quickChannel === 'email' && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  From Email (Optional Verified Brevo Sender Override)
                </label>
                <input
                  type="email"
                  value={quickSenderEmail}
                  onChange={(e) => setQuickSenderEmail(e.target.value)}
                  placeholder={
                    health?.providers.email.senderEmail ||
                    userEmail ||
                    tenants[0]?.senderEmail ||
                    'verified-sender@yourdomain.com'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0263E0]/20 focus:border-[#0263E0]"
                />
                {health?.providers.email.senderEmail && (
                  <p className="text-xs text-slate-500 mt-1">
                    Default gateway sender: <span className="font-mono">{health.providers.email.senderEmail}</span>
                  </p>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Message Content
              </label>
              <textarea
                rows={3}
                required
                value={quickMessage}
                onChange={(e) => setQuickMessage(e.target.value)}
                placeholder="Write a message to dispatch through the gateway..."
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0263E0]/20 focus:border-[#0263E0] resize-none"
              />
            </div>

            {selectedProvider && !selectedProvider.configured && (
              <div className="p-3 rounded-lg border bg-amber-50 border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Missing gateway secret(s) for {quickChannel.toUpperCase()}:{' '}
                  <span className="font-mono font-semibold">
                    {(selectedProvider.missing || []).join(', ') || 'Check Worker secrets'}
                  </span>
                </span>
              </div>
            )}

            {quickResult && (
              <div
                className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
                  quickResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {quickResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span className="break-words">{quickResult.message}</span>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={() => onNavigate('send')}
                className="text-xs font-medium text-slate-600 hover:text-[#0263E0] whitespace-nowrap cursor-pointer"
              >
                Open bulk &amp; template composer
              </button>
              <button
                type="submit"
                disabled={sending}
                className={`inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                  quickChannel === 'whatsapp'
                    ? 'bg-[#059669] hover:bg-[#047857]'
                    : quickChannel === 'sms'
                    ? 'bg-[#0263E0] hover:bg-[#004EB3]'
                    : 'bg-[#E11D48] hover:bg-[#BE123C]'
                }`}
              >
                <Send className="w-4 h-4" />
                {sending ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Recent Logs Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-[#0D122B]">Recent Dispatches</h2>
          <button
            type="button"
            onClick={() => onNavigate('logs')}
            className="text-xs font-semibold text-[#0263E0] hover:text-[#004EB3] whitespace-nowrap cursor-pointer"
          >
            View all logs
          </button>
        </div>

        {logs.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-slate-900">No messages dispatched yet</p>
            <p className="text-xs text-slate-500 mt-1">
              Messages sent from the composer or external API keys will appear here in real time.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-6">Time</th>
                  <th className="py-2.5 px-4">Channel</th>
                  <th className="py-2.5 px-4">Recipient</th>
                  <th className="py-2.5 px-4">Workspace</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-6 text-right">Message ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {logs.slice(0, 6).map((log) => (
                  <tr key={log.messageId} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-2.5 px-6 text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
                      {formatTimestamp(log.createdAt)}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-semibold uppercase">
                      <span
                        className={
                          log.channel === 'whatsapp'
                            ? 'text-[#059669]'
                            : log.channel === 'sms'
                            ? 'text-[#0263E0]'
                            : 'text-[#E11D48]'
                        }
                      >
                        {log.channel}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-900 font-mono text-xs truncate max-w-[200px]">
                      {log.to}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 truncate max-w-[160px]">
                      {log.tenantName}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                      {log.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-[#E11D48]">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Failed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#059669]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {log.status === 'delivered' ? 'Delivered' : 'Sent'}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 px-6 text-right text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {log.messageId}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
