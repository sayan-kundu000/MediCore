'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { ROLE_LABELS, useAuth } from '@/lib/auth-context';

export default function DashboardPage() {
  const { user } = useAuth();

  const appointmentsQuery = useQuery({
    queryKey: ['dashboard-appts', user?.id],
    enabled: Boolean(user && !['lab_tech', 'billing_officer'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/appointments?limit=5')
  });

  const labsQuery = useQuery({
    queryKey: ['dashboard-labs', user?.id],
    enabled: Boolean(user && ['patient', 'doctor', 'nurse', 'lab_tech', 'admin'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/labs/orders?limit=5')
  });

  const invoicesQuery = useQuery({
    queryKey: ['dashboard-invoices', user?.id],
    enabled: Boolean(user && ['patient', 'billing_officer', 'admin'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/billing/invoices?limit=5')
  });

  return (
    <AppShell
      title={user ? `${ROLE_LABELS[user.role]} Dashboard` : 'MediCore Dashboard'}
      subtitle="Least-privilege operational view tailored strictly to your active clinical or administrative role."
    >
      {user && (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs font-medium text-slate-500">Active Role Boundary</div>
              <div className="mt-1 text-xl font-bold text-slate-900">{ROLE_LABELS[user.role]}</div>
              <div className="mt-1 text-xs text-teal-700">{user.email}</div>
            </div>

            {!['lab_tech', 'billing_officer'].includes(user.role) && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs font-medium text-slate-500">Permitted Appointments</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {appointmentsQuery.isLoading ? '...' : appointmentsQuery.data?.meta.pagination?.total ?? 0}
                </div>
                <Link href="/appointments" className="mt-2 inline-block text-xs font-semibold text-teal-700 hover:underline">
                  Manage appointments →
                </Link>
              </div>
            )}

            {['patient', 'doctor', 'nurse', 'lab_tech', 'admin'].includes(user.role) && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs font-medium text-slate-500">Lab Orders Visible</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {labsQuery.isLoading ? '...' : labsQuery.data?.meta.pagination?.total ?? 0}
                </div>
                <Link href="/labs" className="mt-2 inline-block text-xs font-semibold text-teal-700 hover:underline">
                  Open lab workflow →
                </Link>
              </div>
            )}

            {['patient', 'billing_officer', 'admin'].includes(user.role) && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="text-xs font-medium text-slate-500">Invoices Visible</div>
                <div className="mt-1 text-xl font-bold text-slate-900">
                  {invoicesQuery.isLoading ? '...' : invoicesQuery.data?.meta.pagination?.total ?? 0}
                </div>
                <Link href="/billing" className="mt-2 inline-block text-xs font-semibold text-teal-700 hover:underline">
                  Open billing ledger →
                </Link>
              </div>
            )}
          </div>

          {appointmentsQuery.data && (
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Recent Permitted Appointments</h2>
                <Link href="/appointments" className="text-xs font-semibold text-teal-700 hover:underline">
                  View all
                </Link>
              </div>
              {appointmentsQuery.data.data.length === 0 ? (
                <p className="text-sm text-slate-500">No appointments visible for your role.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs text-slate-500">
                      <tr>
                        <th className="py-2 pr-4">Patient</th>
                        <th className="py-2 pr-4">Provider</th>
                        <th className="py-2 pr-4">Time (UTC)</th>
                        <th className="py-2 pr-4">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {appointmentsQuery.data.data.map((a) => (
                        <tr key={String(a.id)}>
                          <td className="py-2.5 pr-4 font-medium">{String(a.patient_name)}</td>
                          <td className="py-2.5 pr-4 text-slate-600">{String(a.provider_name)}</td>
                          <td className="py-2.5 pr-4 text-xs text-slate-600">
                            {new Date(String(a.starts_at)).toLocaleString()}
                          </td>
                          <td className="py-2.5 pr-4">
                            <StatusBadge value={String(a.status)} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </AppShell>
  );
}
