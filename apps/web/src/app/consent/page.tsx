'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function ConsentPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedPatientId, setSelectedPatientId] = useState<string>('');
  const [reason, setReason] = useState('Updated via MediCore Consent Matrix');
  const [feedback, setFeedback] = useState<string | null>(null);

  const patientsQuery = useQuery({
    queryKey: ['consent-patients'],
    enabled: Boolean(user && user.role !== 'patient'),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/patients?limit=50')
  });

  useEffect(() => {
    if (user?.role === 'patient' && user.patientId) {
      setSelectedPatientId(user.patientId);
    } else if (patientsQuery.data?.data?.[0] && !selectedPatientId) {
      setSelectedPatientId(String(patientsQuery.data.data[0].id));
    }
  }, [user, patientsQuery.data, selectedPatientId]);

  const consentsQuery = useQuery({
    queryKey: ['consents', selectedPatientId],
    enabled: Boolean(user && selectedPatientId),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>(`/api/v1/consent/patient/${selectedPatientId}`)
  });

  const toggleMutation = useMutation({
    mutationFn: (row: { scope: string; grantee_role: string; granted: boolean }) =>
      apiRequest(`/api/v1/consent/patient/${selectedPatientId}`, {
        method: 'PUT',
        body: JSON.stringify({
          scope: row.scope,
          granteeRole: row.grantee_role,
          granted: !row.granted,
          reason
        })
      }),
    onSuccess: () => {
      setFeedback('Consent policy updated and recorded in immutable audit trail.');
      void queryClient.invalidateQueries({ queryKey: ['consents', selectedPatientId] });
    }
  });

  const canEdit = user?.role === 'admin' || (user?.role === 'patient' && user.patientId === selectedPatientId);

  return (
    <AppShell
      title="Patient Consent Governance Matrix"
      subtitle="Granular, revocable clinical, laboratory, billing, FHIR export, and notification permissions."
    >
      <div className="space-y-5">
        {feedback && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{feedback}</div>}

        {user && user.role !== 'patient' && (
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <label className="text-xs font-semibold text-slate-700">Synthetic Patient:</label>
            <select
              value={selectedPatientId}
              onChange={(e) => setSelectedPatientId(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
            >
              {(patientsQuery.data?.data || []).map((p) => (
                <option key={String(p.id)} value={String(p.id)}>
                  {String(p.full_name)} ({String(p.mrn)})
                </option>
              ))}
            </select>
          </div>
        )}

        {canEdit && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <label className="block text-xs font-semibold text-slate-600">Audit Reason for Consent Change</label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Consent Scope</th>
                  <th className="py-2 pr-4">Grantee Role</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Last Reason</th>
                  <th className="py-2 pr-4">Control</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(consentsQuery.data?.data || []).map((c) => {
                  const granted = Boolean(c.granted);
                  return (
                    <tr key={String(c.id)}>
                      <td className="py-3 pr-4 font-mono text-xs font-semibold text-slate-800">{String(c.scope)}</td>
                      <td className="py-3 pr-4 text-slate-700">{String(c.grantee_role)}</td>
                      <td className="py-3 pr-4">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            granted ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'
                          }`}
                        >
                          {granted ? 'GRANTED' : 'REVOKED'}
                        </span>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">{String(c.reason)}</td>
                      <td className="py-3 pr-4">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() =>
                              toggleMutation.mutate({
                                scope: String(c.scope),
                                grantee_role: String(c.grantee_role),
                                granted
                              })
                            }
                            className={`rounded-lg px-3 py-1 text-xs font-semibold text-white ${
                              granted ? 'bg-rose-600 hover:bg-rose-700' : 'bg-emerald-600 hover:bg-emerald-700'
                            }`}
                          >
                            {granted ? 'Revoke' : 'Grant'}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Read-only</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
