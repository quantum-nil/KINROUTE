'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function DriverPage() {
  const [profile, setProfile] = useState<any | null>(null);
  const [rides, setRides] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  // Vehicle form
  const [make, setMake] = useState('Hyundai');
  const [model, setModel] = useState('Aura');
  const [plateNumber, setPlateNumber] = useState('WB02AB1234');
  const [seatCapacity, setSeatCapacity] = useState(4);

  // Ride form
  const [vehicleId, setVehicleId] = useState('');
  const [originName, setOriginName] = useState('Kolkata');
  const [midStop, setMidStop] = useState('Burdwan');
  const [destName, setDestName] = useState('Durgapur');
  const [rideSeats, setRideSeats] = useState(4);

  // GPS form
  const [gpsLat, setGpsLat] = useState(22.5726);
  const [gpsLng, setGpsLng] = useState(88.3639);
  const [gpsSeq, setGpsSeq] = useState(1);

  async function loadDriverData() {
    try {
      const [p, r] = await Promise.all([apiFetch('/fleet/profile'), apiFetch('/rides/driver/me')]);
      setProfile(p);
      setRides(r || []);
      if (p?.vehicles?.length && !vehicleId) {
        setVehicleId(p.vehicles[0].id);
      }
    } catch (err: any) {
      setError(err.message || 'Sign in as a DRIVER account to manage vehicles and rides.');
    }
  }

  useEffect(() => {
    loadDriverData();
  }, []);

  async function addVehicle(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      await apiFetch('/fleet/vehicles', {
        method: 'POST',
        body: JSON.stringify({
          make,
          model,
          year: 2024,
          plateNumber,
          color: 'White',
          vehicleType: 'SEDAN',
          seatCapacity,
          fuelEfficiencyKmPerL: 18,
        }),
      });
      setMsg('Vehicle registered.');
      loadDriverData();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function toggleOnline() {
    setError(null);
    try {
      await apiFetch('/fleet/online', {
        method: 'PATCH',
        body: JSON.stringify({ isOnline: !profile?.isOnline }),
      });
      loadDriverData();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function publishRide(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    const now = Date.now();
    try {
      await apiFetch('/rides', {
        method: 'POST',
        body: JSON.stringify({
          vehicleId,
          originName,
          destinationName: destName,
          departureTime: new Date(now + 2 * 3600 * 1000).toISOString(),
          totalCapacity: rideSeats,
          stops: [
            {
              sequence: 0,
              name: originName,
              lat: 22.5726,
              lng: 88.3639,
              estimatedArrival: new Date(now + 2 * 3600 * 1000).toISOString(),
              estimatedDeparture: new Date(now + 2 * 3600 * 1000).toISOString(),
            },
            {
              sequence: 1,
              name: midStop,
              lat: 23.2324,
              lng: 87.8615,
              estimatedArrival: new Date(now + 4 * 3600 * 1000).toISOString(),
              estimatedDeparture: new Date(now + 4.1 * 3600 * 1000).toISOString(),
            },
            {
              sequence: 2,
              name: destName,
              lat: 23.5204,
              lng: 87.3119,
              estimatedArrival: new Date(now + 5.5 * 3600 * 1000).toISOString(),
              estimatedDeparture: new Date(now + 5.5 * 3600 * 1000).toISOString(),
            },
          ],
        }),
      });
      setMsg('Multi-stop ride published with IRCTC-style segment availability!');
      loadDriverData();
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function sendGpsFix(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      const res = await apiFetch('/fleet/location', {
        method: 'POST',
        body: JSON.stringify({
          lat: Number(gpsLat),
          lng: Number(gpsLng),
          sequence: gpsSeq,
          recordedAt: new Date().toISOString(),
        }),
      });
      setGpsSeq((s) => s + 1);
      setMsg(`GPS fix accepted & Kalman-smoothed (${res.smoothed.lat.toFixed(4)}, ${res.smoothed.lng.toFixed(4)})`);
    } catch (err: any) {
      setError(err.message);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Driver Operations Dashboard</h1>
          <p className="text-sm text-slate-600">
            Manage vehicles, publish multi-stop rides, stream validated GPS, and inspect segment occupancy.
          </p>
        </div>
        {profile && (
          <div className="flex items-center gap-3 text-sm">
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                profile.isApproved ? 'bg-brand-100 text-brand-700' : 'bg-amber-100 text-amber-800'
              }`}
            >
              {profile.isApproved ? 'Approved Driver' : 'Pending Admin Approval'}
            </span>
            <button
              onClick={toggleOnline}
              className={`rounded-md px-4 py-1.5 text-xs font-semibold text-white ${
                profile.isOnline ? 'bg-red-600 hover:bg-red-700' : 'bg-brand-600 hover:bg-brand-700'
              }`}
            >
              {profile.isOnline ? 'Go Offline' : 'Go Online'}
            </button>
          </div>
        )}
      </div>

      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {msg && <div className="rounded-lg bg-brand-50 p-3 text-sm text-brand-700">{msg}</div>}

      <div className="grid gap-6 lg:grid-cols-3">
        <form onSubmit={addVehicle} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Register Vehicle</h2>
          <input value={make} onChange={(e) => setMake(e.target.value)} placeholder="Make" className="w-full rounded border px-3 py-1.5 text-sm" />
          <input value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model" className="w-full rounded border px-3 py-1.5 text-sm" />
          <input value={plateNumber} onChange={(e) => setPlateNumber(e.target.value)} placeholder="Plate Number" className="w-full rounded border px-3 py-1.5 text-sm" />
          <input type="number" min={1} max={12} value={seatCapacity} onChange={(e) => setSeatCapacity(Number(e.target.value))} className="w-full rounded border px-3 py-1.5 text-sm" />
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-xs font-semibold text-white">Add Vehicle</button>
        </form>

        <form onSubmit={publishRide} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Publish Multi-Stop Ride</h2>
          <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="w-full rounded border px-3 py-1.5 text-sm">
            <option value="">Select vehicle...</option>
            {profile?.vehicles?.map((v: any) => (
              <option key={v.id} value={v.id}>{v.make} {v.model} ({v.plateNumber})</option>
            ))}
          </select>
          <input value={originName} onChange={(e) => setOriginName(e.target.value)} placeholder="Origin stop" className="w-full rounded border px-3 py-1.5 text-sm" />
          <input value={midStop} onChange={(e) => setMidStop(e.target.value)} placeholder="Intermediate stop" className="w-full rounded border px-3 py-1.5 text-sm" />
          <input value={destName} onChange={(e) => setDestName(e.target.value)} placeholder="Destination stop" className="w-full rounded border px-3 py-1.5 text-sm" />
          <input type="number" min={1} max={8} value={rideSeats} onChange={(e) => setRideSeats(Number(e.target.value))} className="w-full rounded border px-3 py-1.5 text-sm" />
          <button type="submit" className="w-full rounded bg-brand-600 py-2 text-xs font-semibold text-white">Publish Ride</button>
        </form>

        <form onSubmit={sendGpsFix} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="font-bold text-slate-900">Stream GPS Fix (Kalman)</h2>
          <input type="number" step="0.0001" value={gpsLat} onChange={(e) => setGpsLat(Number(e.target.value))} className="w-full rounded border px-3 py-1.5 text-sm" />
          <input type="number" step="0.0001" value={gpsLng} onChange={(e) => setGpsLng(Number(e.target.value))} className="w-full rounded border px-3 py-1.5 text-sm" />
          <div className="text-xs text-slate-500">Next sequence #: {gpsSeq}</div>
          <button type="submit" className="w-full rounded bg-slate-900 py-2 text-xs font-semibold text-white">Send Validated Fix</button>
        </form>
      </div>

      <div className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">My Published Rides ({rides.length})</h2>
        {rides.map((ride) => (
          <div key={ride.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap justify-between gap-2">
              <div className="font-bold text-slate-900">
                {ride.originName} → {ride.destinationName}
              </div>
              <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-semibold">{ride.status}</span>
            </div>
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {ride.segmentAvailability?.map((seg: any) => (
                <div key={seg.segmentIndex} className="rounded border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="font-semibold text-slate-800">
                    {ride.stops[seg.fromSequence]?.name} → {ride.stops[seg.toSequence]?.name}
                  </div>
                  <div className="mt-1 text-slate-600">
                    Confirmed: {seg.confirmedOccupied} · Held: {seg.activeHeld} ·{' '}
                    <strong className="text-brand-700">Free: {seg.freeCapacity}/{seg.totalCapacity}</strong>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
