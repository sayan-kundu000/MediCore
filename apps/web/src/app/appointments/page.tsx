'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function AppointmentsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [patientId, setPatientId] = useState('');
  const [providerId, setProviderId] = useState('');
  const [startsAt, setStartsAt] = useState('2027-05-20T14:00:00.000Z');
  const [endsAt, setEndsAt] = useState('2027-05-20T14:30:00.000Z');
  const [patientTimezone, setPatientTimezone] = useState('America/New_York');
  const [reason, setReason] = useState('Routine cardiology follow-up');
  const [joinWaitlistOnConflict, setJoinWaitlistOnConflict] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const apptsQuery = useQuery({
    queryKey: ['appointments'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/appointments?limit=50')
  });

  const waitlistQuery = useQuery({
    queryKey: ['waitlist'],
    enabled: Boolean(user && ['patient', 'receptionist', 'doctor', 'admin'].includes(user.role)),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/appointments/waitlist')
  });

  const providersQuery = useQuery({
    queryKey: ['providers'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/staff/providers')
  });

  const patientsQuery = useQuery({
    queryKey: ['patients-list-select'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/patients?limit=50')
  });

  const bookMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/appointments', {
        method: 'POST',
        body: JSON.stringify({
          patientId: user?.role === 'patient' ? user.patientId : patientId,
          providerId,
          startsAt,
          endsAt,
          patientTimezone,
          reason,
          joinWaitlistOnConflict
        })
      }),
    onSuccess: (res) => {
      const data = res.data as { waitlisted?: boolean };
      setFeedback({
        type: 'ok',
        text: data?.waitlisted
          ? 'Slot collided with an existing booking — patient added to Waitlist automatically!'
          : 'Appointment booked cleanly with conflict guard & notification queued.'
      });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['waitlist'] });
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Booking failed' });
    }
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest(`/api/v1/appointments/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status, cancelledReason: status === 'CANCELLED' ? 'Cancelled via UI' : undefined })
      }),
    onSuccess: (res) => {
      const d = res.data as { promotedWaitlist?: { patientId: string } | null };
      setFeedback({
        type: 'ok',
        text: d.promotedWaitlist
          ? 'Appointment cancelled and top waitlist patient was auto-promoted into the freed slot!'
          : 'Appointment status updated.'
      });
      void queryClient.invalidateQueries({ queryKey: ['appointments'] });
      void queryClient.invalidateQueries({ queryKey: ['waitlist'] });
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Transition failed' });
    }
  });

  const doctors = (providersQuery.data?.data || []).filter((p) => p.staff_type === 'doctor');
  const patients = patientsQuery.data?.data || [];

  return (
    <AppShell
      title="Appointments & Conflict-Free Scheduler"
      subtitle="Transactional overlap prevention, time-zone aware windows, check-in workflow, and automatic waitlist promotion."
    >
      <div className="space-y-6">
        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-rose-200 bg-rose-50 text-rose-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {user && ['patient', 'receptionist', 'doctor', 'admin'].includes(user.role) && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Book Appointment (Overlap-Protected)</h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {user.role !== 'patient' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-600">Synthetic Patient</label>
                  <select
                    value={patientId}
                    onChange={(e) => setPatientId(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  >
                    <option value="">Select patient...</option>
                    {patients.map((p) => (
                      <option key={String(p.id)} value={String(p.id)}>
                        {String(p.full_name)} ({String(p.mrn)})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-600">Doctor / Provider</label>
                <select
                  value={providerId}
                  onChange={(e) => setProviderId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="">Select doctor...</option>
                  {doctors.map((d) => (
                    <option key={String(d.id)} value={String(d.id)}>
                      {String(d.full_name)} ({String(d.specialty)} • {String(d.timezone)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600">Patient Time Zone</label>
                <input
                  type="text"
                  value={patientTimezone}
                  onChange={(e) => setPatientTimezone(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600">Start (UTC ISO)</label>
                <input
                  type="text"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600">End (UTC ISO)</label>
                <input
                  type="text"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600">Visit Reason</label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={joinWaitlistOnConflict}
                  onChange={(e) => setJoinWaitlistOnConflict(e.target.checked)}
                />
                Automatically add to waitlist if doctor already booked in this window
              </label>

              <button
                type="button"
                disabled={bookMutation.isPending || !providerId || (user.role !== 'patient' && !patientId)}
                onClick={() => bookMutation.mutate()}
                className="rounded-xl bg-teal-600 px-5 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {bookMutation.isPending ? 'Booking...' : 'Book Appointment'}
              </button>
            </div>
          </section>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 text-base font-semibold text-slate-900">Appointments Schedule</h2>
          {apptsQuery.isLoading ? (
            <p className="text-sm text-slate-500">Loading appointments...</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-2 pr-4">Patient</th>
                    <th className="py-2 pr-4">Doctor</th>
                    <th className="py-2 pr-4">Window (UTC)</th>
                    <th className="py-2 pr-4">Reason</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(apptsQuery.data?.data || []).map((a) => (
                    <tr key={String(a.id)}>
                      <td className="py-3 pr-4 font-medium">{String(a.patient_name)}</td>
                      <td className="py-3 pr-4 text-slate-600">
                        {String(a.provider_name)}
                        <div className="text-[11px] text-slate-400">{String(a.provider_timezone)}</div>
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600">
                        {new Date(String(a.starts_at)).toISOString().slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-700">{String(a.reason)}</td>
                      <td className="py-3 pr-4">
                        <StatusBadge value={String(a.status)} />
                      </td>
                      <td className="py-3 pr-4">
                        <div className="flex flex-wrap gap-1.5">
                          {a.status === 'SCHEDULED' && user?.role !== 'patient' && (
                            <button
                              type="button"
                              onClick={() => statusMutation.mutate({ id: String(a.id), status: 'CHECKED_IN' })}
                              className="rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-200"
                            >
                              Check In
                            </button>
                          )}
                          {['SCHEDULED', 'CHECKED_IN'].includes(String(a.status)) && (
                            <button
                              type="button"
                              onClick={() => statusMutation.mutate({ id: String(a.id), status: 'CANCELLED' })}
                              className="rounded-lg bg-rose-100 px-2.5 py-1 text-xs font-medium text-rose-900 hover:bg-rose-200"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {waitlistQuery.data && waitlistQuery.data.data.length > 0 && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">Waitlist Queue</h2>
            <div className="space-y-2">
              {waitlistQuery.data.data.map((w) => (
                <div key={String(w.id)} className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 px-4 py-2.5 text-sm">
                  <div>
                    <span className="font-semibold">{String(w.patient_name)}</span> waiting for{' '}
                    <span className="font-medium">{String(w.provider_name)}</span> on {String(w.preferred_date).slice(0, 10)}
                  </div>
                  <StatusBadge value={String(w.status)} />
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </AppShell>
  );
}
