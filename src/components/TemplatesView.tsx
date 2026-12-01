import React, { useMemo, useState } from 'react';
import { FileText, Plus, Search, Trash2 } from 'lucide-react';
import type { ChannelType, TemplateRecord, TenantRecord } from '../types/connect';

interface TemplatesViewProps {
  templates: TemplateRecord[];
  tenants: TenantRecord[];
  onCreateTemplate: (input: {
    tenantId: string;
    name: string;
    channel: ChannelType;
    subject?: string;
    body: string;
    variables: string[];
  }) => Promise<void>;
  onDeleteTemplate: (id: string) => Promise<void>;
}

function extractVariables(body: string): string[] {
  const matches = body.match(/\{([a-zA-Z0-9_]+)\}/g) || [];
  const unique = Array.from(new Set(matches.map((m) => m.slice(1, -1))));
  return unique.slice(0, 20);
}

export const TemplatesView: React.FC<TemplatesViewProps> = ({
  templates,
  tenants,
  onCreateTemplate,
  onDeleteTemplate,
}) => {
  const [filterChannel, setFilterChannel] = useState<'all' | ChannelType>('all');
  const [search, setSearch] = useState('');

  const [tenantId, setTenantId] = useState(tenants[0]?.id || '');
  const [name, setName] = useState('');
  const [channel, setChannel] = useState<ChannelType>('whatsapp');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const detectedVars = useMemo(() => extractVariables(body), [body]);

  const filtered = useMemo(() => {
    return templates.filter((t) => {
      const matchesChannel = filterChannel === 'all' || t.channel === filterChannel;
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q || t.name.toLowerCase().includes(q) || t.body.toLowerCase().includes(q);
      return matchesChannel && matchesSearch;
    });
  }, [templates, filterChannel, search]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const resolvedTenantId = tenantId || tenants[0]?.id;
    if (!resolvedTenantId) {
      setErrorMsg('Register at least one tenant workspace before creating templates.');
      return;
    }
    setSaving(true);
    try {
      await onCreateTemplate({
        tenantId: resolvedTenantId,
        name: name.trim().slice(0, 120),
        channel,
        subject: channel === 'email' && subject.trim() ? subject.trim().slice(0, 200) : undefined,
        body: body.trim().slice(0, 4000),
        variables: detectedVars,
      });
      setName('');
      setSubject('');
      setBody('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save template.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Create Template Form */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center gap-2 pb-4 border-b border-slate-100">
          <Plus className="w-4 h-4 text-cyan-600" />
          <h2 className="text-base font-semibold text-slate-900">Create Template</h2>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Workspace</label>
            <select
              value={tenantId || tenants[0]?.id || ''}
              onChange={(e) => setTenantId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-cyan-600"
            >
              {tenants.length === 0 ? (
                <option value="">No workspace available</option>
              ) : (
                tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Template Name
              </label>
              <input
                type="text"
                required
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Hypothesis Alert"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value as ChannelType)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-cyan-600"
              >
                <option value="whatsapp">WhatsApp</option>
                <option value="sms">SMS</option>
                <option value="email">Email</option>
              </select>
            </div>
          </div>

          {channel === 'email' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Subject Line
              </label>
              <input
                type="text"
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Update for {clinicianName}"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              Body (use {'{variable}'} placeholders)
            </label>
            <textarea
              rows={5}
              required
              maxLength={4000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Hello {name}, your clinical review for {studyTitle} is ready."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
            />
            {detectedVars.length > 0 && (
              <p className="text-xs text-slate-500 mt-1.5 font-mono">
                Detected variables: {detectedVars.map((v) => `{${v}}`).join(' · ')}
              </p>
            )}
          </div>

          {errorMsg && <p className="text-xs text-red-700">{errorMsg}</p>}

          <button
            type="submit"
            disabled={saving || tenants.length === 0}
            className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0263E0] hover:bg-[#004EB3] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Template'}
          </button>
        </form>
      </div>

      {/* Templates Directory */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['all', 'whatsapp', 'sms', 'email'] as const).map((ch) => (
              <button
                key={ch}
                type="button"
                onClick={() => setFilterChannel(ch)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filterChannel === ch ? 'bg-white text-[#0D122B] shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {ch === 'all' ? 'All' : ch === 'whatsapp' ? 'WhatsApp' : ch === 'sms' ? 'SMS' : 'Email'}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[180px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search templates..."
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">No templates saved</p>
            <p className="text-xs text-slate-500 mt-1">
              Create reusable WhatsApp, SMS, or Email templates with dynamic variables.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((tmpl) => (
              <div key={tmpl.id} className="p-5 hover:bg-slate-50/60 transition-colors">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#0D122B] truncate">{tmpl.name}</h3>
                    <div className="flex items-center gap-2 text-xs text-slate-500 mt-1">
                      <span
                        className={`uppercase font-semibold ${
                          tmpl.channel === 'whatsapp'
                            ? 'text-[#059669]'
                            : tmpl.channel === 'sms'
                            ? 'text-[#0263E0]'
                            : 'text-[#E11D48]'
                        }`}
                      >
                        {tmpl.channel}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{tmpl.id}</span>
                      {tmpl.variables.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{tmpl.variables.length} variables</span>
                        </>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDeleteTemplate(tmpl.id)}
                    className="p-1.5 text-slate-400 hover:text-red-700 rounded-md hover:bg-red-50 transition-colors cursor-pointer"
                    aria-label={`Delete ${tmpl.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {tmpl.subject && (
                  <p className="text-xs text-slate-600 mt-2">Subject: {tmpl.subject}</p>
                )}
                <p className="text-sm text-slate-700 mt-2 whitespace-pre-wrap leading-relaxed">
                  {tmpl.body}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
