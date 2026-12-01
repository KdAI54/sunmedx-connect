import React, { useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { PLAN_LIMITS_MAP, type PlanType, type TenantRecord } from '../types/connect';

interface AdminTenantsViewProps {
  tenants: TenantRecord[];
  onRegisterTenant: (input: {
    name: string;
    email: string;
    plan: PlanType;
    domain?: string;
    senderName: string;
    senderEmail: string;
    ownerUid?: string;
  }) => Promise<{ rawApiKey: string; tenantName: string }>;
  onRotateKey: (tenant: TenantRecord) => Promise<{ rawApiKey: string }>;
  onToggleStatus: (tenant: TenantRecord) => Promise<void>;
  onGrantAdmin: (uid: string, email: string) => Promise<void>;
}

export const AdminTenantsView: React.FC<AdminTenantsViewProps> = ({
  tenants,
  onRegisterTenant,
  onRotateKey,
  onToggleStatus,
  onGrantAdmin,
}) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [plan, setPlan] = useState<PlanType>('growth');
  const [domain, setDomain] = useState('');
  const [senderName, setSenderName] = useState('');
  const [senderEmail, setSenderEmail] = useState('');
  const [ownerUid, setOwnerUid] = useState('');
  const [registering, setRegistering] = useState(false);

  const [revealedKey, setRevealedKey] = useState<{ label: string; key: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [adminUid, setAdminUid] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [grantStatus, setGrantStatus] = useState('');

  const applyPreset = (preset: 'colab' | 'academy') => {
    if (preset === 'colab') {
      setName('SunMedX Colab');
      setEmail('ops@sunmedx.com');
      setPlan('enterprise');
      setDomain('colab.sunmedx.com');
      setSenderName('SunMedX Colab');
      setSenderEmail('noreply@sunmedx.com');
    } else {
      setName('SunMedX Academy');
      setEmail('academy@sunmedx.com');
      setPlan('enterprise');
      setDomain('academy.sunmedx.com');
      setSenderName('SunMedX Academy');
      setSenderEmail('academy@sunmedx.com');
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setRegistering(true);
    try {
      const res = await onRegisterTenant({
        name: name.trim(),
        email: email.trim(),
        plan,
        domain: domain.trim() || undefined,
        senderName: senderName.trim() || name.trim(),
        senderEmail: senderEmail.trim() || email.trim(),
        ownerUid: ownerUid.trim() || undefined,
      });
      setRevealedKey({ label: res.tenantName, key: res.rawApiKey });
      setName('');
      setEmail('');
      setDomain('');
      setSenderName('');
      setSenderEmail('');
      setOwnerUid('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to register tenant');
    } finally {
      setRegistering(false);
    }
  };

  const handleRotate = async (tenant: TenantRecord) => {
    setErrorMsg('');
    try {
      const res = await onRotateKey(tenant);
      setRevealedKey({ label: `${tenant.name} (Rotated)`, key: res.rawApiKey });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to rotate API key');
    }
  };

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(true);
    setTimeout(() => setCopiedKey(false), 1800);
  };

  const handleGrantAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGrantStatus('');
    try {
      await onGrantAdmin(adminUid.trim(), adminEmail.trim());
      setGrantStatus(`Admin role granted to ${adminEmail.trim()}`);
      setAdminUid('');
      setAdminEmail('');
    } catch (err) {
      setGrantStatus(err instanceof Error ? err.message : 'Unable to grant admin role');
    }
  };

  return (
    <div className="space-y-6">
      {/* One-time API key reveal banner */}
      {revealedKey && (
        <div className="bg-[#0D122B] text-white rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium text-emerald-400">
              One-Time API Key · {revealedKey.label}
            </p>
            <p className="text-sm font-mono text-white mt-1 break-all">{revealedKey.key}</p>
            <p className="text-xs text-slate-300 mt-1">
              Copy this key now. Only a masked preview and SHA-256 hash are persisted.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopy(revealedKey.key)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-[#059669] hover:bg-[#047857] text-white rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              {copiedKey ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedKey ? 'Copied' : 'Copy Key'}
            </button>
            <button
              type="button"
              onClick={() => setRevealedKey(null)}
              className="px-3 py-2 text-xs font-medium text-slate-300 hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Register Tenant Form */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div>
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#0263E0]" />
                <h2 className="text-base font-semibold text-[#0D122B]">Register Tenant</h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyPreset('colab')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Colab Preset
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('academy')}
                  className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                >
                  Academy Preset
                </button>
              </div>
            </div>

            <form onSubmit={handleRegister} className="mt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Organization Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={120}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Apollo Hospital"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Contact Email
                  </label>
                  <input
                    type="email"
                    required
                    maxLength={180}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="it@hospital.com"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Plan Tier</label>
                  <select
                    value={plan}
                    onChange={(e) => setPlan(e.target.value as PlanType)}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-[#0263E0]"
                  >
                    {Object.entries(PLAN_LIMITS_MAP).map(([key, cfg]) => (
                      <option key={key} value={key}>
                        {cfg.label} — {cfg.audience}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Allowed Domain (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={180}
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                    placeholder="colab.sunmedx.com"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Sender Name
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="SunMedX Colab"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Sender Email
                  </label>
                  <input
                    type="email"
                    maxLength={180}
                    value={senderEmail}
                    onChange={(e) => setSenderEmail(e.target.value)}
                    placeholder="noreply@sunmedx.com"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Assign Owner UID (Optional)
                </label>
                <input
                  type="text"
                  maxLength={128}
                  value={ownerUid}
                  onChange={(e) => setOwnerUid(e.target.value)}
                  placeholder="Defaults to current admin UID"
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-[#0263E0]"
                />
              </div>

              {errorMsg && <p className="text-xs text-rose-700">{errorMsg}</p>}

              <button
                type="submit"
                disabled={registering}
                className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0263E0] hover:bg-[#004EB3] rounded-lg transition-colors cursor-pointer disabled:opacity-50"
              >
                {registering ? 'Generating Key...' : 'Register Tenant & Issue API Key'}
              </button>
            </form>
          </div>

          {/* Admin Delegation */}
          <div className="pt-5 border-t border-slate-200">
            <div className="flex items-center gap-2 mb-3">
              <ShieldCheck className="w-4 h-4 text-slate-700" />
              <h3 className="text-sm font-semibold text-slate-900">Delegate Admin Access</h3>
            </div>
            <form onSubmit={handleGrantAdminSubmit} className="space-y-3">
              <input
                type="text"
                required
                value={adminUid}
                onChange={(e) => setAdminUid(e.target.value)}
                placeholder="Firebase User UID"
                className="w-full px-3 py-1.5 text-sm font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
              />
              <input
                type="email"
                required
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                placeholder="colleague@sunmedx.com"
                className="w-full px-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
              />
              {grantStatus && <p className="text-xs text-slate-600">{grantStatus}</p>}
              <button
                type="submit"
                className="w-full py-2 px-3 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                Grant Admin Role
              </button>
            </form>
          </div>
        </div>

        {/* Registered Tenants Table */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Registered Tenants</h2>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              {tenants.length} workspaces
            </span>
          </div>

          {tenants.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <KeyRound className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm font-medium text-slate-900">No tenants registered yet</p>
              <p className="text-xs text-slate-500 mt-1">
                Use the Colab or Academy preset or register a custom hospital tenant.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {tenants.map((tenant) => {
                const totalUsed =
                  (tenant.usage?.whatsapp || 0) +
                  (tenant.usage?.sms || 0) +
                  (tenant.usage?.email || 0);
                const totalLimit =
                  (tenant.limits?.whatsapp || 0) +
                  (tenant.limits?.sms || 0) +
                  (tenant.limits?.email || 0);
                const pct = totalLimit > 0 ? Math.min(100, Math.round((totalUsed / totalLimit) * 100)) : 0;

                return (
                  <div key={tenant.id} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900 truncate">
                          {tenant.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                          <span className="capitalize font-medium text-slate-700">{tenant.plan}</span>
                          <span aria-hidden="true">·</span>
                          <span>{tenant.email}</span>
                          {tenant.domain && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{tenant.domain}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRotate(tenant)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5" />
                          Rotate Key
                        </button>
                        <button
                          type="button"
                          onClick={() => void onToggleStatus(tenant)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                            tenant.status === 'active'
                              ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                              : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                          }`}
                        >
                          {tenant.status === 'active' ? (
                            <>
                              <PauseCircle className="w-3.5 h-3.5" />
                              Suspend
                            </>
                          ) : (
                            <>
                              <PlayCircle className="w-3.5 h-3.5" />
                              Activate
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 text-xs pt-1">
                      <div className="font-mono text-slate-600">
                        Key: {tenant.keyPreview} · Status:{' '}
                        <span
                          className={
                            tenant.status === 'active' ? 'text-emerald-700 font-medium' : 'text-red-700 font-medium'
                          }
                        >
                          {tenant.status}
                        </span>
                      </div>
                      <div className="font-mono text-slate-500 tabular-nums">
                        WA {tenant.usage?.whatsapp || 0}/{tenant.limits?.whatsapp || 0} · SMS{' '}
                        {tenant.usage?.sms || 0}/{tenant.limits?.sms || 0} · Email{' '}
                        {tenant.usage?.email || 0}/{tenant.limits?.email || 0}
                      </div>
                    </div>

                    <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0263E0] transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
