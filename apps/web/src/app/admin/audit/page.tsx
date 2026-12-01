'use client';

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function AuditPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [outcomeFilter, setOutcomeFilter] = useState<string>('');
  const [simNotice, setSimNotice] = useState<string | null>(null);

  const auditQuery = useQuery({
    queryKey: ['audit-logs', outcomeFilter],
    enabled: Boolean(user && ['admin', 'doctor'].includes(user.role)),
    queryFn: () =>
      apiRequest<Array<Record<string, unknown>>>(
        `/api/v1/audit-logs?limit=50${outcomeFilter ? `&outcome=${outcomeFilter}` : ''}`
      )
  });

  const jobsQuery = useQuery({
    queryKey: ['admin-jobs'],
    enabled: Boolean(user && user.role === 'admin'),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/notifications/jobs')
  });

  const toggleOutage = async (enabled: boolean) => {
    await apiRequest('/api/v1/admin/incidents/db-outage', {
      method: 'POST',
      body: JSON.stringify({ enabled })
    });
    setSimNotice(
      enabled
        ? 'Simulated DB outage ARMED: /ready now returns 503 Service Unavailable. Click Restore DB to recover.'
        : 'Database outage cleared and service readiness restored.'
    );
    void queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
  };

  return (
    <AppShell
      title="Immutable Audit Logs & Incident Simulation Center"
      subtitle="Trace every clinical access, IDOR block, consent toggle, and SRE recovery drill by Request ID."
    >
      <div className="space-y-6">
        {simNotice && <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{simNotice}</div>}

        {user?.role === 'admin' && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Assessment 15 — Controlled SRE Incident Switches</h2>
            <p className="mt-1 text-xs text-slate-600">
              Non-production simulation switches for verifying /ready 503 health gating and recovery without stack trace leaks.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => void toggleOutage(true)}
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Simulate DB Outage
              </button>
              <button
                type="button"
                onClick={() => void toggleOutage(false)}
                className="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Restore DB Connectivity
              </button>
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Security & Access Audit Log</h2>
            <select
              value={outcomeFilter}
              onChange={(e) => setOutcomeFilter(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
            >
              <option value="">All Outcomes</option>
              <option value="ALLOWED">ALLOWED</option>
              <option value="DENIED">DENIED</option>
              <option value="ERROR">ERROR</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Timestamp</th>
                  <th className="py-2 pr-3">Actor Role</th>
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Outcome</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Request ID</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(auditQuery.data?.data || []).map((row) => (
                  <tr key={String(row.id)}>
                    <td className="py-2.5 pr-3 text-slate-500">{new Date(String(row.created_at)).toLocaleString()}</td>
                    <td className="py-2.5 pr-3 font-medium">{String(row.actor_role)}</td>
                    <td className="py-2.5 pr-3 font-mono">{String(row.action)}</td>
                    <td className="py-2.5 pr-3">
                      <StatusBadge value={String(row.outcome)} />
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{String(row.reason || '—')}</td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-400">{String(row.request_id).slice(0, 12)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {jobsQuery.data && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">Background Job Queue</h2>
            <div className="space-y-2 text-xs">
              {jobsQuery.data.data.map((j) => (
                <div key={String(j.id)} className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
                  <span>
                    <strong>{String(j.job_type)}</strong> • Attempts: {String(j.attempts)}
                  </span>
                  <StatusBadge value={String(j.status)} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
