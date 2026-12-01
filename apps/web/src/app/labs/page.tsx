'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function LabsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [measuredValue, setMeasuredValue] = useState('14.2');
  const [unit, setUnit] = useState('g/dL');
  const [referenceLow, setReferenceLow] = useState('12.0');
  const [referenceHigh, setReferenceHigh] = useState('17.5');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const labsQuery = useQuery({
    queryKey: ['lab-orders'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/labs/orders?limit=50')
  });

  const submitResultMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/labs/orders/${selectedOrderId}/result`, {
        method: 'POST',
        body: JSON.stringify({
          measuredValue: Number(measuredValue),
          unit,
          referenceLow: Number(referenceLow),
          referenceHigh: Number(referenceHigh),
          notes: 'Validated synthetic analyzer entry',
          verifyNow: true
        })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Lab result verified and recorded safely.' });
      setSelectedOrderId('');
      void queryClient.invalidateQueries({ queryKey: ['lab-orders'] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Result validation failed' })
  });

  return (
    <AppShell
      title="Laboratory Orders & Unit-Validated Results"
      subtitle="Controlled lab workflow transitions, measurement unit validation, and patient-match enforcement."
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

        {user && ['lab_tech', 'admin'].includes(user.role) && selectedOrderId && (
          <section className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Submit Lab Result</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-4">
              <input
                type="number"
                step="0.1"
                value={measuredValue}
                onChange={(e) => setMeasuredValue(e.target.value)}
                placeholder="Value"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
                placeholder="Unit (e.g. g/dL or mg/dL)"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.1"
                value={referenceLow}
                onChange={(e) => setReferenceLow(e.target.value)}
                placeholder="Ref Low"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                step="0.1"
                value={referenceHigh}
                onChange={(e) => setReferenceHigh(e.target.value)}
                placeholder="Ref High"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => submitResultMutation.mutate()}
                className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
              >
                Validate & Verify Result
              </button>
              <button
                type="button"
                onClick={() => setSelectedOrderId('')}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm text-slate-700"
              >
                Cancel
              </button>
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Laboratory Orders</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Specimen</th>
                  <th className="py-2 pr-4">Patient</th>
                  <th className="py-2 pr-4">Test</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Result</th>
                  <th className="py-2 pr-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(labsQuery.data?.data || []).map((o) => (
                  <tr key={String(o.id)}>
                    <td className="py-3 pr-4 font-mono text-xs text-slate-700">{String(o.specimen_id)}</td>
                    <td className="py-3 pr-4 font-medium">{String(o.patient_name)}</td>
                    <td className="py-3 pr-4">
                      {String(o.test_name)} <span className="text-xs text-slate-400">({String(o.test_code)})</span>
                    </td>
                    <td className="py-3 pr-4">
                      <StatusBadge value={String(o.status)} />
                    </td>
                    <td className="py-3 pr-4 text-xs">
                      {o.measured_value !== null && o.measured_value !== undefined ? (
                        <span className="flex items-center gap-2">
                          <strong>
                            {String(o.measured_value)} {String(o.unit)}
                          </strong>
                          <StatusBadge value={String(o.abnormal_flag)} />
                        </span>
                      ) : (
                        <span className="text-slate-400">Pending</span>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      {['lab_tech', 'admin'].includes(user?.role || '') && o.status !== 'VERIFIED' && (
                        <button
                          type="button"
                          onClick={() => setSelectedOrderId(String(o.id))}
                          className="rounded-lg bg-slate-900 px-3 py-1 text-xs font-medium text-white hover:bg-teal-700"
                        >
                          Enter Result
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
