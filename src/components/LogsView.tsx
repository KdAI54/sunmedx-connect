import React, { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, RefreshCw, Search } from 'lucide-react';
import type { ChannelType, ConnectLogRecord, LogStatus } from '../types/connect';

interface LogsViewProps {
  logs: ConnectLogRecord[];
  onCheckStatus?: (messageId: string, providerMessageId: string) => Promise<Record<string, unknown> | null>;
}

function formatTime(ts: unknown): string {
  if (!ts) return '—';
  if (typeof ts === 'object' && ts !== null && 'toDate' in ts && typeof (ts as { toDate: () => Date }).toDate === 'function') {
    return (ts as { toDate: () => Date }).toDate().toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }
  const d = new Date(String(ts));
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

export const LogsView: React.FC<LogsViewProps> = ({ logs, onCheckStatus }) => {
  const [channelFilter, setChannelFilter] = useState<'all' | ChannelType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | LogStatus>('all');
  const [search, setSearch] = useState('');
  const [selectedLog, setSelectedLog] = useState<ConnectLogRecord | null>(null);
  const [liveStatus, setLiveStatus] = useState<Record<string, unknown> | null>(null);
  const [checking, setChecking] = useState(false);

  const handleCheck = async (log: ConnectLogRecord) => {
    if (!onCheckStatus || !log.providerMessageId) return;
    setChecking(true);
    setLiveStatus(null);
    try {
      const res = await onCheckStatus(log.messageId, log.providerMessageId);
      if (res) setLiveStatus(res);
    } finally {
      setChecking(false);
    }
  };

  const filtered = useMemo(() => {
    return logs.filter((log) => {
      if (channelFilter !== 'all' && log.channel !== channelFilter) return false;
      if (statusFilter !== 'all' && log.status !== statusFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        log.to.toLowerCase().includes(q) ||
        log.messageId.toLowerCase().includes(q) ||
        log.tenantName.toLowerCase().includes(q)
      );
    });
  }, [logs, channelFilter, statusFilter, search]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'whatsapp', 'sms', 'email'] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setChannelFilter(ch)}
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    channelFilter === ch
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ch === 'all' ? 'All Channels' : ch === 'whatsapp' ? 'WhatsApp' : ch === 'sms' ? 'SMS' : 'Email'}
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | LogStatus)}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
            >
              <option value="all">All Statuses</option>
              <option value="sent">Sent</option>
              <option value="delivered">Delivered</option>
              <option value="failed">Failed</option>
            </select>
          </div>

          <div className="relative min-w-[220px] flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter recipient, workspace, ID..."
              className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-cyan-600"
            />
          </div>
        </div>

        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">No matching logs</p>
            <p className="text-xs text-slate-500 mt-1">
              Adjust your filters or dispatch a message to generate audit entries.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-6">Timestamp</th>
                  <th className="py-2.5 px-4">Channel</th>
                  <th className="py-2.5 px-4">Recipient</th>
                  <th className="py-2.5 px-4">Workspace</th>
                  <th className="py-2.5 px-4">Provider</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-6 text-right">Message ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((log) => (
                  <tr
                    key={log.messageId}
                    onClick={() => setSelectedLog(log)}
                    className={`cursor-pointer transition-colors ${
                      selectedLog?.messageId === log.messageId ? 'bg-cyan-50/50' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="py-2.5 px-6 text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                      {formatTime(log.createdAt)}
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
                    <td className="py-2.5 px-4 text-xs font-mono text-slate-900 truncate max-w-[200px]">
                      {log.to}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 truncate max-w-[160px]">
                      {log.tenantName}
                    </td>
                    <td className="py-2.5 px-4 text-xs text-slate-600 capitalize">{log.provider}</td>
                    <td className="py-2.5 px-4 text-xs font-medium whitespace-nowrap">
                      {log.status === 'failed' ? (
                        <span className="inline-flex items-center gap-1 text-red-700">
                          <AlertCircle className="w-3.5 h-3.5" />
                          Failed
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700">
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

      {selectedLog && (
        <div className="bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900 font-mono">
              {selectedLog.messageId}
            </h3>
            <div className="flex items-center gap-3">
              {onCheckStatus &&
                selectedLog.provider === 'twilio' &&
                selectedLog.providerMessageId &&
                (selectedLog.providerMessageId.startsWith('SM') ||
                  selectedLog.providerMessageId.startsWith('MM')) && (
                  <button
                    type="button"
                    disabled={checking}
                    onClick={() => void handleCheck(selectedLog)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${checking ? 'animate-spin' : ''}`} />
                    {checking ? 'Checking...' : 'Check Carrier Status'}
                  </button>
                )}
              <button
                type="button"
                onClick={() => {
                  setSelectedLog(null);
                  setLiveStatus(null);
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
          {liveStatus && (
            <div className="mt-4 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-800">
              Live Twilio Status: <span className="font-semibold">{String(liveStatus.providerStatus || liveStatus.status)}</span>
              {liveStatus.error ? ` — ${String(liveStatus.error)}` : ''}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-4 text-xs">
            <div>
              <p className="text-slate-500">Recipient</p>
              <p className="font-mono text-slate-900 mt-1">{selectedLog.to}</p>
            </div>
            <div>
              <p className="text-slate-500">Provider ID</p>
              <p className="font-mono text-slate-900 mt-1">
                {selectedLog.providerMessageId || '—'}
              </p>
            </div>
            <div>
              <p className="text-slate-500">Timestamp</p>
              <p className="font-mono text-slate-900 mt-1 tabular-nums">
                {formatTime(selectedLog.createdAt)}
              </p>
            </div>
          </div>
          {selectedLog.messagePreview && (
            <div className="mt-4">
              <p className="text-xs text-slate-500 mb-1">Payload Excerpt</p>
              <p className="text-sm text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-3">
                {selectedLog.messagePreview}
              </p>
            </div>
          )}
          {selectedLog.error && (
            <div className="mt-4">
              <p className="text-xs text-red-700 mb-1">Provider Error</p>
              <p className="text-xs font-mono text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                {selectedLog.error}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
