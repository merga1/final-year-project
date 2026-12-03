# AquaSense — Updated Software Requirements Specification (SRS v2.0)

## 1. Purpose & Initial Release Scope

AquaSense is a Smart Water Utility Management Platform serving **one municipal/regional utility deployment area** in the initial release.

### 1.1 Access Control & Role Boundaries (Strict Single-Area Rule)
Only **three roles** exist in this release:
1. **Admin**: Full operational visibility and administrative control across the utility deployment (customers, technicians, smart meters, distribution assets, tariffs, billing, payments, NRW, inventory, reports, audit logs).
2. **Customer**: Scoped strictly to own account, assigned meter(s), telemetry/usage readings, bills, payments, notifications, and support tickets.
3. **Technician**: Scoped strictly to assigned support/installation/maintenance tickets, spare-part usage on assigned tasks, and operational meter/infrastructure records needed to execute assigned work.

> **Out-of-Scope Deferral**: Multi-area administrative hierarchy (`Federal`, `Region`, `Zone`, `Woreda`, `Utility Center` entities, isolation rules, and selectors) is **excluded** from the initial release per Section 2 scope rules and deferred to a post-acceptance multi-tenant phase. Existing `zone` / `operationalZone` strings serve solely as flat labels for map clustering and reporting.

All role and record-level ownership checks **must be enforced in NestJS guards and services**, never via frontend filtering alone.

---

## 2. Functional Requirements

### FR-1: Authentication, Authorization & Security
- **FR-1.1**: JWT access tokens (short-lived, e.g., 15m–1h) paired with rotated, DB-stored `refresh_sessions` enabling immediate revocation on password change or account suspension.
- **FR-1.2**: `JwtStrategy.validate()` must verify live DB `accountStatus` for **both** Customers and Technicians on every request.
- **FR-1.3**: `@Roles('customer')` must protect all `/api/mobile/*` customer endpoints; `@Roles('technician')` protects technician endpoints; `@Roles('admin')` protects admin endpoints.
- **FR-1.4**: `passwordHash` and device secrets must never be serialized in any API response.
- **FR-1.5**: Login endpoints apply rate limiting and temporary exponential lockout after repeated failures; admin Next.js cookies (`sw_token`) must use `httpOnly: true` via Next.js BFF/server proxy or secure cookie pattern.
- **FR-1.6**: Real `POST /auth/forgot-password` and `POST /auth/reset-password` backed by single-use expiring hashed tokens.

### FR-2: Real IoT Telemetry & Valve Command Lifecycle
- **FR-2.1**: Replace global `DEVICE_API_KEY` with per-device API credentials (`device_credentials`) supporting rotation, revocation, and optional HMAC-SHA256 payload verification.
- **FR-2.2**: Telemetry ingestion (`POST /api/devices/readings`) accepts `deviceTimestamp`, `sequenceNumber`, flow rate, cumulative total usage, turbidity, pressure, battery/signal metrics, plus optional water-quality fields (`ph`, `conductivityUsCm`, `residualChlorineMgL`, `temperatureC`), validating monotonicity/window bounds and storing composite-indexed rows.
- **FR-2.3**: Valve control (`POST /api/admin/devices/:id/valve` or `/api/mobile/valve`) enqueues a `ValveCommand` in `pending` state. ESP32 polls `GET /api/devices/:meterId/commands/pending` (marked `dispatched`) and posts result to `POST /api/devices/:meterId/commands/:commandId/ack` (`acknowledged` or `failed`). Unacknowledged commands expire to `timed_out` after a configurable timeout, and `device.valveState` updates **only** on device acknowledgement.

### FR-3: Water Distribution Management
- **FR-3.1**: Manage **Water Sources** (reservoirs, boreholes, treatment plants, springs): location, design capacity, status, and supplied volume logs (telemetry or manual entry).
- **FR-3.2**: Manage **Reservoirs & Tanks**: max/current capacity, level history logs (telemetry or manual), automated low-level and overflow alerts.
- **FR-3.3**: Manage **Pumps**: operating status (`running`/`standby`/`fault`/`maintenance`), telemetry/manual logs, maintenance history, failure alerts.
- **FR-3.4**: Manage **Distribution Network**: operational zones, pipeline segments (`pathCoordinates`, diameter, material, status), reported leaks, and repair linking.

### FR-4: Non-Revenue Water (NRW) Management
- **FR-4.1**: Configurable Water Balance calculation:
  $$\text{NRW Volume} = \text{System Input Volume} - \text{Billed Authorized Consumption}$$
  $$\text{NRW \%} = \frac{\text{System Input Volume} - \text{Billed Authorized Consumption}}{\text{System Input Volume}} \times 100$$
- **FR-4.2**: Breakdown distinguishing **Billed Authorized Consumption**, **Unbilled Authorized Consumption**, **Apparent Losses**, and **Physical Losses** when source/leak data exists.
- **FR-4.3**: Monthly and yearly NRW reports, operational-zone comparisons, high-loss zone highlighting, and admin dashboard trend charts calculated identically on backend and frontend.

### FR-5: GIS & Map-Based Monitoring
- **FR-5.1**: Interactive OpenStreetMap + Leaflet map in `admin-dashboard` rendering meters (color-coded online/offline/warning/valve state), customers (when permitted), technician active locations/assignments, reported leaks, reservoirs, pumps, and pipelines.
- **FR-5.2**: Filters by meter status, device/infrastructure type, and flat operational zone.
- **FR-5.3**: Selecting any marker opens an inspection drawer showing latest telemetry, connectivity, recent alerts, and quick links to tickets/device details.

### FR-6: Advanced Leak & Consumption Anomaly Detection
- **FR-6.1**: Configurable `anomaly_rules` per customer category / meter type:
  - Unusually high daily consumption vs rolling baseline (accounting for missing reading days).
  - Continuous flow during configured inactive hours (e.g., 00:00–04:00) or beyond a minimum duration.
  - Elevated minimum night flow (`MNF`).
  - Sudden short-window surge or suspicious negative/zero-jump readings.
- **FR-6.2**: All alerts use non-definitive wording such as **"Possible Leak Detected"** (never asserting confirmed leak from flow data alone), record `detectionReason` and `severity`, notify Customer + Admins, and support acknowledgement and escalation to a Support Ticket with valid linked `customerId` and `deviceId`.

### FR-7: Water Quality Monitoring
- **FR-7.1**: Replace hardcoded turbidity-only `'Safe'` verdict with configurable `water_quality_thresholds`.
- **FR-7.2**: Unless all enabled regulated parameters are measured and within limits, display statuses such as `Normal (Turbidity Only — Incomplete Panel)`, `Turbidity Advisory`, or `Contamination Alert`, avoiding false safety assurances. Support pH, conductivity, residual chlorine, and temperature in ingestion, storage, and UI.

### FR-8: Tariff Management & Automated Billing
- **FR-8.1**: CRUD for `tariffs` and progressive `tariff_blocks` scoped by `customerCategory` (`residential`, `commercial`, `industrial`, `institutional`) with fixed monthly charges, block rates, unit size clarity (e.g., ETB per 100L or per m³, rendered consistently across all UIs), and effective `effectiveFrom`/`effectiveTo` dates.
- **FR-8.2**: Scheduled monthly billing job (`@nestjs/schedule`) with cutoff dates, due dates, grace periods, and overdue detection.
- **FR-8.3**: Idempotent execution guarded by unique index `(customerId, billingPeriod)`; handles missing readings via explicitly tagged `isEstimated = true` bills, supports subsequent `bill_adjustments` reconciliation, accounts for meter replacement rollover (`replacedMeterRolloverLiters`), preserves `tariffSnapshot` on each bill, and supports `bill_disputes`. All manual changes write to `audit_logs`.

### FR-9: Payment Verification & Reconciliation (Chapa)
- **FR-9.1**: State machine: `PENDING -> PROCESSING -> VERIFIED/PAID`, plus `FAILED`, `CANCELLED`, `EXPIRED`, `REFUNDED`.
- **FR-9.2**: Backend creates Chapa transaction with unique `txRef` and idempotency key, stores expected amount/currency, validates webhook HMAC signature against `CHAPA_WEBHOOK_SECRET`, calls Chapa Verify API before marking `VERIFIED/PAID`, verifies amount & currency match, stores deduplicated `payment_webhook_events`, and atomically settles the linked `Bill`.
- **FR-9.3**: Admin reconciliation view listing gateway discrepancies, expired/failed transactions, and refunds.

### FR-10: Meter Lifecycle & Maintenance History
- **FR-10.1**: Track full `meter_lifecycle_events` (`inventory` -> `assigned` -> `active` -> `calibrated` / `fault` / `repaired` -> `replaced` -> `decommissioned`) linked to tickets/technicians and final reading values.

### FR-11: Inventory & Spare Parts Management
- **FR-11.1**: Manage parts catalog, unit costs, `reorderThreshold`, low-stock alerts, and transactional `issue_ticket` / `issue_pump` / `restock` logs.

### FR-12: Notifications, Audit & Reporting
- **FR-12.1**: Multi-channel notification dispatcher supporting in-app DB delivery + pluggable adapters for FCM Push, SMS, and Email (`notification_preferences` + `notification_deliveries` retry log).
- **FR-12.2**: Automatic `AuditLog` interceptor/service calls on all authentication, admin CRUD, billing/tariff adjustment, payment settlement, valve command, and ticket dispatch events.
- **FR-12.3**: Exportable monthly/yearly financial, NRW, consumption, water quality, and technician SLA reports in **CSV, Excel (`.xlsx`), and PDF**.

### FR-13: Mobile App Offline Reliability
- **FR-13.1**: Local structured cache (e.g., SQLite/Hive/Secure Storage) for customer home, usage, bills, tickets, and technician assigned tasks with visible "Last synced at" indicator.
- **FR-13.2**: Queued outbox for technician updates (GPS location, notes, status transitions) and customer support tickets with `idempotencyKey` headers and automatic replay upon reconnection.

---

## 3. Non-Functional Requirements & Scale Assumptions

### 3.1 Deployment Scale Assumptions (Configurable Targets)
All performance NFRs are calibrated for a single municipal utility deployment in the initial release:
- **Registered Smart Meters**: 1,000 – 25,000 active devices.
- **Telemetry Cadence**: Default 60s–900s interval (configurable); peak burst ~50–400 readings/sec.
- **Active Users**: Up to 25,000 customer accounts, 100 technicians, 25 admin operators.

### 3.2 Measurable Targets
- **NFR-1 (API Latency)**: p95 < 250 ms for standard CRUD/mobile home endpoints; p95 < 500 ms for GIS map queries (with indexed pagination/bbox filtering) under assumed load.
- **NFR-2 (Telemetry Ingestion)**: Process >= 200 reading inserts/sec on PostgreSQL with composite `(meterId, timestamp)` indexing without table locks.
- **NFR-3 (Availability & Data Safety)**: Zero unmigrated schema mutations in production (`synchronize: false` + versioned migrations); zero duplicate bills or double-applied payments via DB unique constraints & transactions.
- **NFR-4 (Database Portability)**: Every schema entity, migration, and query runs identically in SQLite (local/CI tests) and PostgreSQL (production).
- **NFR-5 (Security Compliance)**: Zero hardcoded credentials in source/config; all auth secrets loaded strictly from environment; `passwordHash` omitted from all DTO/entity projections; RBAC & ownership verified by automated integration tests.
- **NFR-6 (Maintainability & Test Coverage)**: >= 80% unit/integration test coverage on billing math, tariff block pricing, NRW water balance, Chapa webhook verification, RBAC guards, and valve command state transitions.

---

## 4. Target API Surface Summary (Fixes + New Namespaces)

### 4.1 Fixes to Existing Endpoints
- Enforce `@Roles('customer')` on all `/api/mobile/*` routes.
- Strip `passwordHash` globally via serialization/projection on `/api/admin/customers*` and `/api/admin/technicians*`.
- Fix `GET /api/admin/customers/:id` to include summary `phone`, `category`, `recentBills`, `openTickets`, `recentAlerts` expected by `customer-detail-client.tsx`.
- Fix `GET /api/admin/alerts` to include `customerId`, `customerName`, `deviceId`, `meterId`, and `zone` for reliable ticket escalation.
- Align `Device` & `DeviceReading` responses with UI expectations (`flowRateLpm`, `totalUsageLiters`, `simNumber`, `firmwareVersion`).

### 4.2 New & Expanded Endpoints
- **Auth**: `POST /api/auth/refresh`, `POST /api/auth/logout`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`.
- **IoT Commands & Credentials**: `POST /api/admin/devices/:id/credentials/rotate`, `GET /api/devices/:meterId/commands/pending`, `POST /api/devices/:meterId/commands/:commandId/ack`, `POST/GET /api/admin/devices/:id/lifecycle`.
- **Tariffs & Billing**: `CRUD /api/admin/tariffs`, `POST /api/admin/billing/run-monthly`, `POST /api/admin/bills/:id/adjustments`, `POST /api/mobile/bills/:id/disputes`, `PATCH /api/admin/disputes/:id`.
- **Payments**: `POST /api/mobile/payments/chapa/init`, `POST /api/payments/chapa/webhook` (public, HMAC-verified), `POST /api/mobile/payments/:id/verify`, `GET /api/admin/payments/reconciliation`.
- **Distribution & NRW**: `CRUD /api/admin/distribution/sources`, `.../reservoirs`, `.../pumps`, `.../pipelines`, `.../leaks`; `POST /api/admin/nrw/calculate`, `GET /api/admin/nrw/reports`.
- **GIS**: `GET /api/admin/gis/overview` (meters, alerts/leaks, technicians, distribution assets with query filters).
- **Anomaly & Water Quality**: `CRUD /api/admin/anomaly-rules`, `POST /api/admin/alerts/:id/acknowledge`, `POST /api/admin/alerts/:id/escalate`, `CRUD /api/admin/water-quality/thresholds`.
- **Inventory & Reports**: `CRUD /api/admin/inventory/items`, `POST /api/admin/inventory/transactions`, `GET /api/admin/reports/:type/export?format=csv|xlsx|pdf`.
- **Notifications**: `GET/PATCH /api/notifications/preferences`.
