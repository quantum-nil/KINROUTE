# KINROUTE

**Enterprise & Peer-to-Peer Carpooling Platform** built as a modular monolith with IRCTC-style dynamic segment seat reservations, spatial driver discovery, double-entry financial accounting, real-time Socket.IO events, and an accountable Human-in-the-Loop AI Operations Agent.

## Architecture Overview

```text
apps/web (Next.js App Router, React, TypeScript, Tailwind)
   ├── REST API (HTTPS, Zod-validated) ──> apps/api (NestJS Modular Monolith)
   │                                          ├── Auth / RBAC / Refresh Token Rotation
   │                                          ├── Fleet & Kalman-Smoothed GPS Tracking
   │                                          ├── Rides & Ordered Stops
   │                                          ├── IRCTC Segment Inventory & FOR UPDATE Seat Holds
   │                                          ├── Spatial Discovery, Weighted & Hungarian Matching
   │                                          ├── Base Fare, Constrained Surge & CO₂ Estimator
   │                                          ├── Double-Entry Immutable Ledger & Reconciliation
   │                                          ├── Enterprise Organizations
   │                                          ├── Accountable AI Operations Agent (HITL)
   │                                          └── Prisma ORM ──> PostgreSQL + PostGIS
   └── Socket.IO (/realtime, JWT-auth) ──> Realtime Gateway (Advisory Events)

packages/shared (@kinroute/shared) — Pure algorithms, enums, Zod validation schemas
ml/simulation/simulator.py         — Discrete-event marketplace dispatch benchmark
```

## Quick Start (Reproducible Local Development)

### Prerequisites
- Node.js `>= 20`
- Docker Desktop (for PostgreSQL/PostGIS + Redis)
- Python `>= 3.10` (for `ml/simulation/simulator.py`)

### 1. Clone & Configure Environment
```bash
git clone https://github.com/quantum-nil/KINROUTE.git
cd KINROUTE
cp .env.example .env
```

### 2. Start PostgreSQL (PostGIS) & Redis
```bash
docker compose up -d
```

### 3. Install Dependencies, Generate Prisma & Run Migrations
```bash
npm install
npm run build:shared
npm run prisma:generate
npx prisma db push --schema=apps/api/prisma/schema.prisma
# Optional: enable PostGIS R-tree (GiST) spatial indexes
psql "$DATABASE_URL" -f apps/api/prisma/sql/postgis_indexes.sql
```

### 4. Run API & Web App
```bash
# Terminal 1 (API on http://localhost:4000/api/v1)
npm run dev:api

# Terminal 2 (Web on http://localhost:3000)
npm run dev:web
```

### 5. Run Tests & Marketplace Simulation
```bash
npm test
npm run sim
```

## Implemented Core Algorithms (`packages/shared`)

| Algorithm | Module | Formula / Purpose |
|---|---|---|
| **IRCTC Segment Availability** | `segment-availability.ts` | `Free_i = C_i - Confirmed_i - ActiveHeld_i`; `Available = min(Free_i)` for `p <= i < d` |
| **Haversine + Bounding Box** | `haversine.ts` | Fast straight-line pre-filter before road-network routing |
| **Weighted Driver Scoring** | `matching-score.ts` | `S(d,r) = w1*E + w2*D + w3*Q + w4*C` (normalized higher-is-better) |
| **Hungarian Bipartite Matching** | `matching-score.ts` | Exact Kuhn-Munkres minimum-cost assignment for dispatch batches |
| **Base Fare & Constrained Surge** | `fare.ts` | `F = (B + r_d*D + r_t*T)*surge + P + tolls - discount` with cap & smoothing |
| **Driver Repositioning Score** | `fare.ts` | `R_z = alpha*D_z - beta*S_z - gamma*E_z` |
| **GPS Validation & Kalman Filter** | `gps-filter.ts` | Sequence/timestamp ordering, jump rejection (>180 km/h), 1D/2D smoothing |
| **Fuel & CO₂ Estimator** | `sustainability.ts` | Shared vs. single-occupancy petrol baseline (2.31 kg CO₂/L) |

## Key API Endpoints (`/api/v1`)

- **Health:** `GET /health`
- **Auth:** `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `POST /auth/password-reset/request`, `POST /auth/password-reset/confirm`, `GET /auth/me`
- **Fleet:** `GET /fleet/profile`, `POST /fleet/vehicles`, `GET /fleet/vehicles`, `PATCH /fleet/online`, `POST /fleet/location`, `PATCH /fleet/drivers/:id/approval`
- **Rides (IRCTC Search):** `GET /rides/search`, `GET /rides/:rideId/availability`, `POST /rides`, `GET /rides/driver/me`, `PATCH /rides/:rideId/status`
- **Bookings & Holds:** `POST /bookings/holds`, `GET /bookings/holds/:holdId`, `POST /bookings/holds/:holdId/checkout`, `POST /bookings/:bookingId/cancel`, `GET /bookings/me`, `GET /bookings/:bookingId`
- **Matching:** `POST /matching/candidates`, `POST /matching/batch-assign`
- **Pricing:** `GET /pricing/estimate`
- **Payments & Ledger:** `GET /payments/wallet`, `POST /payments/wallet/topup`, `GET /payments/reconciliation`
- **Enterprise Orgs:** `GET /organizations/me`, `POST /organizations/members`
- **AI Ops (HITL):** `GET /ai-ops/alerts`, `POST /ai-ops/scan`, `PATCH /ai-ops/alerts/:alertId/decision`
- **Admin:** `GET /admin/overview`, `GET /admin/drivers`, `GET /admin/audit-logs`

## External Dependencies (Optional Plug-in Providers)

The platform runs end-to-end locally using built-in fallbacks (`haversine_fallback`, `sandbox` payments, `wallet`, `console` email, `rule_based` AI Ops). To enable live external services, set the corresponding variables in `.env`:

| Capability | Env Vars | Status |
|---|---|---|
| Live Road Routing & ETA | `MAPS_PROVIDER=google_maps`, `GOOGLE_MAPS_API_KEY` (or `OSRM_BASE_URL`) | Adapter ready; key needed |
| Live Payment Gateway | `PAYMENT_PROVIDER=razorpay` or `stripe` + secret/webhook keys | Adapter ready; keys needed |
| Transactional Email / SMS | `SMTP_*` or `TWILIO_*` | Placeholder logged in console |
| LLM AI Ops Explanations | `AI_PROVIDER=gemini`, `GEMINI_API_KEY` | Rule-based detector active |
| Object Storage (KYC Docs) | `STORAGE_PROVIDER=s3`, `S3_*` | Config placeholder |

## License

MIT — Copyright (c) 2026 Nilavra Nag
