import Link from 'next/link';

const FEATURES = [
  {
    title: 'IRCTC-Style Segment Seat Reuse',
    desc: 'Every ride is partitioned into ordered stop segments. Seats vacated mid-route become immediately bookable by downstream passengers with zero over-capacity risk.',
  },
  {
    title: 'Concurrency-Safe Atomic Holds',
    desc: 'PostgreSQL row-level FOR UPDATE locking guarantees that simultaneous last-seat bookings never double-sell, backed by timed seat holds and idempotent checkout.',
  },
  {
    title: 'Spatial Discovery & ETA Ranking',
    desc: 'PostGIS GiST (R-tree) readiness with Haversine pre-filtering, Kalman-smoothed GPS tracking, normalized weighted dispatch, and Hungarian min-cost batch assignment.',
  },
  {
    title: 'Double-Entry Financial Integrity',
    desc: 'Every booking, refund, and wallet credit writes balanced immutable debit/credit ledger entries with server-side verification and admin reconciliation.',
  },
  {
    title: 'Enterprise + Peer-to-Peer',
    desc: 'Serve both daily public commuters and organization-managed corporate pools from a single RBAC-protected platform.',
  },
  {
    title: 'Accountable AI Operations Agent',
    desc: 'Continuous operational anomaly scanning with structured evidence, explainable recommendations, audit trails, and mandatory human-in-the-loop approval.',
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <section className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-brand-900 p-8 text-white shadow-lg sm:p-14">
        <span className="inline-block rounded-full bg-brand-500/20 px-3 py-1 text-xs font-semibold text-brand-100">
          Production-Oriented Carpooling Architecture
        </span>
        <h1 className="mt-4 max-w-3xl text-3xl font-extrabold tracking-tight sm:text-5xl">
          Shared mobility engineered like a reservation engine.
        </h1>
        <p className="mt-4 max-w-2xl text-base text-slate-300 sm:text-lg">
          KINROUTE combines IRCTC-inspired dynamic segment seat allocation, spatial driver matching,
          constrained demand pricing, and immutable double-entry accounting in one unified platform.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Link
            href="/passenger"
            className="rounded-lg bg-brand-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Search Available Seats
          </Link>
          <Link
            href="/auth"
            className="rounded-lg border border-slate-500 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/10"
          >
            Create Account / Sign In
          </Link>
        </div>
      </section>

      <section className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-bold text-slate-900">{f.title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{f.desc}</p>
          </div>
        ))}
      </section>

      <section className="mt-12 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-bold text-slate-900">How Seat Reservation Works</h2>
        <div className="mt-4 grid gap-4 text-sm sm:grid-cols-5">
          {[
            ['1. Search', 'Filter rides by origin, destination, date, and seats across intermediate stops.'],
            ['2. Check Segments', 'Availability = min free seats across every segment of your leg.'],
            ['3. Hold Atomically', 'Lock capacity for 5 minutes with PostgreSQL row-level serialization.'],
            ['4. Pay Idempotently', 'Confirm with unique KR- PNR and balanced double-entry ledger entries.'],
            ['5. Track & Manage', 'Live updates, Kalman-smoothed GPS, and instant idempotent cancellations.'],
          ].map(([step, text]) => (
            <div key={step} className="rounded-lg bg-slate-50 p-4">
              <div className="font-bold text-brand-700">{step}</div>
              <p className="mt-1 text-xs text-slate-600">{text}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
