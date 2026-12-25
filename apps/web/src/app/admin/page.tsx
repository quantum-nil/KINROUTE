'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function AdminPage() {
  const [overview, setOverview] = useState<any | null>(null);
  const [drivers, setDrivers] = useState<any[]>([]);
  const [reconcile, setReconcile] = useState<any | null>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function loadAll() {
    setError(null);
    try {
      const [ov, dr, rec, al, lg] = await Promise.all([
        apiFetch('/admin/overview'),
        apiFetch('/admin/drivers'),
        apiFetch('/payments/reconciliation'),
        apiFetch('/ai-ops/alerts'),
        apiFetch('/admin/audit-logs'),
      ]);
      setOverview(ov.metrics);
      setDrivers(dr || []);
      setReconcile(rec);
      setAlerts(al || []);
      setAuditLogs(lg || []);
    } catch (err: any) {
      setError(err.message || 'Sign in as ADMIN to view operations console.');
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function setDriverApproval(id: string, isApproved: boolean) {
    try {
      await apiFetch(`/fleet/drivers/${id}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({ isApproved }),
      });
      setMsg(`Driver ${isApproved ? 'approved' : 'suspended'}.`);
      loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function runAiScan() {
    try {
      const res = await apiFetch('/ai-ops/scan', { method: 'POST' });
      setMsg(`AI Operations Scan complete: ${res.alertsGenerated} new alert(s) generated.`);
      loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function decideAlert(alertId: string, decision: 'APPROVED' | 'REJECTED' | 'DISMISSED') {
    try {
      await apiFetch(`/ai-ops/alerts/${alertId}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision, note: `Reviewed via Admin console (${decision})` }),
      });
      loadAll();
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Admin & AI Operations Console</h1>
          <p className="text-sm text-slate-600">
            Driver verification, double-entry ledger reconciliation, and HITL AI Operations monitoring.
          </p>
        </div>
        <button
          onClick={runAiScan}
          className="rounded-md bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700"
        >
          Run AI Ops Anomaly Scan
        </button>
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {msg && <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{msg}</div>}

      {overview && (
        <div className="grid gap-4 sm:grid-cols-4">
          {[
            ['Total Users', overview.users],
            ['Confirmed Bookings', overview.confirmedBookings],
            ['Pending Drivers', overview.pendingDrivers],
            ['Open AI Alerts', overview.openAlerts],
          ].map(([label, val]) => (
            <div key={label as string} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="text-xs font-semibold text-slate-500">{label}</div>
              <div className="mt-1 text-2xl font-extrabold text-slate-900">{val}</div>
            </div>
          ))}
        </div>
      )}

      {reconcile && (
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Double-Entry Ledger Reconciliation</h2>
          <div className="mt-2 flex flex-wrap gap-6 text-sm">
            <span>Debits: <strong>{reconcile.totalDebits}</strong></span>
            <span>Credits: <strong>{reconcile.totalCredits}</strong></span>
            <span>
              Status:{' '}
              <strong className={reconcile.balanced ? 'text-brand-700' : 'text-red-700'}>
                {reconcile.balanced ? 'BALANCED' : `IMBALANCE (${reconcile.imbalance})`}
              </strong>
            </span>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-bold text-slate-900">AI Operations Alerts (Human-in-the-Loop)</h2>
        <div className="mt-3 space-y-2">
          {alerts.length === 0 ? (
            <p className="text-sm text-slate-500">No operational alerts recorded.</p>
          ) : (
            alerts.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-4 rounded border bg-slate-50 p-3 text-xs">
                <div>
                  <span className="font-bold text-slate-900">[{a.severity}] {a.category}</span>{' '}
                  <span className="ml-2 rounded bg-white px-1.5 py-0.5 border">{a.status}</span>
                  <div className="mt-1 text-slate-700">{a.summary}</div>
                  <div className="mt-0.5 text-slate-500">Recommendation: {a.recommendation}</div>
                </div>
                {a.status === 'OPEN' && (
                  <div className="flex gap-2">
                    <button onClick={() => decideAlert(a.id, 'APPROVED')} className="rounded bg-brand-600 px-2.5 py-1 text-white">Approve</button>
                    <button onClick={() => decideAlert(a.id, 'REJECTED')} className="rounded bg-red-600 px-2.5 py-1 text-white">Reject</button>
                    <button onClick={() => decideAlert(a.id, 'DISMISSED')} className="rounded border bg-white px-2.5 py-1">Dismiss</button>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-bold text-slate-900">Drivers ({drivers.length})</h2>
        <div className="mt-3 space-y-2">
          {drivers.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 rounded border p-3 text-sm">
              <div>
                <strong>{d.user.fullName}</strong> ({d.user.email}) · {d.isApproved ? 'Approved' : 'Pending'}
              </div>
              <button
                onClick={() => setDriverApproval(d.id, !d.isApproved)}
                className="rounded border px-3 py-1 text-xs font-semibold hover:bg-slate-100"
              >
                {d.isApproved ? 'Suspend' : 'Approve Driver'}
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="font-bold text-slate-900">Recent Audit Logs ({auditLogs.length})</h2>
        <div className="mt-2 max-h-60 overflow-y-auto space-y-1 text-xs">
          {auditLogs.map((l) => (
            <div key={l.id} className="flex justify-between border-b py-1 text-slate-600">
              <span><strong>{l.action}</strong> on {l.entityType}</span>
              <span>{l.actor?.email || 'system'} · {new Date(l.createdAt).toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
