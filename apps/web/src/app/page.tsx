'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Calendar, FlaskConical, Lock, Receipt, Shield, Stethoscope, User, Users } from 'lucide-react';
import { AppShell } from '@/components/AppShell';
import { useAuth, type UserRole } from '@/lib/auth-context';

interface DemoRoleCard {
  role: UserRole;
  title: string;
  email: string;
  person: string;
  scopeSummary: string;
  restrictedSummary: string;
  defaultHref: string;
  icon: React.ComponentType<{ className?: string }>;
}

const DEMO_ROLES: DemoRoleCard[] = [
  {
    role: 'patient',
    title: 'Patient Portal (Alex Mercer)',
    email: 'patient.alex@medicore.local',
    person: 'MRN-2026-0001 • Cardiology Patient',
    scopeSummary: 'Own appointments, lab results, invoices, and granular consent toggles.',
    restrictedSummary: 'Blocked from other patients (IDOR 403) and staff workflows.',
    defaultHref: '/dashboard',
    icon: User
  },
  {
    role: 'doctor',
    title: 'Doctor Portal (Dr. Maya Lin)',
    email: 'dr.maya@medicore.local',
    person: 'Cardiology • America/New_York',
    scopeSummary: 'Assigned patient charts, encounters, diagnoses, safe Rx, lab orders, FHIR.',
    restrictedSummary: 'Blocked from unrelated patients and billing ledgers.',
    defaultHref: '/encounters',
    icon: Stethoscope
  },
  {
    role: 'nurse',
    title: 'Nurse Portal (Claire Brooks RN)',
    email: 'nurse.claire@medicore.local',
    person: 'Cardiology Triage • Floor 3',
    scopeSummary: 'Department appointments, vitals entry, care status updates.',
    restrictedSummary: 'Cannot author final diagnoses, prescriptions, or billing.',
    defaultHref: '/encounters',
    icon: Shield
  },
  {
    role: 'receptionist',
    title: 'Receptionist Desk (Nina Gomez)',
    email: 'reception.nina@medicore.local',
    person: 'Front Desk & Scheduling',
    scopeSummary: 'Synthetic patient registration, slot booking, check-in, waitlist promotion.',
    restrictedSummary: 'Cannot view clinical notes, diagnoses, or lab results.',
    defaultHref: '/appointments',
    icon: Calendar
  },
  {
    role: 'lab_tech',
    title: 'Lab Technician (Sam Rivera MLT)',
    email: 'lab.sam@medicore.local',
    person: 'Clinical Diagnostics Lab',
    scopeSummary: 'Specimen collection, unit-validated lab results, turnaround reporting.',
    restrictedSummary: 'Cannot access diagnoses, prescriptions, or invoices.',
    defaultHref: '/labs',
    icon: FlaskConical
  },
  {
    role: 'billing_officer',
    title: 'Billing Officer (Omar Hassan)',
    email: 'billing.omar@medicore.local',
    person: 'Revenue Cycle & Ledger',
    scopeSummary: 'Consent-checked invoice creation and synthetic sandbox payments.',
    restrictedSummary: 'Blocked from clinical notes, labs, and prescriptions.',
    defaultHref: '/billing',
    icon: Receipt
  },
  {
    role: 'admin',
    title: 'Hospital Admin (Evelyn Vance)',
    email: 'admin@medicore.local',
    person: 'Governance, Analytics & SRE',
    scopeSummary: 'Immutable audit logs, FastAPI analytics, FHIR monitor, incident simulations.',
    restrictedSummary: 'Full operational oversight with complete audit trail.',
    defaultHref: '/admin/audit',
    icon: Users
  }
];

export default function HomePage() {
  const { user, login } = useAuth();
  const router = useRouter();
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleQuickLogin = async (card: DemoRoleCard) => {
    setError(null);
    setBusyEmail(card.email);
    try {
      await login(card.email, 'MediCore!2026');
      router.push(card.defaultHref);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach MediCore API on localhost:4000');
    } finally {
      setBusyEmail(null);
    }
  };

  return (
    <AppShell
      title="MediCore Hospital Platform"
      subtitle="Role-based clinical operations, conflict-free scheduling, consent governance, FHIR R4 sandbox & FastAPI analytics."
    >
      <div className="space-y-6">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</div>
        )}

        {user && (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-teal-200 bg-teal-50 p-4">
            <div>
              <div className="text-sm font-semibold text-teal-900">
                Signed in as {user.fullName} ({user.role})
              </div>
              <div className="text-xs text-teal-800">
                Jump directly into your active workspace or switch to another synthetic role below.
              </div>
            </div>
            <Link
              href="/dashboard"
              className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800"
            >
              Open Active Dashboard
            </Link>
          </div>
        )}

        <section>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-slate-900">7 Role-Based Clinical & Operational Portals</h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-200 px-3 py-1 text-xs font-medium text-slate-700">
              <Lock className="h-3.5 w-3.5" /> Server-Enforced RBAC + Consent
            </span>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DEMO_ROLES.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.email}
                  className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-teal-300"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                        <Icon className="h-5 w-5" />
                      </div>
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                        {card.role}
                      </span>
                    </div>
                    <h3 className="mt-3 text-base font-semibold text-slate-900">{card.title}</h3>
                    <p className="text-xs text-slate-500">{card.person}</p>
                    <p className="mt-3 text-xs leading-relaxed text-slate-700">
                      <strong className="text-emerald-700">Permitted:</strong> {card.scopeSummary}
                    </p>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                      <strong className="text-rose-700">Restricted:</strong> {card.restrictedSummary}
                    </p>
                  </div>

                  <button
                    type="button"
                    disabled={busyEmail !== null}
                    onClick={() => handleQuickLogin(card)}
                    className="mt-4 w-full rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                  >
                    {busyEmail === card.email ? 'Signing in...' : `Launch as ${card.role.replace('_', ' ')}`}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Quick Direct Links (Localhost 3000)</h2>
          <p className="mt-1 text-xs text-slate-600">
            All clinical portals enforce authentication, role boundaries, and patient consent on the Express backend.
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {[
              ['/login', 'Login & Register'],
              ['/appointments', 'Scheduling & Waitlist'],
              ['/patients', 'Patient Registry'],
              ['/encounters', 'Encounters & Rx'],
              ['/labs', 'Lab Workflow'],
              ['/billing', 'Invoices & Ledger'],
              ['/consent', 'Consent Controls'],
              ['/analytics', 'FastAPI Analytics'],
              ['/interop', 'FHIR & Notifications'],
              ['/admin/audit', 'Audit & Incidents']
            ].map(([href, label]) => (
              <Link
                key={href}
                href={href}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-center text-xs font-medium text-slate-700 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-900"
              >
                {label}
              </Link>
            ))}
          </div>
        </section>
      </div>
    </AppShell>
  );
}
