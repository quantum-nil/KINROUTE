import type { Metadata } from 'next';
import './globals.css';
import { Navbar } from '@/components/Navbar';

export const metadata: Metadata = {
  title: 'KINROUTE — Intelligent Carpooling & Dynamic Seat Reservation',
  description:
    'Enterprise and peer-to-peer carpooling powered by IRCTC-style segment seat reservation, spatial matching, and double-entry financial integrity.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col">
        <Navbar />
        <main className="flex-1">{children}</main>
        <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-500">
          KINROUTE Modular Monolith · PostgreSQL/PostGIS · IRCTC-Style Segment Inventory · MIT License
        </footer>
      </body>
    </html>
  );
}
