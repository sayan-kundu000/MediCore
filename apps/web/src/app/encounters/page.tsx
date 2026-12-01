'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { StatusBadge } from '@/components/StatusBadge';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

export default function EncountersPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [icd10Code, setIcd10Code] = useState('I10');
  const [diagDesc, setDiagDesc] = useState('Synthetic essential hypertension follow-up');
  const [medName, setMedName] = useState('Synthetic Lisinopril');
  const [dosageValue, setDosageValue] = useState(10);
  const [labCode, setLabCode] = useState('2345-7');
  const [labName, setLabName] = useState('Glucose Fasting (Synthetic)');

  const encListQuery = useQuery({
    queryKey: ['encounters'],
    enabled: Boolean(user),
    queryFn: () => apiRequest<Array<Record<string, unknown>>>('/api/v1/encounters?limit=25')
  });

  const encDetailQuery = useQuery({
    queryKey: ['encounter-detail', selectedId],
    enabled: Boolean(user && selectedId),
    queryFn: () =>
      apiRequest<{
        encounter: Record<string, unknown>;
        diagnoses: Array<Record<string, unknown>>;
        prescriptions: Array<Record<string, unknown>>;
        labOrders: Array<Record<string, unknown>>;
      }>(`/api/v1/encounters/${selectedId}`)
  });

  const signMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/v1/encounters/${id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'SIGNED' })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Encounter signed and locked against further edits.' });
      void queryClient.invalidateQueries({ queryKey: ['encounters'] });
      void queryClient.invalidateQueries({ queryKey: ['encounter-detail', selectedId] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Unable to sign encounter' })
  });

  const diagMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/encounters/${selectedId}/diagnoses`, {
        method: 'POST',
        body: JSON.stringify({ icd10Code, description: diagDesc, severity: 'mild', isPrimary: true })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'ICD-10 synthetic diagnosis added.' });
      void queryClient.invalidateQueries({ queryKey: ['encounter-detail', selectedId] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Failed to add diagnosis' })
  });

  const rxMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/encounters/${selectedId}/prescriptions`, {
        method: 'POST',
        body: JSON.stringify({
          medicationName: medName,
          dosageValue: Number(dosageValue),
          dosageUnit: 'mg',
          frequency: 'Once daily',
          durationDays: 30,
          route: 'oral',
          issueImmediately: true
        })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Prescription issued after synthetic allergy safety check.' });
      void queryClient.invalidateQueries({ queryKey: ['encounter-detail', selectedId] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Prescription blocked' })
  });

  const orderLabMutation = useMutation({
    mutationFn: (patientId: string) =>
      apiRequest('/api/v1/labs/orders', {
        method: 'POST',
        body: JSON.stringify({
          encounterId: selectedId,
          patientId,
          testCode: labCode,
          testName: labName,
          priority: 'routine'
        })
      }),
    onSuccess: () => {
      setFeedback({ type: 'ok', text: 'Laboratory order created and assigned specimen ID.' });
      void queryClient.invalidateQueries({ queryKey: ['encounter-detail', selectedId] });
    },
    onError: (e) => setFeedback({ type: 'err', text: e instanceof Error ? e.message : 'Failed to order lab' })
  });

  return (
    <AppShell
      title="Clinical Encounters, Diagnoses & Prescriptions"
      subtitle="Consent-verified encounter charts, allergy-checked medication orders, and immutable signing."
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

        <div className="grid gap-6 lg:grid-cols-3">
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-semibold text-slate-900">Encounters</h2>
            <div className="space-y-2">
              {(encListQuery.data?.data || []).map((enc) => (
                <button
                  key={String(enc.id)}
                  type="button"
                  onClick={() => setSelectedId(String(enc.id))}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    selectedId === enc.id ? 'border-teal-500 bg-teal-50' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900">{String(enc.patient_name)}</span>
                    <StatusBadge value={String(enc.status)} />
                  </div>
                  <div className="mt-1 text-xs text-slate-600">{String(enc.chief_complaint)}</div>
                  <div className="mt-1 text-[11px] text-slate-400">{String(enc.provider_name)}</div>
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
            {!selectedId ? (
              <p className="text-sm text-slate-500">Select an encounter to inspect vitals, diagnoses, prescriptions, and lab orders.</p>
            ) : encDetailQuery.isError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
                {encDetailQuery.error instanceof Error ? encDetailQuery.error.message : 'Consent or role access denied'}
              </div>
            ) : encDetailQuery.data ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {String(encDetailQuery.data.data.encounter.chief_complaint)}
                    </h2>
                    <p className="text-xs text-slate-500">{String(encDetailQuery.data.data.encounter.clinical_notes)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge value={String(encDetailQuery.data.data.encounter.status)} />
                    {user?.role === 'doctor' && encDetailQuery.data.data.encounter.status !== 'SIGNED' && (
                      <button
                        type="button"
                        onClick={() => signMutation.mutate(selectedId)}
                        className="rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                      >
                        Sign & Lock
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Diagnoses</h3>
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {encDetailQuery.data.data.diagnoses.map((d) => (
                      <li key={String(d.id)} className="rounded-lg bg-slate-50 px-3 py-2">
                        <span className="font-mono font-semibold text-teal-800">{String(d.icd10_code)}</span> —{' '}
                        {String(d.description)} ({String(d.severity)})
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Prescriptions</h3>
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {encDetailQuery.data.data.prescriptions.map((rx) => (
                      <li key={String(rx.id)} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
                        <span>
                          <strong>{String(rx.medication_name)}</strong> {String(rx.dosage_value)} {String(rx.dosage_unit)} •{' '}
                          {String(rx.frequency)}
                        </span>
                        <StatusBadge value={String(rx.status)} />
                      </li>
                    ))}
                  </ul>
                </div>

                {user?.role === 'doctor' && encDetailQuery.data.data.encounter.status !== 'SIGNED' && (
                  <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                      <div className="text-xs font-semibold text-slate-700">Add Synthetic ICD-10 Diagnosis</div>
                      <input
                        type="text"
                        value={icd10Code}
                        onChange={(e) => setIcd10Code(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        placeholder="ICD-10 (e.g. I10)"
                      />
                      <input
                        type="text"
                        value={diagDesc}
                        onChange={(e) => setDiagDesc(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => diagMutation.mutate()}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Record Diagnosis
                      </button>
                    </div>

                    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                      <div className="text-xs font-semibold text-slate-700">Issue Safe Prescription</div>
                      <input
                        type="text"
                        value={medName}
                        onChange={(e) => setMedName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        placeholder="Medication (try Amoxicillin on Penicillin-allergic patient!)"
                      />
                      <input
                        type="number"
                        value={dosageValue}
                        onChange={(e) => setDosageValue(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => rxMutation.mutate()}
                        className="rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Issue Prescription
                      </button>
                    </div>

                    <div className="space-y-2 rounded-xl border border-slate-200 p-3 sm:col-span-2">
                      <div className="text-xs font-semibold text-slate-700">Order Synthetic Lab Assay</div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={labCode}
                          onChange={(e) => setLabCode(e.target.value)}
                          className="w-32 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <input
                          type="text"
                          value={labName}
                          onChange={(e) => setLabName(e.target.value)}
                          className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => orderLabMutation.mutate(String(encDetailQuery.data!.data.encounter.patient_id))}
                          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
                        >
                          Order Lab Test
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ) : null}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
