'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { apiFetch, getAccessToken, WS_URL } from '@/lib/api';

export default function PassengerPage() {
  const [origin, setOrigin] = useState('');
  const [destination, setDestination] = useState('');
  const [date, setDate] = useState('');
  const [passengers, setPassengers] = useState(1);
  const [results, setResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);

  const [activeHold, setActiveHold] = useState<any | null>(null);
  const [holdSecondsLeft, setHoldSecondsLeft] = useState<number>(0);
  const [bookings, setBookings] = useState<any[]>([]);
  const [wallet, setWallet] = useState<any | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const socketRef = useRef<Socket | null>(null);

  const loadAccountData = useCallback(async () => {
    if (!getAccessToken()) return;
    try {
      const [b, w] = await Promise.all([apiFetch('/bookings/me'), apiFetch('/payments/wallet')]);
      setBookings(b || []);
      setWallet(w || null);
    } catch {
      // Unauthenticated or API unreachable
    }
  }, []);

  const fetchRides = useCallback(async () => {
    setSearching(true);
    setErrorMsg(null);
    try {
      const params = new URLSearchParams();
      if (origin) params.set('origin', origin);
      if (destination) params.set('destination', destination);
      if (date) params.set('date', date);
      params.set('passengers', String(passengers));
      const data = await apiFetch(`/rides/search?${params.toString()}`);
      setResults(data.items || []);
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setSearching(false);
    }
  }, [origin, destination, date, passengers]);

  const fetchRidesRef = useRef(fetchRides);
  fetchRidesRef.current = fetchRides;

  useEffect(() => {
    setIsLoggedIn(Boolean(getAccessToken()));
    loadAccountData();
    fetchRides();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live advisory seat updates via Socket.IO; authoritative state is always refetched via REST.
  useEffect(() => {
    const token = getAccessToken();
    if (!token) return;

    const socket = io(`${WS_URL}/realtime`, {
      auth: { token },
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => setLiveConnected(true));
    socket.on('disconnect', () => setLiveConnected(false));
    socket.on('availability:updated', () => {
      void fetchRidesRef.current();
    });

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setLiveConnected(false);
    };
  }, []);

  // Subscribe to rooms for all currently displayed rides
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !liveConnected) return;
    for (const ride of results) {
      socket.emit('ride:subscribe', { rideId: ride.rideId });
    }
  }, [results, liveConnected]);

  useEffect(() => {
    if (!activeHold?.expiresAt) return;
    const timer = setInterval(() => {
      const left = Math.max(0, Math.floor((new Date(activeHold.expiresAt).getTime() - Date.now()) / 1000));
      setHoldSecondsLeft(left);
      if (left === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [activeHold]);

  async function handleSearch(e?: React.FormEvent) {
    e?.preventDefault();
    await fetchRides();
  }

  async function handleHold(ride: any) {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const hold = await apiFetch('/bookings/holds', {
        method: 'POST',
        body: JSON.stringify({
          rideId: ride.rideId,
          pickupStopId: ride.matchedSegment.pickupStop.id,
          dropoffStopId: ride.matchedSegment.dropoffStop.id,
          seats: passengers,
          idempotencyKey: `hold-${ride.rideId}-${Date.now()}`,
        }),
      });
      setActiveHold(hold);
      setStatusMsg(`Seat hold created! Complete checkout within 5 minutes.`);
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  }

  async function handleCheckout(paymentMethod: 'sandbox' | 'wallet') {
    if (!activeHold) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiFetch(`/bookings/holds/${activeHold.id}/checkout`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod,
          idempotencyKey: `pay-${activeHold.id}`,
        }),
      });
      setStatusMsg(`Booking CONFIRMED! PNR Reference: ${res.booking.bookingReference}`);
      setActiveHold(null);
      loadAccountData();
      handleSearch();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  }

  async function handleCancel(bookingId: string) {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await apiFetch(`/bookings/${bookingId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Passenger requested cancellation' }),
      });
      setStatusMsg('Booking cancelled. Seats released and refund credited to wallet.');
      loadAccountData();
      handleSearch();
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  }

  async function handleTopup() {
    try {
      const updated = await apiFetch('/payments/wallet/topup', {
        method: 'POST',
        body: JSON.stringify({ amount: 500 }),
      });
      setWallet(updated);
      setStatusMsg('Added 500 sandbox credits to your wallet.');
    } catch (err: any) {
      setErrorMsg(err.message);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Passenger Journey Search</h1>
          <p className="text-sm text-slate-600">
            IRCTC-style segment-based seat search with atomic 5-minute seat holds.
            {isLoggedIn && (
              <span
                className={`ml-2 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${
                  liveConnected ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'
                }`}
              >
                {liveConnected ? '● Live seat updates' : '○ Manual refresh'}
              </span>
            )}
          </p>
        </div>
        {isLoggedIn && wallet && (
          <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm shadow-sm">
            <span>
              Wallet: <strong>{wallet.currency} {Number(wallet.balance ?? 0).toFixed(2)}</strong>
            </span>
            <button
              onClick={handleTopup}
              className="rounded bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-700"
            >
              +500 Sandbox
            </button>
          </div>
        )}
      </div>

      <form
        onSubmit={handleSearch}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-5"
      >
        <input
          placeholder="Origin stop (e.g. Kolkata)"
          value={origin}
          onChange={(e) => setOrigin(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          placeholder="Destination stop (e.g. Burdwan)"
          value={destination}
          onChange={(e) => setDestination(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <input
          type="number"
          min={1}
          max={8}
          value={passengers}
          onChange={(e) => setPassengers(Number(e.target.value))}
          className="rounded-md border border-slate-300 px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={searching}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {searching ? 'Searching...' : 'Search Seats'}
        </button>
      </form>

      {errorMsg && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{errorMsg}</div>}
      {statusMsg && <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{statusMsg}</div>}

      {activeHold && (
        <div className="rounded-xl border-2 border-brand-500 bg-brand-50 p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-bold text-slate-900">Active Seat Hold</h2>
              <p className="text-sm text-slate-700">
                {activeHold.pickupStop?.name} → {activeHold.dropoffStop?.name} · {activeHold.seats} seat(s) ·{' '}
                <strong>{activeHold.currency} {activeHold.fareSnapshot}</strong>
              </p>
              <p className="mt-1 text-xs font-semibold text-amber-700">
                Expires in {Math.floor(holdSecondsLeft / 60)}:{String(holdSecondsLeft % 60).padStart(2, '0')} (server-authoritative)
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={() => handleCheckout('sandbox')}
                disabled={holdSecondsLeft === 0}
                className="rounded-md bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                Confirm (Sandbox Pay)
              </button>
              <button
                onClick={() => handleCheckout('wallet')}
                disabled={holdSecondsLeft === 0}
                className="rounded-md border border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
              >
                Pay with Wallet
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">Available Journeys ({results.length})</h2>
        {results.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            No matching rides found yet. Drivers can publish multi-stop rides from the Driver Dashboard.
          </div>
        ) : (
          results.map((ride) => (
            <div
              key={ride.rideId}
              className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div>
                <div className="font-bold text-slate-900">
                  {ride.matchedSegment.pickupStop.name} → {ride.matchedSegment.dropoffStop.name}
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  Route: {ride.originName} → {ride.destinationName} · Driver: {ride.driverName} ·{' '}
                  {ride.vehicle.make} {ride.vehicle.model} ({ride.vehicle.type})
                </div>
                <div className="mt-2 flex flex-wrap gap-2 text-xs">
                  <span className="rounded bg-brand-50 px-2 py-0.5 font-semibold text-brand-700">
                    {ride.availableSeats} / {ride.totalCapacity} seats free on this segment
                  </span>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-slate-700">
                    ~{ride.matchedSegment.estimatedDistanceKm} km · {ride.matchedSegment.estimatedDurationMinutes} min
                  </span>
                  <span className="rounded bg-emerald-50 px-2 py-0.5 text-emerald-700">
                    Est. CO₂ saved: {ride.sustainabilityEstimate.co2SavedKg} kg
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xl font-extrabold text-slate-900">
                  {ride.fareEstimate.currency} {ride.fareEstimate.totalFare}
                </div>
                <button
                  onClick={() => handleHold(ride)}
                  className="mt-2 rounded-md bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                >
                  Hold {passengers} Seat(s)
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {isLoggedIn && (
        <div className="space-y-3 pt-4">
          <h2 className="text-lg font-bold text-slate-900">My Bookings ({bookings.length})</h2>
          {bookings.length === 0 ? (
            <p className="text-sm text-slate-500">No bookings yet.</p>
          ) : (
            <div className="space-y-2">
              {bookings.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4 text-sm shadow-sm"
                >
                  <div>
                    <span className="font-mono font-bold text-brand-700">{b.bookingReference}</span>{' '}
                    <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">
                      {b.status}
                    </span>
                    <div className="mt-1 text-slate-700">
                      {b.pickupStop?.name} → {b.dropoffStop?.name} ({b.seats} seat(s)) · {b.currency} {b.fareAmount}
                    </div>
                  </div>
                  {b.status === 'CONFIRMED' && (
                    <button
                      onClick={() => handleCancel(b.id)}
                      className="rounded-md border border-red-300 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                    >
                      Cancel & Refund
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
