'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Activity, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { ROLE_LABELS, ROLE_NAV_ITEMS, useAuth } from '@/lib/auth-context';

export function AppShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  const { user, isLoading, logout } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleLinks = user ? ROLE_NAV_ITEMS.filter((item) => item.roles.includes(user.role)) : [];

  const handleLogout = async () => {
    await logout();
    router.push('/');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="bg-teal-900 px-4 py-1.5 text-center text-xs font-medium tracking-wide text-teal-50">
        SYNTHETIC HOSPITAL SANDBOX — Educational Use Only. Do not enter real patient or payment data.
      </div>

      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Toggle navigation"
              onClick={() => setMobileOpen(!mobileOpen)}
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
            <Link href="/" className="flex items-center gap-2 font-bold text-slate-900">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-600 text-white shadow-sm">
                <Activity className="h-5 w-5" />
              </span>
              <div>
                <div className="text-base leading-tight">MediCore</div>
                <div className="text-[11px] font-normal text-slate-500">Clinical Operations Platform</div>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-3">
            {user ? (
              <>
                <div className="hidden text-right sm:block">
                  <div className="text-sm font-semibold text-slate-800">{user.fullName}</div>
                  <div className="flex items-center justify-end gap-1 text-xs text-teal-700">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{ROLE_LABELS[user.role]}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </>
            ) : (
              <Link
                href="/login"
                className="rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
              >
                Sign in
              </Link>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-4 py-6 sm:px-6">
        {user && (
          <aside
            className={`${
              mobileOpen ? 'block' : 'hidden'
            } w-60 shrink-0 lg:block`}
          >
            <nav aria-label="Role workspace navigation" className="space-y-1 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
              {visibleLinks.map((item) => {
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className={`block rounded-xl px-3 py-2 text-sm font-medium transition ${
                      active
                        ? 'bg-teal-600 text-white shadow-sm'
                        : 'text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
              <div className="mt-4 border-t border-slate-100 pt-3">
                <Link
                  href="/"
                  className="block rounded-xl px-3 py-2 text-xs font-medium text-slate-500 hover:bg-slate-100"
                >
                  Switch Synthetic Role
                </Link>
              </div>
            </nav>
          </aside>
        )}

        <main className="min-w-0 flex-1">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">{title}</h1>
              {subtitle && <p className="mt-1 text-sm text-slate-600">{subtitle}</p>}
            </div>
          </div>

          {isLoading ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading clinical workspace...
            </div>
          ) : !user && pathname !== '/' && pathname !== '/login' ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6">
              <h2 className="text-base font-semibold text-amber-900">Authentication Required</h2>
              <p className="mt-1 text-sm text-amber-800">
                Please sign in with one of the synthetic hospital accounts to view this role-protected module.
              </p>
              <div className="mt-4 flex gap-3">
                <Link
                  href="/login"
                  className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700"
                >
                  Go to Sign In
                </Link>
                <Link
                  href="/"
                  className="rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900 hover:bg-amber-100"
                >
                  Quick Role Portal
                </Link>
              </div>
            </div>
          ) : (
            children
          )}
        </main>
      </div>
    </div>
  );
}
