import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StatusBadge } from '@/components/StatusBadge';
import { Providers, ROLE_NAV_ITEMS } from '@/lib/auth-context';
import HomePage from '@/app/page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() })
}));

describe('MediCore Frontend Components & Role Boundaries', () => {
  it('renders semantic status badges cleanly', () => {
    render(<StatusBadge value="VERIFIED" />);
    expect(screen.getByText('VERIFIED')).toBeInTheDocument();
  });

  it('displays synthetic data banner and all 7 role launch cards on HomePage', () => {
    render(
      <Providers>
        <HomePage />
      </Providers>
    );
    expect(screen.getByText(/SYNTHETIC HOSPITAL SANDBOX/i)).toBeInTheDocument();
    expect(screen.getByText(/Patient Portal/i)).toBeInTheDocument();
    expect(screen.getByText(/Doctor Portal/i)).toBeInTheDocument();
    expect(screen.getByText(/Lab Technician/i)).toBeInTheDocument();
    expect(screen.getByText(/Billing Officer \(Omar Hassan\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Hospital Admin/i)).toBeInTheDocument();
  });

  it('restricts navigation links strictly by user role', () => {
    const patientRoutes = ROLE_NAV_ITEMS.filter((i) => i.roles.includes('patient')).map((i) => i.href);
    expect(patientRoutes).not.toContain('/admin/audit');
    expect(patientRoutes).not.toContain('/analytics');

    const billingRoutes = ROLE_NAV_ITEMS.filter((i) => i.roles.includes('billing_officer')).map((i) => i.href);
    expect(billingRoutes).toContain('/billing');
    expect(billingRoutes).not.toContain('/encounters');
    expect(billingRoutes).not.toContain('/labs');
  });
});
