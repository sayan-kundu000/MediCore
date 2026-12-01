import React from 'react';

const STYLES: Record<string, string> = {
  SCHEDULED: 'bg-sky-50 text-sky-800 border-sky-200',
  CHECKED_IN: 'bg-amber-50 text-amber-800 border-amber-200',
  IN_PROGRESS: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  COMPLETED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  SIGNED: 'bg-teal-50 text-teal-800 border-teal-200',
  CANCELLED: 'bg-slate-100 text-slate-600 border-slate-200',
  NO_SHOW: 'bg-rose-50 text-rose-800 border-rose-200',
  ORDERED: 'bg-sky-50 text-sky-800 border-sky-200',
  SAMPLE_COLLECTED: 'bg-amber-50 text-amber-800 border-amber-200',
  ANALYZING: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  RESULTED: 'bg-purple-50 text-purple-800 border-purple-200',
  VERIFIED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  NORMAL: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  LOW: 'bg-amber-50 text-amber-800 border-amber-200',
  HIGH: 'bg-orange-50 text-orange-800 border-orange-200',
  CRITICAL: 'bg-rose-100 text-rose-900 border-rose-300 font-semibold',
  ALLOWED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  DENIED: 'bg-rose-50 text-rose-800 border-rose-200',
  ERROR: 'bg-red-100 text-red-900 border-red-300',
  PAID: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PARTIALLY_PAID: 'bg-amber-50 text-amber-800 border-amber-200',
  ISSUED: 'bg-sky-50 text-sky-800 border-sky-200',
  SYNCED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  BLOCKED_CONSENT: 'bg-rose-50 text-rose-800 border-rose-200',
  SENT: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  WAITING: 'bg-amber-50 text-amber-800 border-amber-200',
  PROMOTED: 'bg-emerald-50 text-emerald-800 border-emerald-200'
};

export function StatusBadge({ value }: { value: string }) {
  const cls = STYLES[value] || 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      {value.replaceAll('_', ' ')}
    </span>
  );
}
