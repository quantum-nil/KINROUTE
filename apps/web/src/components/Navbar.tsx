'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { clearSession, getSessionUser, SessionUser } from '@/lib/api';

export function Navbar() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const router = useRouter();

  useEffect(() => {
    setUser(getSessionUser());
  }, []);

  function handleLogout() {
    clearSession();
    setUser(null);
    router.push('/');
  }

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link href="/" className="flex items-center gap-2 font-bold tracking-tight text-slate-900">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-sm font-extrabold text-white">
            K
          </span>
          <span className="text-lg">KINROUTE</span>
        </Link>

        <nav className="flex items-center gap-4 text-sm font-medium text-slate-600">
          <Link href="/passenger" className="hover:text-brand-700">
            Search Rides
          </Link>
          <Link href="/driver" className="hover:text-brand-700">
            Driver
          </Link>
          <Link href="/org" className="hover:text-brand-700">
            Enterprise
          </Link>
          <Link href="/admin" className="hover:text-brand-700">
            Admin
          </Link>

          {user ? (
            <div className="flex items-center gap-3 border-l border-slate-200 pl-4">
              <span className="hidden text-xs text-slate-500 sm:inline">
                {user.fullName} ({user.role})
              </span>
              <button
                onClick={handleLogout}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Logout
              </button>
            </div>
          ) : (
            <Link
              href="/auth"
              className="rounded-md bg-brand-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
            >
              Sign In / Register
            </Link>
          )}
        </nav>
      </div>
    </header>
  );
}
