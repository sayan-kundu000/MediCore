'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function PatientsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newPatient, setNewPatient] = useState({
    fullName: '',
    dateOfBirth: '1991-07-22',
    sex: 'female',
    phone: '+1-555-0244',
    email: '',
    address: '880 Synthetic Maple Dr, Boston, MA',
    emergencyContact: 'Morgan Demo (+1-555-0290)',
    allergiesText: ''
  });

  const listQuery = useQuery({
    queryKey: ['patients', search],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>(`/api/v1/patients?q=${encodeURIComponent(search)}`)
  });

  const detailQuery = useQuery({
    queryKey: ['patient-detail', selectedId],
    enabled: Boolean(user && selectedId),
    queryFn: () => apiRequest<Record<string, unknown>>(`/api/v1/patients/${selectedId}`)
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/patients', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newPatient.fullName,
          dateOfBirth: newPatient.dateOfBirth,
          sex: newPatient.sex,
          phone: newPatient.phone,
          email: newPatient.email,
          address: newPatient.address,
          emergencyContact: newPatient.emergencyContact,
          allergies: newPatient.allergiesText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        })
      }),
    onSuccess: () => {
      setError(null);
      setFeedback('Synthetic patient registered with default consent matrix.');
      setNewPatient({ ...newPatient, fullName: '', email: '', allergiesText: '' });
      void queryClient.invalidateQueries({ queryKey: ['patients'] });
    },
    onError: (err) => {
      setFeedback(null);
      setError(err instanceof Error ? err.message : 'Unable to register patient');
    }
  });

  return (
    <AppShell
      title="Synthetic Patient Registry"
      subtitle="Role-projected demographics and care-relationship guarded clinical charts."
    >
      <div className="space-y-6">
        {feedback && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{feedback}</div>}
        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</div>}

        {user && ['admin', 'receptionist'].includes(user.role) && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Register Synthetic Patient (Intake)</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                placeholder="Full Name (Synthetic)"
                value={newPatient.fullName}
                onChange={(e) => setNewPatient({ ...newPatient, fullName: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="email"
                placeholder="Synthetic Email"
                value={newPatient.email}
                onChange={(e) => setNewPatient({ ...newPatient, email: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="date"
                value={newPatient.dateOfBirth}
                onChange={(e) => setNewPatient({ ...newPatient, dateOfBirth: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Phone"
                value={newPatient.phone}
                onChange={(e) => setNewPatient({ ...newPatient, phone: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Address"
                value={newPatient.address}
                onChange={(e) => setNewPatient({ ...newPatient, address: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="text"
                placeholder="Allergies (comma separated)"
                value={newPatient.allergiesText}
                onChange={(e) => setNewPatient({ ...newPatient, allergiesText: e.target.value })}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={!newPatient.fullName || !newPatient.email || createMutation.isPending}
              onClick={() => createMutation.mutate()}
              className="mt-3 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
            >
              {createMutation.isPending ? 'Saving...' : 'Register Synthetic Patient'}
            </button>
          </section>
        )}

        <div className="grid gap-6 lg:grid-cols-3">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">Permitted Patients</h2>
              <input
                type="search"
                placeholder="Search by name or MRN..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            {listQuery.isLoading ? (
              <p className="text-sm text-slate-500">Loading patient directory...</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {(listQuery.data?.data || []).map((p) => (
                  <div key={String(p.id)} className="flex items-center justify-between py-3">
                    <div>
                      <div className="font-semibold text-slate-900">{String(p.full_name)}</div>
                      <div className="text-xs text-slate-500">
                        {String(p.mrn)} • {String(p.email)} • {String(p.timezone)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedId(String(p.id))}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-teal-50 hover:text-teal-900"
                    >
                      Inspect Chart
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">Patient Details</h2>
            {!selectedId ? (
              <p className="text-sm text-slate-500">Select a patient to run consent-checked inspection.</p>
            ) : detailQuery.isLoading ? (
              <p className="text-sm text-slate-500">Checking access & loading...</p>
            ) : detailQuery.isError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                Access Blocked: {detailQuery.error instanceof Error ? detailQuery.error.message : 'Forbidden'}
              </div>
            ) : detailQuery.data ? (
              <dl className="space-y-2 text-xs">
                <div>
                  <dt className="text-slate-500">Name & MRN</dt>
                  <dd className="font-semibold text-slate-900">
                    {String(detailQuery.data.data.full_name)} ({String(detailQuery.data.data.mrn)})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Date of Birth / Sex</dt>
                  <dd className="text-slate-800">
                    {String(detailQuery.data.data.date_of_birth).slice(0, 10)} • {String(detailQuery.data.data.sex)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">Address</dt>
                  <dd className="text-slate-800">{String(detailQuery.data.data.address)}</dd>
                </div>
                {'allergies' in detailQuery.data.data ? (
                  <div>
                    <dt className="text-slate-500">Clinical Allergies</dt>
                    <dd className="font-medium text-rose-700">
                      {Array.isArray(detailQuery.data.data.allergies) && detailQuery.data.data.allergies.length > 0
                        ? detailQuery.data.data.allergies.join(', ')
                        : 'None recorded'}
                    </dd>
                  </div>
                ) : (
                  <div className="rounded-lg bg-slate-100 p-2 text-slate-600">
                    Clinical fields (allergies) hidden for {user?.role} role.
                  </div>
                )}
              </dl>
            ) : null}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
