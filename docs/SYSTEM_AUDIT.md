# AquaSense — System Audit (Phase 0 Assessment)

## 1. Executive Summary

AquaSense is a multi-tier Smart Water Utility Management Platform composed of:
- **Backend API**: NestJS 11 + TypeORM (`backend/`), supporting local SQLite (`better-sqlite3`) and production PostgreSQL/Supabase (`pg`), deployed via Vercel serverless (`backend/api/index.js`).
- **Admin Dashboard**: Next.js 15 App Router (`admin-dashboard/`) communicating with the backend API and authenticating via Next.js route handlers (`app/api/auth/login/route.ts`).
- **Mobile Application**: Flutter (`mobile-app/`) serving both Customers and Technicians in a unified login flow (`login_screen.dart` -> Customer tabs or `TechnicianDashboard`).
- **IoT Simulator**: Node.js telemetry simulator (`backend/scripts/meter-simulator.mjs`) and sample payload contract (`shared/contracts/device-reading.example.json`).

While core CRUD workflows, basic telemetry ingestion, technician dispatch, and notifications work end-to-end, **critical security vulnerabilities, simulated hardware/payment behaviors, broken frontend-backend field mappings, missing database migrations/indexes, and zero automated backend tests** prevent the platform from being production-ready.

---

## 2. Existing Architecture Overview

| Layer | Technology & Entry Points | Current Characteristics |
|---|---|---|
| Backend API | NestJS 11 (`backend/src/main.ts`, `app.module.ts`, `api/index.js`) | Modular Nest architecture: `auth`, `customers`, `technicians`, `devices`, `readings`, `alerts`, `support-tickets`, `billing`, `payments`, `notifications`, `audit`, `database`, plus `AppController`/`AppService` for mobile/shared aggregation. `socket.io` is listed in `backend/package.json`, but no WebSocket gateway is implemented. `@nestjs/schedule` is not installed. |
| Persistence | TypeORM 1.1.1 (`database/database.module.ts`) | Dual driver support (`better-sqlite3` locally, `pg` for PostgreSQL/Supabase). Schema management relies on `synchronize` and a one-off script (`scripts/migrate-db.mjs`) rather than TypeORM migrations. Seeded by `database/seed.ts`. |
| Admin Dashboard | Next.js 15 App Router (`admin-dashboard/app/`, `lib/admin-api.ts`, `lib/auth.ts`, `components/`) | Server shell + client pages (`customers`, `devices`, `billing`, `payments`, `alerts`, `support-tickets`, `technicians`, `usage-analytics`, `audit`, `profile`). Uses client-side `getCookie('sw_token')` for direct backend calls. |
| Mobile App | Flutter (`mobile-app/lib/`) | Unified auth (`auth_service.dart`, `api_client.dart`), customer screens (`home_screen.dart`, `usage_screen.dart`, `bills_screen.dart`, `support_screen.dart`, `notifications_screen.dart`, `profile_screen.dart`), technician workspace (`technician_dashboard.dart`, `technician_repository.dart`), and `geolocator: ^13.0.2` GPS integration. |
| IoT & Contracts | `shared/contracts/device-reading.example.json`, `backend/scripts/meter-simulator.mjs` | HTTP-based telemetry posting to backend endpoints protected by a shared `DEVICE_API_KEY` (`device-key.guard.ts`). |

---

## 3. Feature Implementation Status

### 3.1 Working Features
1. **Authentication & Account Provisioning (Core)**:
   - Admin, Customer, and Technician login (`POST /auth/login`), Customer registration (`POST /auth/register`), password change (`auth.service.ts`), and technician mandatory password change (`mustChangePassword` flag).
   - Admin dashboard login route (`admin-dashboard/app/api/auth/login/route.ts`) and RBAC shell layout.
2. **Customer & Technician Management**:
   - Customer and Technician CRUD endpoints in `customers.controller.ts` and `technicians.controller.ts` and matching Next.js views.
3. **Device Registry & Telemetry Ingestion**:
   - Registering smart meters (`devices.controller.ts`, `devices.service.ts`), recording GPS coordinates (`latitude`, `longitude`), and ingesting readings (`readings.controller.ts`, `readings.service.ts`).
   - Latest telemetry aggregation on mobile home (`AppService`) and usage analytics page (`usage-analytics-client.tsx`).
4. **Support Ticket & Technician Dispatch Workflow**:
   - Ticket creation, technician assignment, `accepted` / `in_progress` transitions, GPS meter-location capture with **"Use Current Location"** (`geolocator: ^13.0.2`), ticket-gated meter location/activation (`setMeterLocation` and `activateTicketMeter` require `accepted` or `in_progress` ticket status), and ticket closure (`support-tickets.service.ts`, `technician_dashboard.dart`).
5. **In-App Notifications**:
   - `NotificationsService` (`notifyAdmins()`, technician `userId` normalization, customer/technician targeted notifications), unread count badges and tab refresh in `mobile-app` (`main.dart`, `notifications_screen.dart`), and admin header bell dropdown (`header-notifications.tsx`, `admin-shell-client.tsx`).
6. **Basic Alerts & Billing Views**:
   - Basic `Alert` creation (`flowRateLpm > 30` in `DevicesService`) and CRUD listing (`alerts.controller.ts`).
   - Existing `Bill` records display and manual bill CRUD (`billing.controller.ts`, `billing-client.tsx`, `bills_screen.dart`).

### 3.2 Partially Implemented Features
1. **Billing & Consumption Calculation (`billing.service.ts`, `readings.service.ts`)**:
   - `BillingService.generateFromCumulativeReadings()` exists in `billing.service.ts` (`amountEtb = Math.round((netUsageLiters * rate) / 100)` with hardcoded `rate = 5`), but it is **never triggered automatically** by a cron job or dedicated scheduler endpoint.
   - `ReadingsService.usageSince()` computes `last - first` within a window, returning `0` if `< 2` readings exist, without handling meter resets, replacements, rollover, or missing telemetry gaps.
2. **Water Quality Monitoring (`app.service.ts`)**:
   - Evaluates water status (`'Safe'` vs warning/`'Contaminated'`) strictly from `turbidityNtu` thresholds (`<= 5`, `<= 15`, `> 15`). Does not track pH, conductivity, residual chlorine, or temperature, and makes an unsafe claim of "Safe" water from turbidity alone.
3. **Audit Logging (`audit.service.ts`, `audit.controller.ts`)**:
   - `AuditLog` entity and `GET/POST /api/admin/audit-logs` exist, plus manual UI viewer (`audit-client.tsx`), but **backend services do not automatically emit audit logs** on sensitive operations (logins, valve changes, billing edits, meter activation, role/account updates).
4. **Role-Based Access Control (`jwt.strategy.ts`, `roles.guard.ts`)**:
   - `@Roles(...)` and `RolesGuard` protect admin/technician routes, but are missing from customer mobile endpoints (`GET/POST /api/mobile/...`), and `JwtStrategy.validate()` does not verify technician DB account status on every request.
5. **Chapa Payment Initiation (`payments.service.ts`)**:
   - Creates `pending` payment records with a `CHAPA_CHECKOUT_URL` fallback, lacking live Chapa initialization, callback/webhook verification, gateway polling/verify API, and bill settlement automation.

### 3.3 Simulated or Stubbed Features
1. **Remote Valve Control (`devices.service.ts`)**:
   - `setValve()` immediately writes `ValveCommand` with `status: 'confirmed'` and updates `device.valveState` in the database without waiting for physical ESP32 polling, acknowledgement, timeout handling, or failure retry.
2. **Forgot Password Flow (`auth.service.ts`)**:
   - `POST /auth/forgot-password` is a stub returning a static success response without token generation, expiry, or email/SMS delivery.
3. **SMS / Email / Push Notifications**:
   - Only DB-stored in-app `notifications` exist; no external FCM push, SMS gateway, or SMTP/email delivery provider is integrated.
4. **Water Leakage / Anomaly Detection**:
   - Client-side daily spike check (`usage > avg * 2` in Flutter `UsageScreen`) and simple threshold (`flowRateLpm > 30` in `DevicesService`), with no inactive-hour continuous flow, night-line monitoring, rate-of-change, or configurable category thresholds.

### 3.4 Completely Missing Modules
- **Water Distribution Management**: Water sources, reservoirs/tanks & level history, pumps & maintenance logs, distribution pipelines & zone infrastructure registry.
- **Non-Revenue Water (NRW) Analytics**: System input volume vs billed/unbilled authorized consumption, physical vs apparent loss breakdown, monthly/yearly NRW trends.
- **GIS Interactive Map**: OpenStreetMap/Leaflet spatial map in `admin-dashboard` plotting meters, online/offline status, leaks, technicians, and distribution assets.
- **Tariff Management**: Customer categories (`residential`, `commercial`, `industrial`), fixed charges, progressive block rates, effective start/end dates, historical rate preservation.
- **Meter Lifecycle & Maintenance History**: Installation, calibration, fault/repair, replacement rollover tracking, decommissioning.
- **Inventory & Spare Parts Management**: Stock items, unit costs, low-stock alerts, part consumption linked to tickets/maintenance.
- **Automated Management Reporting & Exports**: Monthly financial, NRW, operational, and customer consumption reports in PDF, Excel, and CSV.
- **Automated Backend Test Suite**: Zero `.spec.ts` unit or integration tests exist in `backend/` (only `scripts/smoke-test.mjs`).

---

## 4. Critical Bugs, Security Weaknesses & Technical Risks

### 4.1 Critical Security Vulnerabilities
1. **Hardcoded Production Secrets & Database Credentials in Repository**:
   - `backend/src/config/env.ts` (lines 7-8, 31-33), `backend/api/index.js` (lines 12-20), `backend/scripts/migrate-db.mjs` (line 5), and `render.yaml` (line 12) previously contained a live Supabase PostgreSQL connection string with exposed password and a hardcoded fallback `JWT_SECRET`.
   - **Action required**: Immediate credential rotation (addressed in Phase 1 Task 1 by removing all hardcoded secrets/fallbacks so startup fails fast if `JWT_SECRET` or `DATABASE_URL` is missing in production).
2. **`passwordHash` Exposed in API Responses**:
   - `Customer` (`customer.entity.ts:25`) and `Technician` (`technician.entity.ts:25`) store `passwordHash` without `@Exclude()` or `{ select: false }`, and service queries (`CustomersService.findOne()`, list endpoints) return entities directly. Admin customer/technician APIs expose hashed passwords in JSON payloads.
3. **Admin JWT Stored in `httpOnly: false` Cookie**:
   - `admin-dashboard/app/api/auth/login/route.ts` (lines 37-56) sets `sw_token` and `sw_user` with `httpOnly: false`, making admin bearer tokens readable via `document.cookie` if any XSS occurs.
4. **Missing `@Roles('customer')` Guard on Mobile Endpoints**:
   - Customer routes (`POST /api/mobile/valve`, `GET /api/mobile/bills`, `GET /api/mobile/payments`, `POST /api/mobile/payments`, `POST /api/mobile/payments/chapa`, `GET /api/mobile/readings`, `GET /api/mobile/readings/daily`, `GET /api/mobile/home`, `GET /api/mobile/support-tickets`) apply `@UseGuards(JwtAuthGuard)` without `@Roles('customer')`, allowing an authenticated technician or admin token to invoke customer endpoints using its `sub` UUID.
5. **Stale Technician Authorization in `JwtStrategy.validate()`**:
   - `jwt.strategy.ts` (lines 22-44) checks the database for customer status, **but does not re-verify technician account status (`suspended` / `off_duty`) from the DB**. Because `JWT_EXPIRES_IN_SECONDS` is 7 days and there is no refresh-token/revocation table, a suspended technician retains API access until token expiry.
   - Additionally, `auth.service.ts` (lines 28-35, 152-165) checks `customer.accountStatus === 'suspended'` vs `technician.accountStatus !== 'active'` inconsistently, and `changePassword()` probes `customersService.findOne(userId)` then `techniciansService.findOne(userId)` instead of branching strictly on authenticated role.
6. **Weak IoT Device Authentication & Replay Exposure**:
   - `DeviceKeyGuard` (`device-key.guard.ts:10-20`) checks a single global `DEVICE_API_KEY` env var (allowing unauthenticated access if unset in non-production) rather than per-device credentials.
   - `ReadingDto` (`dto/device.dto.ts:17-26`) omits `timestamp`, `sequenceNumber`, or HMAC/signature, preventing offline device buffer timestamp preservation and replay protection.
7. **No Auth Rate Limiting or Refresh Token Architecture**:
   - `POST /auth/login` lacks throttling (`@nestjs/throttler`) and account lockout tracking; 7-day access tokens have no refresh rotation or session revocation.

### 4.2 Frontend-Backend Contract Mismatches & Broken UI Behavior
1. **Device Detail Telemetry & Hardware Fields Mismatch (`admin-dashboard/app/devices/[id]/device-detail-client.tsx`)**:
   - Client reads `r.flowLitersPerMin ?? r.flow`, `r.volumeLiters`, `device.simNumber`, `device.firmwareVersion`, and `device.monthlyUsageLiters`.
   - Backend `Device` and `DeviceReading` actually expose `flowRateLpm`, `totalUsageLiters`, and `timestamp` (and omit `simNumber` and `firmwareVersion`). Charts and hardware metadata render `0` or `—`.
2. **Billing Rate Unit Mismatch (`admin-dashboard/app/billing/billing-client.tsx`, `mobile-app/lib/screens/bills_screen.dart`)**:
   - Both UIs display `ETB {rate}/L` ("per Liter"), whereas `BillingService.generateFromCumulativeReadings()` (`billing.service.ts:50,66`) calculates `amountEtb = Math.round((netUsageLiters * rate) / 100)` (ETB per **100 Liters**).
3. **Alert Escalation Bug (`admin-dashboard/app/alerts/alerts-client.tsx:277-318`)**:
   - `Alert` entity has no `customerId`, `customerName`, or `zone` column, and `AlertsService.findAll()` does not join `Device` -> `Customer`. When escalating an alert to a ticket, `alerts-client.tsx` falls back to `customers[0]?.id` (picking an arbitrary customer!) or literal `'admin-escalated'`.
4. **Customer Detail Missing Fields (`admin-dashboard/app/customers/[id]/customer-detail-client.tsx:202-255`)**:
   - Reads `customer.recentBills`, `customer.openTickets`, `customer.recentAlerts`, and `customer.phone`, whereas `CustomersService.findOne()` returns only raw `Customer` columns (none of those nested arrays exist on `Customer`).
5. **Dead Helper Methods in `admin-dashboard/lib/admin-api.ts`**:
   - `suspendCustomer` (`PATCH /api/admin/customers/${id}/suspend`), `activateCustomer` (`PATCH .../activate`), and `linkDeviceToCustomer` (`PATCH .../link-device`) call endpoints that do not exist in `CustomersController` (which only exposes `GET`, `GET :id`, `POST`, `PATCH :id`).
6. **Support Ticket Status Chip Omission (`admin-dashboard/app/support-tickets/tickets-client.tsx:186`)**:
   - `counts` filter summary omits `'awaiting_customer'` even though `ALL_STATUSES` includes it.
7. **Mobile Hardcoded URL Override & Dead Screen (`mobile-app`)**:
   - `mobile-app/lib/core/constants.dart:15-23` forcibly resets `127.0.0.1`, `localhost`, and `192.168.11.137` back to `defaultCloudUrl` during `init()`, conflicting with `README.md` (`10.0.2.2:4000` local instructions).
   - `mobile-app/lib/screens/role_select_screen.dart` is unused dead code.

### 4.3 Database & Operational Risks
1. **No Migration Pipeline**: Relying on TypeORM `synchronize` in production risks destructive column drops or drift; `scripts/migrate-db.mjs` is an ad-hoc script.
2. **Missing Time-Series Indexes**: `device_readings` lacks a composite index on `(meterId, timestamp)` (and `(deviceId, timestamp)`), causing full table scans as telemetry grows.
3. **Zero Automated Tests in Backend**: No unit tests for billing math, auth guards, ticket state machine, or payment verification exist.
4. **No Offline Persistence in Mobile App**: Only auth/session tokens are stored in `SharedPreferences`; readings, bills, tickets, and notifications fail cleanly only when online, with no cached read fallback or queued mutation retry/idempotency.
