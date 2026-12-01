'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  apiRequest,
  loadStoredSession,
  saveStoredSession,
  type SessionUser,
  type StoredSession,
  type UserRole
} from './api';

export type { UserRole };

interface AuthContextValue {
  user: SessionUser | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const ROLE_LABELS: Record<UserRole, string> = {
  patient: 'Patient',
  receptionist: 'Receptionist',
  doctor: 'Doctor',
  nurse: 'Nurse',
  lab_tech: 'Lab Technician',
  billing_officer: 'Billing Officer',
  admin: 'Hospital Admin'
};

export interface NavItem {
  href: string;
  label: string;
  roles: UserRole[];
}

export const ROLE_NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', roles: ['patient', 'receptionist', 'doctor', 'nurse', 'lab_tech', 'billing_officer', 'admin'] },
  { href: '/appointments', label: 'Appointments', roles: ['patient', 'receptionist', 'doctor', 'nurse', 'admin'] },
  { href: '/patients', label: 'Patients', roles: ['patient', 'receptionist', 'doctor', 'nurse', 'admin'] },
  { href: '/encounters', label: 'Encounters & Rx', roles: ['patient', 'doctor', 'nurse', 'admin'] },
  { href: '/labs', label: 'Lab Orders', roles: ['patient', 'doctor', 'nurse', 'lab_tech', 'admin'] },
  { href: '/billing', label: 'Billing', roles: ['patient', 'billing_officer', 'admin'] },
  { href: '/consent', label: 'Consent Matrix', roles: ['patient', 'receptionist', 'doctor', 'admin'] },
  { href: '/analytics', label: 'Analytics & CSV', roles: ['doctor', 'lab_tech', 'admin'] },
  { href: '/interop', label: 'FHIR & Alerts', roles: ['patient', 'doctor', 'receptionist', 'admin'] },
  { href: '/admin/audit', label: 'Audit & Incidents', roles: ['doctor', 'admin'] }
];

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { retry: 1, refetchOnWindowFocus: false }
        }
      })
  );
  const [user, setUser] = useState<SessionUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const stored = loadStoredSession();
    if (stored) {
      setUser(stored.user);
    }
    setIsLoading(false);
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<SessionUser> => {
      const resp = await apiRequest<{
        accessToken: string;
        refreshToken: string;
        user: SessionUser;
      }>('/api/v1/auth/login', {
        method: 'POST',
        skipAuth: true,
        body: JSON.stringify({ email, password })
      });
      const session: StoredSession = {
        accessToken: resp.data.accessToken,
        refreshToken: resp.data.refreshToken,
        user: resp.data.user
      };
      saveStoredSession(session);
      setUser(resp.data.user);
      queryClient.clear();
      return resp.data.user;
    },
    [queryClient]
  );

  const logout = useCallback(async () => {
    const stored = loadStoredSession();
    try {
      if (stored) {
        await apiRequest('/api/v1/auth/logout', {
          method: 'POST',
          body: JSON.stringify({ refreshToken: stored.refreshToken })
        });
      }
    } catch {
      // Ignore network errors during logout cleanup
    } finally {
      saveStoredSession(null);
      setUser(null);
      queryClient.clear();
    }
  }, [queryClient]);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={{ user, isLoading, login, logout }}>{children}</AuthContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside Providers');
  return ctx;
}
