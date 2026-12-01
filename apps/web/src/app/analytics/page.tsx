'use client';

import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppShell } from '@/components/AppShell';
import { ANALYTICS_BASE, apiRequest } from '@/lib/api';
import { useAuth } from '@/lib/auth-context';

const SAMPLE_CSV = `sample_id,test_code,value,unit,ref_low,ref_high
SYN-LAB-001,2093-3,186.5,mg/dL,125,200
SYN-LAB-002,2093-3,5.4,mmol/L,3.2,5.2
SYN-LAB-003,718-7,14.2,g/dL,12.0,17.5
SYN-LAB-006,718-7,13.5,mg/dL,12.0,17.5
SYN-LAB-007,2345-7,bad_value,mg/dL,70,99`;

export default function AnalyticsPage() {
  const { user } = useAuth();
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvReport, setCsvReport] = useState<Record<string, unknown> | null>(null);
  const [csvError, setCsvError] = useState<string | null>(null);

  const overviewQuery = useQuery({
    queryKey: ['analytics-overview'],
    enabled: Boolean(user),
    queryFn: () =>
      apiRequest<{
        source: string;
        analytics: {
          disclaimer: string;
          utilization: { totalAppointments: number; completedAppointments: number; utilizationRatePercent: number };
          waitTimes: { averageCheckInLeadMinutes: number; sampleSize: number };
          labTurnaround: { totalOrders: number; verifiedOrders: number; averageTurnaroundMinutes: number };
          population: { syntheticPatientCount: number };
        };
      }>('/api/v1/analytics/overview')
  });

  const handleRunCsvProcessor = async () => {
    setCsvError(null);
    try {
      const resp = await fetch(`${ANALYTICS_BASE}/api/v1/analytics/datasets/process`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ csvText })
      });
      const json = await resp.json();
      if (!resp.ok) {
        throw new Error(json.detail || 'FastAPI processor error');
      }
      setCsvReport(json);
    } catch (e) {
      setCsvError(e instanceof Error ? e.message : 'Unable to reach Python FastAPI service on localhost:8000');
    }
  };

  const a = overviewQuery.data?.data.analytics;

  return (
    <AppShell
      title="FastAPI Operational Analytics & Python CSV Processor"
      subtitle="Appointment utilization, wait times, lab turnaround, and unit-validated batch processing (non-diagnostic)."
    >
      <div className="space-y-6">
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-medium text-sky-900">
          {a?.disclaimer ||
            'Operational analytics only. MediCore never generates medical diagnoses or treatment recommendations.'}
        </div>

        {overviewQuery.data && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs text-slate-500">Slot Utilization</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{a?.utilization.utilizationRatePercent}%</div>
              <div className="mt-1 text-xs text-slate-500">
                {a?.utilization.completedAppointments} completed / {a?.utilization.totalAppointments} total
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs text-slate-500">Avg Check-In Lead</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{a?.waitTimes.averageCheckInLeadMinutes} min</div>
              <div className="mt-1 text-xs text-slate-500">Sample size: {a?.waitTimes.sampleSize}</div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs text-slate-500">Lab Turnaround (TAT)</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{a?.labTurnaround.averageTurnaroundMinutes} min</div>
              <div className="mt-1 text-xs text-slate-500">
                Verified: {a?.labTurnaround.verifiedOrders} / {a?.labTurnaround.totalOrders}
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="text-xs text-slate-500">Synthetic Population</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{a?.population.syntheticPatientCount}</div>
              <div className="mt-1 text-xs text-teal-700">Engine: {overviewQuery.data.data.source}</div>
            </div>
          </div>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Python Synthetic Lab Dataset Validator</h2>
          <p className="mt-1 text-xs text-slate-600">
            Validates LOINC codes, measurement units, and reference ranges while safely quarantining malformed rows.
          </p>
          <textarea
            rows={6}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            className="mt-3 w-full rounded-xl border border-slate-300 p-3 font-mono text-xs"
          />
          <button
            type="button"
            onClick={handleRunCsvProcessor}
            className="mt-3 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
          >
            Process via FastAPI (localhost:8000)
          </button>

          {csvError && <div className="mt-3 rounded-xl bg-rose-50 p-3 text-xs text-rose-800">{csvError}</div>}
          {csvReport && (
            <pre className="mt-4 max-h-80 overflow-auto rounded-xl bg-slate-900 p-4 text-xs text-slate-100">
              {JSON.stringify(csvReport, null, 2)}
            </pre>
          )}
        </section>
      </div>
    </AppShell>
  );
}
