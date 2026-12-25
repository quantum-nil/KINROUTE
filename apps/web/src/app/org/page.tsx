'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function OrgPage() {
  const [orgs, setOrgs] = useState<any[]>([]);
  const [memberEmail, setMemberEmail] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadOrgs() {
    try {
      const data = await apiFetch('/organizations/me');
      setOrgs(data || []);
    } catch (err: any) {
      setError(err.message || 'Sign in as an ORG_ADMIN or ADMIN account.');
    }
  }

  useEffect(() => {
    loadOrgs();
  }, []);

  async function addMember(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch('/organizations/members', {
        method: 'POST',
        body: JSON.stringify({ email: memberEmail, role: 'MEMBER' }),
      });
      if (res.error) setError(res.error);
      else {
        setMsg('Member added to organization.');
        setMemberEmail('');
        loadOrgs();
      }
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Enterprise Organization Console</h1>
        <p className="text-sm text-slate-600">
          Manage corporate carpool pools and authorized organization members.
        </p>
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {msg && <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{msg}</div>}

      <form onSubmit={addMember} className="flex gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <input
          type="email"
          required
          value={memberEmail}
          onChange={(e) => setMemberEmail(e.target.value)}
          placeholder="Registered employee email..."
          className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white">
          Add Member
        </button>
      </form>

      {orgs.map((org) => (
        <div key={org.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-lg font-bold text-slate-900">{org.name}</h2>
          <div className="mt-3 text-sm font-semibold text-slate-700">Members ({org.members?.length || 0})</div>
          <ul className="mt-2 space-y-1 text-sm text-slate-600">
            {org.members?.map((m: any) => (
              <li key={m.id} className="flex justify-between border-b py-1">
                <span>{m.user.fullName} ({m.user.email})</span>
                <span className="text-xs font-semibold">{m.orgRole}</span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
