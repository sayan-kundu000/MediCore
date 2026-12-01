'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function InteropPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [patientId, setPatientId] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const patientsQuery = useQuery({
    queryKey: ['interop-patients'],
    enabled: Boolean(user && ['doctor', 'admin', 'receptionist'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/patients?limit=50')
  });

  const fhirQuery = useQuery({
    queryKey: ['fhir-records'],
    enabled: Boolean(user && ['patient', 'doctor', 'admin'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/fhir/records')
  });

  const notifQuery = useQuery({
    queryKey: ['notifications'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/notifications')
  });

  const syncMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/fhir/sync', {
        method: 'POST',
        body: JSON.stringify({ resourceType: 'Patient', localId: patientId })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'FHIR R4 Patient resource synced cleanly to sandbox!' });
      void queryClient.invalidateQueries({ queryKey: ['fhir-records'] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'FHIR sync blocked' })
  });

  return (
    <AppShell
      title="FHIR R4 Interoperability & Notification Sandbox"
      subtitle="Consent-gated FHIR resource export (Patient, Appointment, Encounter, Observation) and idempotent email/SMS delivery."
    >
      <div className="space-y-6">
        {feedback && (
          <div
            className={`rounded-xl border p-3 text-sm ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {user && ['doctor', 'admin'].includes(user.role) && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Export Synthetic Patient to FHIR R4 Sandbox</h2>
            <p className="mt-1 text-xs text-slate-600">
              Try Priya Nair to verify that revoked FHIR_EXTERNAL_EXPORT consent blocks outbound sync!
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <select
                value={patientId}
                onChange={(e) => setPatientId(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Select patient...</option>
                {(patientsQuery.data?.data || []).map((p) => (
                  <option key={String(p.id)} value={String(p.id)}>
                    {String(p.full_name)} ({String(p.mrn)})
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!patientId || syncMutation.isPending}
                onClick={() => syncMutation.mutate()}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                Sync FHIR Patient
              </button>
            </div>
          </section>
        )}

        {fhirQuery.data && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">FHIR Sync Log</h2>
            <div className="space-y-2">
              {fhirQuery.data.data.map((r) => (
                <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-xs">
                  <div>
                    <strong>{String(r.resource_type)}</strong> • {String(r.patient_name)} →{' '}
                    <span className="font-mono">{String(r.fhir_resource_id)}</span>
                  </div>
                  <StatusBadge value={String(r.status)} />
                </div>
              ))}
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Email / SMS Sandbox Inbox</h2>
          <div className="space-y-2">
            {(notifQuery.data?.data || []).map((n) => (
              <div key={String(n.id)} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">
                    [{String(n.channel).toUpperCase()}] {String(n.subject)}
                  </span>
                  <StatusBadge value={String(n.status)} />
                </div>
                <p className="mt-1 text-slate-600">{String(n.body)}</p>
                <div className="mt-1 text-[11px] text-slate-400">To: {String(n.recipient_address)}</div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
