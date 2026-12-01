import React from 'react';
import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/lib/auth-context';

export const metadata: Metadata = {
  title: 'MediCore — Hospital, Appointment & Patient Care Management Platform',
  description: 'Role-based clinical operations platform using synthetic patient data'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
