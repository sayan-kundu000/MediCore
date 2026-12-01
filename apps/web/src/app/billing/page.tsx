'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function BillingPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [patientId, setPatientId] = useState('');
  const [desc, setDesc] = useState('Synthetic Clinical Visit Fee');
  const [amount, setAmount] = useState(180);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const invoicesQuery = useQuery({
    queryKey: ['invoices'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/billing/invoices?limit=50')
  });

  const patientsQuery = useQuery({
    queryKey: ['billing-patients'],
    enabled: Boolean(user && ['billing_officer', 'admin'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/patients?limit=50')
  });

  const createInvoiceMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/billing/invoices', {
        method: 'POST',
        body: JSON.stringify({
          patientId,
          lineItems: [{ code: 'CPT-SYN-01', description: desc, amount: Number(amount) }],
          taxAmount: 0,
          dueDate: '2027-01-31'
        })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Synthetic invoice issued cleanly.' });
      void queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Unable to create invoice' })
  });

  const payMutation = useMutation({
    mutationFn: ({ id, remaining }: { id: string; remaining: number }) =>
      apiRequest(`/api/v1/billing/invoices/${id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ amount: remaining })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Sandbox payment settled.' });
      void queryClient.invalidateQueries({ queryKey: ['invoices'] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Payment failed' })
  });

  return (
    <AppShell
      title="Synthetic Billing & Sandbox Ledger"
      subtitle="Least-privilege financial invoicing (billing officers never see clinical diagnoses or lab notes)."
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

        {user && ['billing_officer', 'admin'].includes(user.role) && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Issue Synthetic Invoice</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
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
              <input
                type="text"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={!patientId || createInvoiceMutation.isPending}
              onClick={() => createInvoiceMutation.mutate()}
              className="mt-3 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              Issue Invoice
            </button>
          </section>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Invoices</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-2 pr-4">Invoice #</th>
                  <th className="py-2 pr-4">Patient</th>
                  <th className="py-2 pr-4">Total</th>
                  <th className="py-2 pr-4">Paid</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(invoicesQuery.data?.data || []).map((inv) => {
                  const remaining = Number(inv.total_amount) - Number(inv.paid_amount);
                  return (
                    <tr key={String(inv.id)}>
                      <td className="py-3 pr-4 font-mono text-xs">{String(inv.invoice_number)}</td>
                      <td className="py-3 pr-4 font-medium">{String(inv.patient_name)}</td>
                      <td className="py-3 pr-4">${Number(inv.total_amount).toFixed(2)}</td>
                      <td className="py-3 pr-4">${Number(inv.paid_amount).toFixed(2)}</td>
                      <td className="py-3 pr-4">
                        <StatusBadge value={String(inv.status)} />
                      </td>
                      <td className="py-3 pr-4">
                        {remaining > 0 && (
                          <button
                            type="button"
                            onClick={() => payMutation.mutate({ id: String(inv.id), remaining })}
                            className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                          >
                            Settle Sandbox (${remaining.toFixed(2)})
                          </button>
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
