import React, { useState } from 'react';
import { Check, CheckCircle2, Cloud, Copy, Database, GitBranch, Terminal, AlertCircle } from 'lucide-react';
import { FIREBASE_META } from '../lib/firebase';
import type { GatewayHealthResponse } from '../types/connect';

interface InfrastructureViewProps {
  health: GatewayHealthResponse | null;
  onRefreshHealth: () => void;
}

export const InfrastructureView: React.FC<InfrastructureViewProps> = ({
  health,
  onRefreshHealth,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://connect.sunmedx.com';

  const curlSnippet = `curl -X POST ${originUrl}/api/send/whatsapp \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: YOUR_TENANT_API_KEY" \\
  -d '{
    "to": "+919876543210",
    "message": "Alert from SunMedX Connect"
  }'`;

  const handleCopy = async (id: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  return (
    <div className="space-y-6">
      {/* Three Infrastructure Pillars */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-3 text-[#0D122B]">
            <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Database className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold">Firebase</h2>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Google Authentication + Firestore real-time persistence
          </p>
          <dl className="mt-4 space-y-2 text-xs">
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Project ID</dt>
              <dd className="font-mono text-slate-900 truncate">{FIREBASE_META.projectId}</dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Database ID</dt>
              <dd className="font-mono text-slate-900 truncate max-w-[170px]">
                {FIREBASE_META.firestoreDatabaseId}
              </dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Security Rules</dt>
              <dd className="inline-flex items-center gap-1 text-[#059669] font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Deployed
              </dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5">
              <dt className="text-slate-500">Auth Console</dt>
              <dd>
                <a
                  href={`https://console.firebase.google.com/project/${FIREBASE_META.projectId}/authentication/settings`}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[#0263E0] hover:underline"
                >
                  Authorized Domains
                </a>
              </dd>
            </div>
          </dl>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-3 text-[#0D122B]">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-[#0263E0] flex items-center justify-center shrink-0">
              <Cloud className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold">Cloudflare Worker + Assets</h2>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Single unified deployment for SPA (./dist) and /api/* Worker
          </p>
          <dl className="mt-4 space-y-2 text-xs">
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Worker Entry</dt>
              <dd className="font-mono text-slate-900">worker.js</dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">KV Namespaces</dt>
              <dd className="font-mono text-slate-900">TENANTS · RATE_LIMITS</dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5">
              <dt className="text-slate-500">Deploy Command</dt>
              <dd className="font-mono text-slate-900">npx wrangler deploy</dd>
            </div>
          </dl>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center gap-3 text-[#0D122B]">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-[#059669] flex items-center justify-center shrink-0">
              <GitBranch className="w-4 h-4" />
            </div>
            <h2 className="text-base font-semibold">GitHub CI/CD</h2>
          </div>
          <p className="text-xs text-slate-500 mt-2">
            Automated build and deployment to Cloudflare Workers on push to main
          </p>
          <dl className="mt-4 space-y-2 text-xs">
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">Workflow File</dt>
              <dd className="font-mono text-slate-900">.github/workflows/deploy.yml</dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
              <dt className="text-slate-500">GitHub Secrets</dt>
              <dd className="font-mono text-slate-900">CF_API_TOKEN · CF_ACCOUNT_ID</dd>
            </div>
            <div className="flex justify-between gap-2 py-1.5">
              <dt className="text-slate-500">Build Output</dt>
              <dd className="font-mono text-slate-900">npm run build → dist/</dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Required Secrets Status */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-base font-semibold text-[#0D122B]">Server-Side Provider Secrets</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Secrets are read strictly on the server via environment variables or Cloudflare encrypted secrets.
            </p>
          </div>
          <button
            type="button"
            onClick={onRefreshHealth}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            Re-verify
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4 text-xs">
          <div className="p-4 bg-emerald-50/50 border border-emerald-200/80 rounded-lg">
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold text-[#0D122B]">WhatsApp (Twilio)</span>
              {health?.providers.whatsapp.configured ? (
                <span className="inline-flex items-center gap-1 text-[#059669] font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" /> Unconfigured
                </span>
              )}
            </div>
            <p className="font-mono text-slate-600 leading-relaxed">
              TWILIO_ACCOUNT_SID
              <br />
              TWILIO_AUTH_TOKEN
              <br />
              TWILIO_WHATSAPP_NUMBER
            </p>
          </div>

          <div className="p-4 bg-blue-50/50 border border-blue-200/80 rounded-lg">
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold text-[#0D122B]">SMS (Twilio)</span>
              {health?.providers.sms.configured ? (
                <span className="inline-flex items-center gap-1 text-[#059669] font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" /> Unconfigured
                </span>
              )}
            </div>
            <p className="font-mono text-slate-600 leading-relaxed">
              TWILIO_ACCOUNT_SID
              <br />
              TWILIO_AUTH_TOKEN
              <br />
              TWILIO_SMS_NUMBER
            </p>
          </div>

          <div className="p-4 bg-rose-50/50 border border-rose-200/80 rounded-lg">
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold text-[#0D122B]">Email (Brevo)</span>
              {health?.providers.email.configured ? (
                <span className="inline-flex items-center gap-1 text-[#059669] font-medium">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Ready
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                  <AlertCircle className="w-3.5 h-3.5" /> Unconfigured
                </span>
              )}
            </div>
            <p className="font-mono text-slate-600 leading-relaxed">
              BREVO_API_KEY
              <br />
              BREVO_SENDER_EMAIL
              <br />
              MASTER_ADMIN_KEY
            </p>
          </div>
        </div>
      </div>

      {/* API Integration Snippet */}
      <div className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[#0263E0]" />
            <h2 className="text-base font-semibold text-[#0D122B]">API Quick Integration</h2>
          </div>
          <button
            type="button"
            onClick={() => void handleCopy('curl', curlSnippet)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            {copiedId === 'curl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copiedId === 'curl' ? 'Copied' : 'Copy cURL'}
          </button>
        </div>
        <pre className="mt-4 p-4 bg-[#0D122B] text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
          {curlSnippet}
        </pre>
      </div>
    </div>
  );
};
