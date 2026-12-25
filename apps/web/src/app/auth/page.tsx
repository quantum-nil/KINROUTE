'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch, saveSession } from '@/lib/api';

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'PASSENGER' | 'DRIVER' | 'ORG_ADMIN'>('PASSENGER');
  const [organizationName, setOrganizationName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setLoading(true);
    try {
      if (mode === 'login') {
        const res = await apiFetch('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        saveSession(res.accessToken, res.refreshToken, res.user);
        const dest =
          res.user.role === 'DRIVER'
            ? '/driver'
            : res.user.role === 'ADMIN'
              ? '/admin'
              : res.user.role === 'ORG_ADMIN'
                ? '/org'
                : '/passenger';
        router.push(dest);
        window.location.href = dest;
      } else if (mode === 'register') {
        const res = await apiFetch('/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password,
            fullName,
            phone: phone || undefined,
            role,
            organizationName: role === 'ORG_ADMIN' ? organizationName : undefined,
          }),
        });
        saveSession(res.accessToken, res.refreshToken, res.user);
        const dest = role === 'DRIVER' ? '/driver' : role === 'ORG_ADMIN' ? '/org' : '/passenger';
        window.location.href = dest;
      } else {
        const res = await apiFetch('/auth/password-reset/request', {
          method: 'POST',
          body: JSON.stringify({ email }),
        });
        setMessage(res.message);
      }
    } catch (err: any) {
      setError(err.message || 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-md px-4 py-12">
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-6 flex gap-2 border-b border-slate-200 pb-3 text-sm font-semibold">
          {(['login', 'register', 'reset'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setMode(tab);
                setError(null);
                setMessage(null);
              }}
              className={`rounded-md px-3 py-1.5 capitalize ${
                mode === tab ? 'bg-brand-600 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {tab === 'reset' ? 'Forgot Password' : tab}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Full Name</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="Nilavra Nag"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700">Account Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as any)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                >
                  <option value="PASSENGER">Passenger</option>
                  <option value="DRIVER">Driver</option>
                  <option value="ORG_ADMIN">Enterprise / Org Admin</option>
                </select>
              </div>
              {role === 'ORG_ADMIN' && (
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Organization Name</label>
                  <input
                    required
                    value={organizationName}
                    onChange={(e) => setOrganizationName(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                    placeholder="Acme Mobility Corp"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700">Phone (optional)</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  placeholder="+91 9876543210"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-700">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
              placeholder="you@company.com"
            />
          </div>

          {mode !== 'reset' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700">Password</label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                placeholder="Minimum 8 characters"
              />
            </div>
          )}

          {error && <div className="rounded-md bg-red-50 p-3 text-xs text-red-700">{error}</div>}
          {message && <div className="rounded-md bg-brand-50 p-3 text-xs text-brand-700">{message}</div>}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
          >
            {loading ? 'Processing...' : mode === 'login' ? 'Sign In' : mode === 'register' ? 'Create Account' : 'Request Reset Link'}
          </button>
        </form>
      </div>
    </div>
  );
}
