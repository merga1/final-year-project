# Software Requirements Specification (SRS) — AquaSense Smart Water Management System

**Document Version:** 1.1  
**Date:** 2026-12-03  
**System Name:** AquaSense (Smart Water Management System)  
**Scope:** End-to-End Platform (`backend`, `mobile-app`, `admin-dashboard`, `shared`)

> **Living requirements**: Prefer [UPDATED_SRS.md](./UPDATED_SRS.md) for Phase 1–3 acceptance criteria. Operator environment setup, migrations, and CI verification are documented in [OPERATOR_RUNBOOK.md](./OPERATOR_RUNBOOK.md).

---

## 1. Introduction

### 1.1 Purpose
This Software Requirements Specification (SRS) defines the functional requirements, non-functional requirements, system architecture, data model, REST API surface, and end-to-end operational workflows—with concrete scenarios and implemented features—for the **AquaSense Smart Water Management System**.

### 1.2 System Scope
AquaSense is a multi-client IoT water monitoring, billing, and field-service operations platform composed of four workspace components:
1. **Backend API & Telemetry Server (`backend/`)**: NestJS 11 + TypeORM REST server supporting SQLite locally (`water.sqlite`) and PostgreSQL (Supabase/hosted) in production.
2. **Unified Mobile Application (`mobile-app/`)**: Flutter mobile client serving both **Customers** and **Field Technicians** via role-routed dashboards (`MainShell` and `TechnicianShell`).
3. **Administrator Web Dashboard (`admin-dashboard/`)**: Next.js 15 App Router web operations portal for utility administrators.
4. **Shared Contracts & IoT Simulator (`shared/`, `backend/scripts/meter-simulator.mjs`)**: Canonical telemetry payload contracts and an ESP32 meter telemetry simulator.

### 1.3 Definitions and Abbreviations
- **ETB**: Ethiopian Birr (billing and payment currency)
- **NTU**: Nephelometric Turbidity Units (water clarity metric)
- **L/min**: Liters per minute (instantaneous flow rate)
- **JWT**: JSON Web Token (Bearer authentication credential)
- **RBAC**: Role-Based Access Control (`customer`, `technician`, `admin`)
- **GPS**: Global Positioning System (latitude/longitude coordinates recorded on smart water meters)
- **Chapa**: Ethiopian digital payment gateway integration

---

## 2. System Architecture & Actors

### 2.1 High-Level Architecture

```mermaid
flowchart LR
    ESP["IoT Water Meter / ESP32 Simulator"] -->|"POST /api/devices/reading (x-device-key)"| API["NestJS Backend API"]
    MOB["Flutter Mobile App (Customer & Technician)"] -->|"HTTPS / JSON + JWT"| API
    ADM["Next.js Admin Dashboard"] -->|"HTTPS / JSON + JWT Cookie"| API
    API --> AUTH["JwtAuthGuard & RolesGuard"]
    API --> SVC["Domain Services (Devices, Readings, Alerts, Tickets, Billing, Payments, Notifications, Audit)"]
    SVC --> ORM["TypeORM"]
    ORM --> DB[("SQLite (local) / PostgreSQL (production)")]
```

### 2.2 Actors & Capabilities Matrix

| Actor | Client Interface | Primary Responsibilities |
| --- | --- | --- |
| **Customer** | Flutter Mobile App (`MainShell`) | Self-register, sign in, monitor live flow/turbidity/usage, toggle remote water valve, view/pay bills via Chapa, submit support or water meter requests, approve/reject completed technician work, manage notifications. |
| **Technician** | Flutter Mobile App (`TechnicianShell`) | Sign in (with forced temporary password change on first login), inspect assigned tickets, accept or reject assignments, view read-only meter diagnostics, capture meter GPS coordinates (including **Use Current Location**), activate installed meters, mark work complete for customer approval, manage notifications. |
| **Administrator** | Next.js Web Dashboard (`AdminShell`) | Monitor system overview KPIs, manage customers (create, activate/suspend, link meters), manage technicians (create, toggle duty status, reset passwords), register/activate/deactivate IoT devices, triage/assign/close/reopen support tickets, acknowledge or escalate alerts, inspect billing/payments/usage analytics, review audit trail, receive real-time admin notifications. |
| **IoT Smart Meter (ESP32)** | HTTP Telemetry Client | Push periodic readings (`flowRateLpm`, `totalUsageLiters`, `turbidityNtu`, `valveState`, `connectivity`, `batteryPercent`) authenticated via `x-device-key`. |

---

## 3. Data Model Overview

All persistent domain entities are managed via TypeORM in `backend/src/`:

1. **`Customer` (`customers`)**: `id`, `name`, `firstName`, `lastName`, `email` (unique), `passwordHash`, `role` (`customer` | `admin`), `meterId`, `zone`, `address`, `dateOfBirth`, `accountStatus` (`active` | `suspended` | `pending`), `createdAt`, `updatedAt`.
2. **`Technician` (`technicians`)**: `id`, `name`, `firstName`, `lastName`, `email` (unique), `passwordHash`, `phone`, `hireDate`, `address`, `specialization`, `qualifications`, `zone`, `status` (`on_duty` | `off_duty`), `accountStatus`, `currentJobCount`, `completedRepairs`, `mustChangePassword`, `createdAt`, `updatedAt`.
3. **`Device` (`devices`)**: `id`, `meterId` (unique), `customerId`, `zone`, `connectivity` (`ONLINE` | `OFFLINE` | `WARNING`), `valveState` (`OPEN` | `CLOSED`), `batteryPercent`, `lastSeenAt`, `latitude`, `longitude`, `createdAt`, `updatedAt`.
4. **`DeviceReading` (`device_readings`)**: `id`, `deviceId`, `meterId`, `flowRateLpm`, `totalUsageLiters`, `turbidityNtu`, `valveState`, `connectivity`, `batteryPercent`, `timestamp`.
5. **`ValveCommand` (`valve_commands`)**: `id`, `customerId`, `meterId`, `requestedState` (`OPEN` | `CLOSED`), `status` (`confirmed`), `confirmedAt`, `createdAt`.
6. **`Alert` (`alerts`)**: `id`, `meterId`, `deviceId`, `type` (`WATER_QUALITY` | `HIGH_USAGE` | `LOW_BATTERY` | etc.), `message`, `severity` (`critical` | `warning` | etc.), `acknowledged`, `acknowledgedBy`, `createdAt`.
7. **`SupportTicket` (`support_tickets`)**: `id`, `customerId`, `customerName`, `technicianId`, `technicianName`, `type`, `issue`, `subject`, `description`, `priority` (`High` | `Medium` | `Low`), `status` (`pending` | `open` | `assigned` | `accepted` | `in_progress` | `awaiting_customer` | `resolved` | `closed` | `cancelled`), `notes`, `progressNotes`, `rejectionReason`, `statusHistory`, `customerAddress`, `deviceId`, `assignedAt`, `acceptedAt`, `resolvedAt`, `createdAt`, `updatedAt`.
8. **`Bill` (`bills`)**: `id`, `customerId`, `customerName`, `usageLiters`, `amountEtb`, `rate`, `status` (`pending` | `paid` | `overdue`), `periodStart`, `periodEnd`, `dueDate`, `createdAt`.
9. **`Payment` (`payments`)**: `id`, `billId`, `customerId`, `customerName`, `amount`, `method` (`chapa` | etc.), `status` (`pending` | `verified` | `failed`), `reference`, `createdAt`.
10. **`Notification` (`notifications`)**: `id`, `userId`, `audience` (`customer` | `technician` | `admin`), `type`, `title`, `message`, `relatedId`, `read`, `createdAt`.
11. **`AuditLog` (`audit_logs`)**: `id`, `actor`, `action`, `category`, `targetEntity`, `details`, `status`, `ipAddress`, `createdAt`.

---

## 4. Functional & Non-Functional Requirements

### 4.1 Functional Requirements
- **FR-AUTH-01**: Unified credential login (`POST /auth/login`) shall verify bcrypt password hashes against `customers` and `technicians`, issue a 7-day JWT containing `sub`, `email`, `name`, `role`, and optional `meterId` / `technicianId`.
- **FR-AUTH-02**: Customers shall be able to self-register (`POST /auth/register`) without requiring an existing meter ID; admins can assign a meter later.
- **FR-AUTH-03**: Newly provisioned technicians (`mustChangePassword: true`) shall be forced to change their temporary password on first mobile login (`POST /auth/change-password`).
- **FR-AUTH-04**: Admin web login (`POST /api/auth/login` in Next.js) shall reject non-admin users with HTTP 403 and store session cookies (`sw_token`, `sw_user`).
- **FR-MON-01**: Customers with an assigned meter shall view live flow rate, turbidity, water quality status (`Safe` ≤ 5 NTU, `Warning` 5–15 NTU, `Contaminated` > 15 NTU), daily/monthly usage, outstanding bill summary, and recent alerts (`GET /api/mobile/home`).
- **FR-MON-02**: Customers without an assigned meter shall see a restricted 3-tab shell (`Home`, `Support`, `Profile`) prompting them to create a `Water Meter Request`, automatically unlocking full tabs (`Usage`, `Billing`) once a meter is linked.
- **FR-MON-03**: The mobile app shall mark a meter as `OFFLINE` if its latest reading/heartbeat is older than 60 seconds or its connectivity is `OFFLINE`.
- **FR-MON-04**: Customers shall inspect 7-day daily usage trends and automatic leak/anomaly warnings for days exceeding `2x` their daily average (`GET /api/mobile/readings/daily`).
- **FR-VAL-01**: Authenticated customers with an online linked meter shall remotely toggle or explicitly set the valve (`OPEN` / `CLOSED`) via `POST /api/mobile/valve`, requiring confirmation before closing the valve.
- **FR-IOT-01**: IoT meters shall ingest readings via `POST /api/devices/reading` (protected by `DeviceKeyGuard` when `DEVICE_API_KEY` is set), updating device connectivity, valve state, battery level, and `lastSeenAt`.
- **FR-IOT-02**: Readings exceeding thresholds (`turbidityNtu > 5`, `flowRateLpm > 30`, `batteryPercent < 15`) shall create deduplicated alerts (30-minute cooldown per meter & alert type) and dispatch notifications to the linked customer and all admins.
- **FR-TKT-01**: Customers shall create support tickets (`Water Meter Request`, `Sensor Issue`, `Leak Detection`, `Valve Failure`, `Water Quality Problem`, `Meter Discrepancy`, `Billing Inquiry`, `Other Service Issue`).
- **FR-TKT-02**: Admins shall assign/reassign technicians (and link meter devices on `Water Meter Request` tickets) and escalate alerts directly into assigned tickets.
- **FR-TKT-03**: Technicians shall only view and act on tickets assigned to them (`GET /api/technician/tickets`).
- **FR-TKT-04**: Technicians shall **not** set meter GPS coordinates or activate a water meter until they have **accepted** the ticket (`status` is `accepted` or `in_progress`). Both mobile UI and backend API (`PATCH /api/technician/tickets/:id/meter-location` and `activate-meter`) enforce this gate.
- **FR-TKT-05**: When setting meter GPS location, technicians shall have a **Use Current Location** option (via device GPS / `geolocator`) that auto-populates latitude and longitude, alongside manual coordinate editing.
- **FR-TKT-06**: Once meter coordinates are saved, the UI shall display a `"Location recorded"` confirmation with coordinates and shall not re-prompt the technician to set coordinates after ticket acceptance or progress updates.
- **FR-TKT-07**: For `Water Meter Request` tickets, technicians cannot transition to `awaiting_customer` until the linked device has valid non-null `latitude` and `longitude`.
- **FR-TKT-08**: Completed technician work enters `awaiting_customer`; the customer must explicitly `approve` (resolving the ticket, incrementing `completedRepairs`, and bringing the meter `ONLINE`) or `reject` (returning the ticket to `in_progress` with feedback).
- **FR-BIL-01**: Customers shall view current and historical bills, detailed breakdowns, and payment history (`GET /api/mobile/bills`, `GET /api/mobile/payments`).
- **FR-BIL-02**: Customers shall initiate Chapa payments (`POST /api/mobile/payments/chapa`) or standard pending payments (`POST /api/mobile/payments`) using server-verified bill amounts.
- **FR-NTF-01**: All three roles (`customer`, `technician`, `admin`) shall receive audience-scoped notifications (`GET /api/notifications`) with unread counts, single-item mark-read (`PATCH /api/notifications/:id/read`), and mark-all-read (`PATCH /api/notifications/read-all`).
- **FR-NTF-02**: Both mobile shells (`MainShell` and `TechnicianShell`) and the Admin Web Header (`HeaderNotifications`) shall display live unread badges and automatically refresh notification lists when opened or switched to.
- **FR-ADM-01**: Admins shall inspect audit trail events in Timeline or Table view (`GET /api/admin/audit-logs`).

### 4.2 Non-Functional Requirements
- **NFR-SEC-01**: Passwords hashed with `bcrypt` (cost factor 10); all protected routes enforce `JwtAuthGuard` and role checks via `RolesGuard`.
- **NFR-SEC-02**: Global `ValidationPipe` (`whitelist: true`, `transform: true`) sanitizes DTO inputs.
- **NFR-REL-01**: Notification persistence failures are logged and swallowed so they never block primary business transactions.
- **NFR-RES-01**: Mobile `ApiClient` supports configurable endpoints (Cloud Vercel, Wi-Fi LAN, USB `127.0.0.1`, Android Emulator `10.0.2.2`) with automatic cloud fallback on local socket timeouts/refusals.
- **NFR-PORT-01**: Aggregations in `ReadingsService` execute in TypeScript over TypeORM entities to remain 100% compatible with both SQLite and PostgreSQL.

---

## 5. System Workflows, Scenarios, and Features

### Workflow 1: Unified Authentication & Role-Based Routing

**Actors:** Customer, Technician, Administrator  
**Preconditions:** User has a registered account (Customer self-registered or Admin-created; Technician created by Admin; Admin seeded/configured).  
**Trigger:** User opens the Mobile App or Admin Web Dashboard.

#### Main Success Scenarios
1. **Scenario 1A — Customer Mobile Sign-In**
   - User enters email & password in `LoginScreen` and taps **Sign In**.
   - App posts to `POST /auth/login`.
   - `AuthService.login()` verifies password against `Customer` record (`accountStatus !== 'suspended'`), clears any legacy `pending` flag, and returns `{ accessToken, user }`.
   - `AuthService` stores JWT in `FlutterSecureStorage` / `SharedPreferences` (when `Remember me` is checked).
   - `AppRoot` routes to `MainShell`.
2. **Scenario 1B — Technician First-Time Sign-In (Forced Password Reset)**
   - Technician enters temporary password provided by Admin.
   - `AuthService.login()` matches `Technician` record (`accountStatus === 'active'`) and returns `role: 'technician'` and `mustChangePassword: true`.
   - `LoginScreen` blocks entry with a non-dismissible **Set your password** dialog requiring current password, new password (≥ 6 chars, distinct), and confirmation.
   - Submitting calls `POST /auth/change-password`, clears `mustChangePassword`, and routes to `TechnicianShell`.
3. **Scenario 1C — Customer Self-Registration**
   - Customer taps **Sign up** -> enters first name, last name, email, password -> `POST /auth/register`.
   - Backend ensures email is unique across both `customers` and `technicians`, creates active customer account, and returns JWT.
   - Customer enters `MainShell` in unmetered onboarding mode (`Home`, `Support`, `Profile`).
4. **Scenario 1D — Admin Web Dashboard Sign-In**
   - Admin submits credentials on `/login` -> Next.js `POST /api/auth/login` proxies to backend `POST /auth/login`.
   - If `user.role !== 'admin'`, returns `403`. Otherwise sets `sw_token` and `sw_user` cookies and redirects to `/`.

#### Alternate / Error Scenarios
- **Admin attempts mobile login**: `LoginScreen` logs out immediately and shows `"Administrator accounts use the web dashboard."`
- **Suspended customer**: Backend returns `401 Unauthorized ("This account is suspended")`.
- **Technician without password**: Backend returns `401` instructing them to contact an administrator.
- **Local server unreachable on mobile**: `ApiClient` automatically falls back to `ApiConstants.defaultCloudUrl` on `SocketException` / `TimeoutException`.

#### Features Involved
- Unified login, role-aware JWT validation (`JwtStrategy` refreshes live `meterId` for customers), Remember Me, Forgot Password request stub, Server URL switcher (`Cloud`, `USB`, `Wi-Fi LAN`, `Emulator`, custom URL).

---

### Workflow 2: Customer Onboarding & Water Meter Installation Request

**Actors:** Unmetered Customer, Administrator, Field Technician  
**Preconditions:** Customer has an active account with no `meterId` assigned (`meterId == null`).  
**Trigger:** Customer opens `MainShell` and requests a water meter.

```mermaid
sequenceDiagram
    participant C as Customer (Mobile)
    participant API as Backend API
    participant A as Admin (Web)
    participant T as Technician (Mobile)

    C->>API: POST /api/mobile/support-tickets (Water Meter Request)
    API-->>C: Ticket saved (pending) + Notification
    API-->>A: Admin Notification (New support ticket)
    A->>API: PATCH /api/admin/customers/:id (link meterId)
    A->>API: PATCH /api/admin/support-tickets/:id (status: assigned, deviceId, technicianId)
    API-->>T: Technician Notification (Ticket assigned)
    T->>API: PATCH /api/technician/tickets/:id (status: accepted)
    T->>API: PATCH /api/technician/tickets/:id (status: in_progress)
    T->>API: PATCH /api/technician/tickets/:id/meter-location (GPS lat/lng)
    T->>API: PATCH /api/technician/tickets/:id/activate-meter
    T->>API: PATCH /api/technician/tickets/:id (status: awaiting_customer, notes)
    API-->>C: Customer Notification (Approve completed work)
    C->>API: PATCH /api/mobile/support-tickets/:id/decision (approve)
    API-->>T: Technician Notification (Customer approved ticket)
    Note over C: Customer refreshes Home -> Full 5-tab dashboard unlocked
```

#### Main Success Scenario
1. Unmetered customer sees onboarding `HomeScreen` explaining no meter is linked and taps **Request a water meter** (navigating to `Support` tab).
2. Customer creates a `Water Meter Request` ticket with description/address details.
3. Admin opens the ticket in `/support-tickets/[id]`, selects an available device and an installation technician, and clicks **Assign Meter & Technician**.
4. Backend links `meterId` to the customer, sets ticket `status = 'assigned'`, increments `technician.currentJobCount`, and notifies both customer and technician.
5. Technician opens the ticket in `TechnicianShell`, reviews details, and taps **Accept** (`accepted`), then **Start work** (`in_progress`).
6. On-site, technician taps **Set meter location**, taps **Use Current Location** (GPS) or enters coordinates, and saves (`PATCH .../meter-location`).
7. Technician taps **Activate water meter** (`PATCH .../activate-meter`), setting device connectivity to `ONLINE` and linking customer.
8. Technician taps **Mark complete (await customer)** and enters completion notes (`awaiting_customer`).
9. Customer opens the ticket in `SupportScreen`, taps **Approve completed work** (`approve`), resolving the ticket and unlocking the full 5-tab dashboard (`Home`, `Usage`, `Billing`, `Support`, `Profile`).

#### Alternate / Error Scenarios
- **Technician tries to set GPS before accepting**: UI hides the GPS action while `assigned`; backend rejects with `400 BadRequestException ("Accept the ticket before setting the meter GPS location.")`.
- **Technician tries to complete without GPS coordinates**: UI disables completion button with notice; backend rejects with `400 BadRequestException ("Set the meter location before marking the installation complete")`.
- **Customer rejects installation**: Ticket returns to `in_progress` with `rejectionReason`; technician and admins are notified to perform rework.

---

### Workflow 3: Support Ticket & Field Maintenance Lifecycle

**Actors:** Customer, Administrator, Field Technician  
**Preconditions:** Authenticated customer or admin creates a support ticket (`Sensor Issue`, `Leak Detection`, `Valve Failure`, `Water Quality Problem`, `Meter Discrepancy`, `Billing Inquiry`, etc.).  
**Trigger:** Ticket creation from Mobile Support or Admin Alert Escalation.

```mermaid
stateDiagram-v2
    [*] --> pending: Customer creates ticket
    pending --> assigned: Admin assigns technician
    assigned --> pending: Technician rejects (with reason)
    assigned --> accepted: Technician accepts
    accepted --> in_progress: Technician starts work
    accepted --> awaiting_customer: Technician marks complete
    in_progress --> awaiting_customer: Technician marks complete
    awaiting_customer --> in_progress: Customer rejects (rework)
    awaiting_customer --> resolved: Customer approves
    resolved --> closed: Admin closes ticket
    closed --> pending: Admin reopens ticket
```

#### Main Success Scenario
1. Customer submits a ticket (`status: pending`) or Admin escalates an alert (`status: assigned` if technician selected).
2. Admin assigns or reassigns a technician from `/support-tickets` or `/support-tickets/[id]`; previous technician (if reassigned) and new technician receive notifications.
3. Technician accepts (`accepted`), inspects read-only sensor snapshot (`View read-only sensor dashboard`), optionally records progress notes (`in_progress`), and marks complete (`awaiting_customer`) with resolution notes.
4. Customer reviews resolution notes and approves (`resolved`); technician `currentJobCount` decrements and `completedRepairs` increments.
5. Admin optionally archives the ticket (`closed`) or reopens it (`pending`) if the issue recurs.

#### Alternate / Error Scenarios
- **Technician rejects assignment**: Must provide non-empty `rejectionReason`; ticket resets to `pending`, `technicianId` clears, `currentJobCount` decrements, customer is notified of reassignment, and admins receive `"Technician declined ticket"` alert.
- **Missing notes on completion**: Backend rejects with `400 ("Completion notes are required")`.

---

### Workflow 4: IoT Telemetry Ingestion, Threshold Alerting & Escalation

**Actors:** ESP32 Water Meter / Simulator, Backend Ingestion Engine, Customer, Administrator  
**Preconditions:** Device (`meterId`) is registered in `devices` table; optional `DEVICE_API_KEY` configured.  
**Trigger:** Meter posts telemetry JSON to `POST /api/devices/reading`.

#### Main Success Scenario
1. Meter sends `{ deviceId, meterId, flowRateLpm, totalUsageLiters, turbidityNtu, valveState, connectivity, batteryPercent }`.
2. `DeviceKeyGuard` validates `x-device-key` header (if `DEVICE_API_KEY` env var is set).
3. `DevicesService.ingestReading()` stores a `DeviceReading` row and updates `Device` (`connectivity`, `valveState`, `batteryPercent`, `lastSeenAt`).
4. Backend evaluates thresholds (`backend/src/devices/devices.constants.ts`):
   - `turbidityNtu > 5` -> `WATER_QUALITY` (`critical`)
   - `flowRateLpm > 30` -> `HIGH_USAGE` (`warning`)
   - `batteryPercent < 15` -> `LOW_BATTERY` (`warning`)
5. For each breached threshold, `AlertsService.createIfNotRecent()` checks whether an unacknowledged alert of the same type for that meter already exists within the last 30 minutes.
6. If new, the alert is saved and notifications are dispatched to both the linked **Customer** and **all Administrators**.
7. Admin views the alert in `/alerts`, clicks **Acknowledge**, or clicks **+ Ticket** to escalate directly into a technician-assigned support ticket (with optional auto-acknowledge).

#### Alternate / Error Scenarios
- **Unknown `meterId`**: Returns `404 NotFoundException`.
- **Invalid `x-device-key`**: Rejected by `DeviceKeyGuard` (`401/403`).
- **Repeated threshold breach within 30 minutes**: Alert creation is suppressed to prevent notification/alert spam, while telemetry continues saving normally.

---

### Workflow 5: Customer Monitoring, Usage Analytics & Remote Valve Control

**Actors:** Metered Customer  
**Preconditions:** Customer account is linked to a registered `Device`.  
**Trigger:** Customer opens `Home` or `Usage` tab in `MainShell`.

#### Main Success Scenario
1. **Home Dashboard (`HomeScreen`)**:
   - Fetches `GET /api/mobile/home`.
   - Displays 2×2 metric grid (`Flow Rate` L/min, `Turbidity Level` NTU, `Monthly Consumption` L, interactive `Valve Control` switch), `Quick actions` (`Pay bill`, `View usage`, `Raise ticket`), `Water quality` advisory card, `Today` & `Outstanding` tiles, and `Recent alerts`.
   - Computes offline status (`deviceOffline`) if `lastUpdatedAt` is > 60 seconds old or `device.connectivity === 'OFFLINE'`.
2. **Remote Valve Control**:
   - Customer taps the `Valve Control` toggle.
   - If closing (`OPEN` -> `CLOSED`), app shows a confirmation dialog (`Close the valve?`).
   - App optimistically updates the switch and calls `POST /api/mobile/valve`.
   - Backend checks device is not `OFFLINE`, records a `ValveCommand` (`confirmed`), updates `device.valveState`, and sends a customer notification.
3. **Usage Analytics (`UsageScreen`)**:
   - Fetches `GET /api/mobile/readings/daily` (7-day daily deltas calculated per meter).
   - Displays 4 summary chips (`Total used`, `Daily average`, `Estimated month`, `Peak day`), `fl_chart` line graph, daily breakdown progress bars, and an automatic anomaly banner if any day's usage exceeds `2x` the daily average.

#### Alternate / Error Scenarios
- **Device is `OFFLINE`**: Valve switch is disabled in UI; direct API calls return `400 ("This device is offline. Reconnect it before changing the valve.")`.
- **Valve API call fails**: Optimistic UI state reverts to previous state and displays error SnackBar.
- **No readings yet**: Usage screen displays an empty-state pull-to-refresh view.

---

### Workflow 6: Billing & Chapa Payment Processing

**Actors:** Customer, Administrator, Chapa Gateway  
**Preconditions:** Customer has one or more `Bill` records (`pending`, `overdue`, or `paid`).  
**Trigger:** Customer opens `Billing` tab (`BillsScreen`) or Admin manages `/billing` & `/payments`.

#### Main Success Scenario
1. Customer views `Current Bill` card (billing period, due date, water used, tariff rate, total amount due) and `Detailed Breakdown` list.
2. Customer taps **Pay with Chapa** -> confirms amount in modal -> **Proceed to Pay** calls `POST /api/mobile/payments/chapa`.
3. `PaymentsService` validates bill ownership and ensures `bill.status !== 'paid'`, derives the exact charge from `bill.amountEtb` (ignoring client-supplied amounts), creates a `pending` `Payment` record, notifies the **Customer** (`Payment started`) and **Admins** (`Chapa payment initiated`), and returns `{ payment, checkoutUrl, message }`.
4. Customer can view all transactions in **VIEW PAYMENT HISTORY** (`GET /api/mobile/payments`).
5. Admin reviews invoices in `/billing` (with linked payment records) and transactions in `/payments` (filterable by status and gateway: `Chapa`, `Telebirr`, `CBE Birr / Bank`, `Cash`). When a bill status is updated via `PATCH /api/admin/billing/:id` to `paid` or `overdue`, the customer receives a notification.

#### Alternate / Error Scenarios
- **Customer attempts to pay another customer's bill**: Rejected with `403 ForbiddenException`.
- **Customer attempts to pay an already paid bill**: Rejected with `400 BadRequestException`.
- **`CHAPA_CHECKOUT_URL` not configured**: Payment is still saved as `pending` and the customer is informed it awaits confirmation.

---

### Workflow 7: Cross-Role Notification Center

**Actors:** Customer, Technician, Administrator  
**Preconditions:** Any domain event triggers `NotificationsService.create()` or `notifyAdmins()`.  
**Trigger:** Ticket creation/assignment/status change/approval/rejection, meter threshold breach, valve toggle, payment submission, or bill generation/update.

#### Main Success Scenario
1. **Customer (`MainShell` & `NotificationsScreen`)**:
   - AppBar bell icon displays live unread count badge.
   - Tapping the bell opens `NotificationsScreen`, showing unread highlight dots, type icons (`payment`, `ticket`, `quality`, `flow`), dates, single-tap mark-read, pull-to-refresh, and **Mark all read**.
   - Returning to `MainShell` refreshes the unread badge.
2. **Technician (`TechnicianShell` & `TechnicianNotifications`)**:
   - Both the AppBar bell icon and BottomNavigationBar Notifications icon display unread count badges.
   - Switching to the `Notifications` tab increments `refreshTick`, triggering an automatic reload inside the `IndexedStack` so newly assigned or customer-approved tickets appear immediately.
   - Marking one or all notifications read updates the unread badge immediately.
3. **Administrator (`AdminShellClient` & `HeaderNotifications`)**:
   - Top header bell icon polls `GET /api/notifications` (on mount, every 30 seconds, and on click) and renders a red unread badge.
   - Opening the dropdown lists recent admin notifications; clicking an item marks it read and deep-links to `/support-tickets/:id`, `/alerts`, or `/payments`. **Mark all read** clears all unread admin notifications.

---

### Workflow 8: Administrative Oversight, Device Inventory & Audit Trail

**Actors:** Administrator  
**Preconditions:** Authenticated admin session in `admin-dashboard`.  
**Trigger:** Admin navigates via sidebar (`Overview`, `Customers`, `Technicians`, `Devices`, `Usage & Readings`, `Alerts`, `Support Tickets`, `Billing`, `Payments`, `Audit Log`).

#### Main Success Scenario
1. **Overview (`/`)**: Displays system health status (`System Stable` vs `Attention Required`), 5 KPI cards (`Total Customers`, `Active Meters`, `Open Tickets`, `Alerts Unack'd`, `Unpaid Bills`), recent tickets, recent alerts, and top technicians.
2. **Customers (`/customers`, `/customers/new`, `/customers/[id]`)**: Create customers, filter by active/suspended/pending or meter status, suspend/activate accounts, link/unlink devices.
3. **Technicians (`/technicians`, `/technicians/new`)**: Onboard technicians (initially `mustChangePassword: true`), toggle `on_duty` / `off_duty`, reset temporary passwords, inspect open job counts.
4. **Devices (`/devices`, `/devices/new`, `/devices/[id]`)**: Register meters, filter by connectivity/zone/valve, activate/deactivate devices, inspect 20-point flow/turbidity Recharts line graphs and telemetry history.
5. **Usage Analytics (`/usage-analytics`)**: Compare 7-day volumetric consumption, 30-day zone distribution, and 7-day turbidity vs. flow rate trends alongside recent telemetry packets.
6. **Audit Trail (`/audit`)**: Inspect attributable operations (`DEVICE`, `VALVE`, `TICKET`, `CUSTOMER`, `BILLING`) in chronological **Timeline View** or **Table View** with category/status/search filters.

---

## 6. REST API Surface Summary

| Domain | Method & Path | Role / Guard | Purpose |
| --- | --- | --- | --- |
| Health | `GET /`, `GET /health` | Public | Service health check |
| Auth | `POST /auth/login` | Public | Unified login |
| Auth | `POST /auth/register`, `POST /auth/register-meter-request` | Public | Customer self-registration |
| Auth | `POST /auth/forgot-password` | Public | Password reset request |
| Auth | `POST /auth/change-password` | JWT | Change current user's password |
| Customer | `GET /api/mobile/home` | JWT | Customer dashboard snapshot |
| Customer | `GET /api/mobile/readings`, `GET /api/mobile/readings/daily` | JWT | Meter readings & 7-day daily usage |
| Customer | `POST /api/mobile/valve` | JWT | Remote valve toggle (`OPEN` / `CLOSED`) |
| Customer | `GET /api/mobile/bills` | JWT | Customer bill list |
| Customer | `GET /api/mobile/payments`, `POST /api/mobile/payments`, `POST /api/mobile/payments/chapa` | JWT | Payment history & initiation |
| Customer | `GET /api/mobile/support-tickets`, `POST /api/mobile/support-tickets`, `GET /api/mobile/support-tickets/:id` | JWT (`customer` on POST/detail) | Customer tickets |
| Customer | `PATCH /api/mobile/support-tickets/:id/decision` | JWT (`customer`) | Approve/reject completed work |
| Technician | `GET /api/technician/home` | JWT (`technician`) | Technician summary & metrics |
| Technician | `GET /api/technician/tickets`, `GET /api/technician/tickets/:id`, `PATCH /api/technician/tickets/:id` | JWT (`technician`) | Ticket list, detail, status transitions |
| Technician | `GET /api/technician/tickets/:id/device` | JWT (`technician`) | Read-only meter diagnostics & GPS |
| Technician | `PATCH /api/technician/tickets/:id/meter-location` | JWT (`technician`) | Save meter GPS (requires `accepted` / `in_progress`) |
| Technician | `PATCH /api/technician/tickets/:id/activate-meter` | JWT (`technician`) | Activate meter `ONLINE` (requires `accepted` / `in_progress`) |
| Notifications | `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` | JWT | Audience-scoped notifications |
| IoT | `POST /api/devices/reading` | `DeviceKeyGuard` | Ingest telemetry & trigger alerts |
| Admin | `GET /api/admin/overview` | JWT (`admin`) | Operations KPIs & queues |
| Admin | `GET/POST /api/admin/customers`, `GET/PATCH /api/admin/customers/:id` | JWT (`admin`) | Customer CRUD & device linking |
| Admin | `GET/POST /api/admin/technicians`, `GET/PATCH /api/admin/technicians/:id` | JWT (`admin`) | Technician CRUD & password reset |
| Admin | `GET/POST /api/admin/devices`, `GET /api/admin/devices/:id`, `PATCH /api/admin/devices/:id/(activate\|deactivate)` | JWT (`admin`) | Device registry & status |
| Admin | `GET /api/admin/readings`, `/daily`, `/zones`, `/quality` | JWT (`admin`) | System & per-meter analytics |
| Admin | `GET /api/admin/alerts`, `PATCH /api/admin/alerts/:id/acknowledge` | JWT (`admin`) | Alert triage |
| Admin | `GET/POST /api/admin/support-tickets`, `GET/PATCH /api/admin/support-tickets/:id` | JWT (`admin`) | Ticket queue & dispatch |
| Admin | `GET /api/admin/billing`, `PATCH /api/admin/billing/:id`, `GET /api/admin/payments` | JWT (`admin`) | Billing & payment oversight |
| Admin | `GET/POST /api/admin/audit-logs` | JWT (`admin`) | Audit trail |

---

## 7. Prototype Limitations & Notes

1. **Valve Confirmation Simulation**: `DevicesService.setValve()` immediately persists `ValveCommand` as `confirmed` rather than awaiting hardware acknowledgement from an MQTT/GSM polling loop.
2. **Scheduled Monthly Billing**: `BillingService.generateFromCumulativeReadings()` implements the cumulative tariff calculation (`Net Liters * Rate / 100`, 5-day grace period), but no cron scheduler or HTTP trigger invokes it automatically yet.
3. **Password Reset Delivery**: `POST /auth/forgot-password` returns a generic confirmation response without sending an email/SMS token.
4. **Chapa Checkout URL**: `POST /api/mobile/payments/chapa` reads `CHAPA_CHECKOUT_URL` from environment variables; when unset, it records the payment as `pending` and notifies the customer and admins.
