import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Mail,
  MessageSquare,
  Send,
  Smartphone,
  Users,
} from 'lucide-react';
import type { ChannelType, GatewayHealthResponse, TemplateRecord, TenantRecord } from '../types/connect';

interface SendMessageViewProps {
  health?: GatewayHealthResponse | null;
  tenants: TenantRecord[];
  templates: TemplateRecord[];
  userEmail?: string;
  onSendSingle: (payload: {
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
  }) => Promise<{ ok: boolean; data: Record<string, unknown> }>;
  onSendBulk: (payload: {
    channel: ChannelType;
    recipients: string[];
    subject?: string;
    message: string;
    tenantId?: string;
    senderEmailOverride?: string;
  }) => Promise<{ ok: boolean; data: Record<string, unknown> }>;
  onCheckStatus?: (messageId: string, providerMessageId: string) => Promise<Record<string, unknown> | null>;
}

function interpolateTemplate(body: string, values: Record<string, string>): string {
  let out = body;
  for (const [k, v] of Object.entries(values)) {
    out = out.replaceAll(`{${k}}`, v || `{${k}}`);
  }
  return out;
}

export const SendMessageView: React.FC<SendMessageViewProps> = ({
  health,
  tenants,
  templates,
  userEmail,
  onSendSingle,
  onSendBulk,
  onCheckStatus,
}) => {
  const [mode, setMode] = useState<'single' | 'bulk'>('single');
  const [channel, setChannel] = useState<ChannelType>('whatsapp');
  const [selectedTenantId, setSelectedTenantId] = useState<string>(tenants[0]?.id || '');
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>('');
  const [templateParams, setTemplateParams] = useState<Record<string, string>>({});

  const [to, setTo] = useState('');
  const [toName, setToName] = useState('');
  const [bulkRecipientsText, setBulkRecipientsText] = useState('');
  const [subject, setSubject] = useState('');
  const [senderEmailOverride, setSenderEmailOverride] = useState('');
  const [message, setMessage] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [contentSid, setContentSid] = useState('');
  const [contentVariables, setContentVariables] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [apiResponse, setApiResponse] = useState<{ ok: boolean; payload: Record<string, unknown> } | null>(null);

  const channelTemplates = useMemo(
    () => templates.filter((t) => t.channel === channel),
    [templates, channel]
  );

  const activeTemplate = useMemo(
    () => channelTemplates.find((t) => t.id === selectedTemplateId) || null,
    [channelTemplates, selectedTemplateId]
  );

  const resolvedPreview = useMemo(() => {
    if (!activeTemplate) return message;
    return interpolateTemplate(activeTemplate.body, templateParams);
  }, [activeTemplate, templateParams, message]);

  const handleSelectTemplate = (tmplId: string) => {
    setSelectedTemplateId(tmplId);
    const tmpl = channelTemplates.find((t) => t.id === tmplId);
    if (tmpl) {
      setMessage(tmpl.body);
      if (tmpl.subject) setSubject(tmpl.subject);
      const nextParams: Record<string, string> = {};
      tmpl.variables.forEach((v) => {
        nextParams[v] = '';
      });
      setTemplateParams(nextParams);
    }
  };

  const handleVerifyCarrierStatus = async (messageId: string, providerMessageId: string) => {
    if (!onCheckStatus || !providerMessageId) return;
    setCheckingStatus(true);
    try {
      const statusData = await onCheckStatus(messageId, providerMessageId);
      if (statusData) {
        setApiResponse((prev) => ({
          ok: statusData.status !== 'failed',
          payload: {
            ...(prev?.payload || {}),
            carrierCheck: statusData,
          },
        }));
      }
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalMessage = activeTemplate ? resolvedPreview : message;
    const hasContentSid = channel === 'whatsapp' && mode === 'single' && contentSid.trim().length > 0;
    if (!finalMessage.trim() && !hasContentSid) return;

    setSubmitting(true);
    setApiResponse(null);
    try {
      const tenantId = selectedTenantId || tenants[0]?.id;
      const fromOverride = channel === 'email' && senderEmailOverride.trim() ? senderEmailOverride.trim() : undefined;
      if (mode === 'single') {
        const res = await onSendSingle({
          channel,
          to: to.trim(),
          toName: toName.trim() || undefined,
          subject: channel === 'email' ? subject.trim() || 'Notification from SunMedX Connect' : undefined,
          message: finalMessage.trim(),
          mediaUrl: channel === 'whatsapp' && mediaUrl.trim() ? mediaUrl.trim() : undefined,
          tenantId,
          senderEmailOverride: fromOverride,
          contentSid: hasContentSid ? contentSid.trim() : undefined,
          contentVariables: hasContentSid && contentVariables.trim() ? contentVariables.trim() : undefined,
        });
        setApiResponse({ ok: res.ok, payload: res.data });

        const msgId = String(res.data.messageId || '');
        const providerSid = typeof res.data.providerMessageId === 'string' ? res.data.providerMessageId : '';
        if (res.ok && onCheckStatus && providerSid && (providerSid.startsWith('SM') || providerSid.startsWith('MM'))) {
          setTimeout(() => {
            void handleVerifyCarrierStatus(msgId, providerSid);
          }, 2500);
        }
      } else {
        const recipients = bulkRecipientsText
          .split(/[\n,]+/)
          .map((item) => item.trim())
          .filter(Boolean);
        const res = await onSendBulk({
          channel,
          recipients,
          subject: channel === 'email' ? subject.trim() || 'Notification from SunMedX Connect' : undefined,
          message: finalMessage.trim(),
          tenantId,
          senderEmailOverride: fromOverride,
        });
        setApiResponse({ ok: res.ok, payload: res.data });
      }
    } catch (err) {
      setApiResponse({
        ok: false,
        payload: {
          error: err instanceof Error ? err.message : 'Unexpected gateway dispatch error',
        },
      });
    } finally {
      setSubmitting(false);
    }
  };

  const selectedProvider = health?.providers?.[channel];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Composer Form */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Message Composer</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Dispatch single alerts or batch campaigns across Twilio and Brevo.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              Single
            </button>
            <button
              type="button"
              onClick={() => setMode('bulk')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'bulk' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Bulk (Max 50)
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {/* Channel Tabs */}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-2">Delivery Channel</label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare },
                  { id: 'sms', label: 'SMS', icon: Smartphone },
                  { id: 'email', label: 'Email', icon: Mail },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setChannel(id);
                    setSelectedTemplateId('');
                  }}
                  className={`flex items-center justify-center gap-2 py-2.5 px-3 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    channel === id
                      ? id === 'whatsapp'
                        ? 'bg-[#059669] text-white border-[#059669]'
                        : id === 'sms'
                        ? 'bg-[#0263E0] text-white border-[#0263E0]'
                        : 'bg-[#E11D48] text-white border-[#E11D48]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Workspace</label>
              <select
                value={selectedTenantId || tenants[0]?.id || ''}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
              >
                {tenants.length === 0 ? (
                  <option value="">SunMedX Gateway (No workspace registered)</option>
                ) : (
                  tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.plan})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Template (Optional)
              </label>
              <select
                value={selectedTemplateId}
                onChange={(e) => handleSelectTemplate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
              >
                <option value="">Custom message</option>
                {channelTemplates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mode === 'single' ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  {channel === 'email' ? 'Recipient Email' : 'Recipient Phone'}
                </label>
                <input
                  type={channel === 'email' ? 'email' : 'text'}
                  required
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  placeholder={channel === 'email' ? 'clinician@hospital.org' : '+919876543210'}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
                />
              </div>
              {channel === 'email' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Recipient Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={toName}
                    onChange={(e) => setToName(e.target.value)}
                    placeholder="Dr. Ananya Rao"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
                  />
                </div>
              )}
              {channel === 'whatsapp' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Media URL (Optional HTTPS)
                  </label>
                  <input
                    type="url"
                    value={mediaUrl}
                    onChange={(e) => setMediaUrl(e.target.value)}
                    placeholder="https://connect.sunmedx.com/report.pdf"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
                  />
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Recipients (comma or newline separated, max 50)
              </label>
              <textarea
                rows={3}
                required
                value={bulkRecipientsText}
                onChange={(e) => setBulkRecipientsText(e.target.value)}
                placeholder={
                  channel === 'email'
                    ? 'lead1@clinic.com, lead2@clinic.com'
                    : '+919876543210\n+918765432109'
                }
                className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
              />
            </div>
          )}

          {channel === 'email' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Email Subject</label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Urgent Case Update · SunMedX Colab"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  From Email (Optional Brevo Verified Sender)
                </label>
                <input
                  type="email"
                  value={senderEmailOverride}
                  onChange={(e) => setSenderEmailOverride(e.target.value)}
                  placeholder={
                    health?.providers.email.senderEmail ||
                    userEmail ||
                    tenants[0]?.senderEmail ||
                    'verified-sender@yourdomain.com'
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
                />
                {health?.providers.email.senderEmail && (
                  <p className="text-xs text-slate-500 mt-1">
                    Default gateway sender: <span className="font-mono">{health.providers.email.senderEmail}</span>
                  </p>
                )}
              </div>
            </div>
          )}

          {channel === 'whatsapp' && mode === 'single' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-3.5 bg-emerald-50/50 border border-emerald-200/80 rounded-lg">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Twilio ContentSid (Optional Template)
                </label>
                <input
                  type="text"
                  value={contentSid}
                  onChange={(e) => setContentSid(e.target.value)}
                  placeholder="HXxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#059669]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  ContentVariables JSON (Optional)
                </label>
                <input
                  type="text"
                  value={contentVariables}
                  onChange={(e) => setContentVariables(e.target.value)}
                  placeholder='{"1":"Dr. Rao","2":"10:30 AM"}'
                  className="w-full px-3 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md focus:outline-none focus:border-[#059669]"
                />
              </div>
            </div>
          )}

          {activeTemplate && activeTemplate.variables.length > 0 && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3">
              <p className="text-xs font-medium text-slate-700">Template Variables</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {activeTemplate.variables.map((v) => (
                  <div key={v}>
                    <label className="block text-xs font-mono text-slate-600 mb-1">{`{${v}}`}</label>
                    <input
                      type="text"
                      value={templateParams[v] || ''}
                      onChange={(e) => setTemplateParams((prev) => ({ ...prev, [v]: e.target.value }))}
                      placeholder={`Value for ${v}`}
                      className="w-full px-2.5 py-1.5 text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:border-cyan-600"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-medium text-slate-700">Message Body</label>
              {channel === 'sms' && (
                <span className="text-xs font-mono text-slate-500 tabular-nums">
                  {resolvedPreview.length}/160 chars
                </span>
              )}
            </div>
            <textarea
              rows={4}
              required={!(channel === 'whatsapp' && mode === 'single' && contentSid.trim().length > 0)}
              value={activeTemplate ? resolvedPreview : message}
              onChange={(e) => {
                setSelectedTemplateId('');
                setMessage(e.target.value);
              }}
              placeholder="Enter the message payload..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-cyan-500/30 focus:border-cyan-600"
            />
          </div>

          {selectedProvider && !selectedProvider.configured && (
            <div className="p-3 rounded-lg border bg-amber-50 border-amber-200 text-xs text-amber-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Gateway reports missing secret(s) for {channel.toUpperCase()}:{' '}
                <span className="font-mono font-semibold">
                  {(selectedProvider.missing || []).join(', ') || 'Check Worker secrets'}
                </span>
              </span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className={`inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
                channel === 'whatsapp'
                  ? 'bg-[#059669] hover:bg-[#047857]'
                  : channel === 'sms'
                  ? 'bg-[#0263E0] hover:bg-[#004EB3]'
                  : 'bg-[#E11D48] hover:bg-[#BE123C]'
              }`}
            >
              <Send className="w-4 h-4" />
              {submitting
                ? 'Dispatching...'
                : mode === 'single'
                ? `Dispatch ${channel === 'whatsapp' ? 'WhatsApp' : channel === 'sms' ? 'SMS' : 'Email'}`
                : 'Dispatch Bulk Batch'}
            </button>
          </div>
        </form>
      </div>

      {/* Live Payload & Response Inspector */}
      <div className="lg:col-span-5 space-y-6">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <h3 className="text-sm font-semibold text-[#0D122B] pb-3 border-b border-slate-100">
            Endpoint Preview
          </h3>
          <p className="text-xs font-mono text-[#0263E0] mt-3">
            POST {mode === 'single' ? `/api/send/${channel}` : '/api/send/bulk'}
          </p>
          <pre className="mt-3 p-4 bg-[#0D122B] text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
            {JSON.stringify(
              mode === 'single'
                ? {
                    to: to || (channel === 'email' ? 'user@hospital.com' : '+919876543210'),
                    ...(channel === 'email' ? { subject: subject || 'Notification' } : {}),
                    message: resolvedPreview || 'Your message payload...',
                  }
                : {
                    channel,
                    recipients: bulkRecipientsText
                      .split(/[\n,]+/)
                      .map((r) => r.trim())
                      .filter(Boolean)
                      .slice(0, 5),
                    message: resolvedPreview || 'Batch message payload...',
                  },
              null,
              2
            )}
          </pre>
        </div>

        {apiResponse && (
          <div className="bg-white border border-slate-200 rounded-xl p-6">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                {apiResponse.ok ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-700" />
                )}
                <h3 className="text-sm font-semibold text-slate-900">
                  {apiResponse.ok ? 'Gateway Response (200 OK)' : 'Gateway Notice'}
                </h3>
              </div>
              {onCheckStatus &&
                typeof apiResponse.payload.providerMessageId === 'string' &&
                (apiResponse.payload.providerMessageId.startsWith('SM') ||
                  apiResponse.payload.providerMessageId.startsWith('MM')) && (
                  <button
                    type="button"
                    disabled={checkingStatus}
                    onClick={() =>
                      void handleVerifyCarrierStatus(
                        String(apiResponse.payload.messageId || ''),
                        String(apiResponse.payload.providerMessageId)
                      )
                    }
                    className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer disabled:opacity-50"
                  >
                    {checkingStatus ? 'Checking...' : 'Check Carrier Status'}
                  </button>
                )}
            </div>
            <pre className="mt-3 p-4 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
              {JSON.stringify(apiResponse.payload, null, 2)}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
