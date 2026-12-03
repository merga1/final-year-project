/**
 * AquaSense IoT Smart Meter Simulator
 * ----------------------------------------------------
 * Simulates ESP32 smart water meter devices sending telemetry AND polling/acknowledging
 * asynchronous valve commands (`isSimulated: true` / `executionMode: 'SIMULATOR'`).
 *
 * Usage:
 *   node backend/scripts/meter-simulator.mjs
 *   DEVICE_KEYS='{"ESP32-001":"aqd_..."}' node backend/scripts/meter-simulator.mjs
 */

const BASE_URL = (process.env.BACKEND_BASE_URL || 'http://localhost:4000').replace(/\/$/, '');
const READING_URL = process.env.API_URL || `${BASE_URL}/api/devices/reading`;
const INTERVAL_SECONDS = Number(process.env.SIM_INTERVAL_SECONDS) || 60;
const COMMAND_POLL_SECONDS = Number(process.env.SIM_COMMAND_POLL_SECONDS) || 5;
const DEVICE_API_KEY = process.env.DEVICE_API_KEY || '';

let PER_DEVICE_KEYS = {};
try {
  if (process.env.DEVICE_KEYS) {
    PER_DEVICE_KEYS = JSON.parse(process.env.DEVICE_KEYS);
  }
} catch {
  console.warn('Ignoring malformed DEVICE_KEYS JSON env var.');
}

function headersForMeter(meterId) {
  const key = PER_DEVICE_KEYS[meterId] || DEVICE_API_KEY;
  return {
    'Content-Type': 'application/json',
    ...(key ? { 'x-device-key': key } : {}),
  };
}

// Active meters to simulate
const SIMULATED_METERS = [
  {
    meterId: 'ESP32-001',
    deviceId: 'ESP32-001',
    zone: 'Zone A',
    baseFlow: 16.5,
    totalUsage: 12450.0,
    turbidity: 0.7,
    ph: 7.2,
    conductivityUsCm: 420,
    residualChlorineMgL: 0.65,
    temperatureC: 19.5,
    battery: 92,
    valveState: 'OPEN',
    seq: 1,
  },
  {
    meterId: 'ESP32-018',
    deviceId: 'ESP32-018',
    zone: 'Zone B',
    baseFlow: 14.2,
    totalUsage: 8930.0,
    turbidity: 0.85,
    ph: 7.4,
    conductivityUsCm: 480,
    residualChlorineMgL: 0.55,
    temperatureC: 20.1,
    battery: 84,
    valveState: 'OPEN',
    seq: 1,
  },
  {
    meterId: 'ESP32-042',
    deviceId: 'ESP32-042',
    zone: 'Zone C',
    baseFlow: 21.0,
    totalUsage: 15300.0,
    turbidity: 0.9,
    ph: 7.1,
    conductivityUsCm: 510,
    residualChlorineMgL: 0.5,
    temperatureC: 21.0,
    battery: 78,
    valveState: 'OPEN',
    seq: 1,
  },
  {
    meterId: 'ESP32-005',
    deviceId: 'ESP32-005',
    zone: 'Zone A',
    baseFlow: 18.0,
    totalUsage: 6420.0,
    turbidity: 0.6,
    ph: 7.3,
    conductivityUsCm: 390,
    residualChlorineMgL: 0.7,
    temperatureC: 19.2,
    battery: 95,
    valveState: 'OPEN',
    seq: 1,
  },
];

let cycleCount = 0;

function formatTimestamp() {
  return new Date().toLocaleTimeString();
}

async function pollAndAckCommands(meter) {
  try {
    const pendingRes = await fetch(
      `${BASE_URL}/api/devices/${encodeURIComponent(meter.meterId)}/commands/pending`,
      { headers: headersForMeter(meter.meterId) },
    );
    if (!pendingRes.ok) return;

    const payload = await pendingRes.json().catch(() => ({}));
    const commands = Array.isArray(payload?.commands) ? payload.commands : [];
    for (const cmd of commands) {
      meter.valveState = cmd.requestedState;
      const ackRes = await fetch(
        `${BASE_URL}/api/devices/${encodeURIComponent(meter.meterId)}/commands/${cmd.id}/ack`,
        {
          method: 'POST',
          headers: headersForMeter(meter.meterId),
          body: JSON.stringify({
            status: 'acknowledged',
            actualValveState: meter.valveState,
            executionMode: 'SIMULATOR',
          }),
        },
      );
      if (ackRes.ok) {
        console.log(
          `\x1b[36m[SIM-VALVE-ACK]\x1b[0m [${formatTimestamp()}] ${meter.meterId} executed ${cmd.id} -> ${meter.valveState}`,
        );
      }
    }
  } catch {
    // Non-blocking simulator command polling
  }
}

async function sendReading(meter) {
  const flowJitter = (Math.random() - 0.5) * 4;
  let flowRateLpm =
    meter.valveState === 'CLOSED'
      ? 0
      : Math.max(0, parseFloat((meter.baseFlow + flowJitter).toFixed(1)));
  let turbidityNtu = parseFloat((meter.turbidity + (Math.random() - 0.5) * 0.25).toFixed(2));
  let ph = parseFloat((meter.ph + (Math.random() - 0.5) * 0.2).toFixed(2));
  let conductivityUsCm = Math.round(meter.conductivityUsCm + (Math.random() - 0.5) * 30);
  let residualChlorineMgL = parseFloat((meter.residualChlorineMgL + (Math.random() - 0.5) * 0.1).toFixed(2));
  let temperatureC = parseFloat((meter.temperatureC + (Math.random() - 0.5) * 0.6).toFixed(1));
  let batteryPercent = Math.max(10, Math.min(100, meter.battery));
  let alertReason = null;

  if (cycleCount > 0 && cycleCount % 3 === 0 && meter.meterId === 'ESP32-042' && meter.valveState === 'OPEN') {
    flowRateLpm = 34.5;
    alertReason = 'TRIGGERING HIGH FLOW ALERT (>30 L/min)';
  } else if (cycleCount > 0 && cycleCount % 4 === 0 && meter.meterId === 'ESP32-018') {
    turbidityNtu = 7.4;
    ph = 9.4;
    alertReason = 'TRIGGERING WATER QUALITY ALERT (>5 NTU / high pH)';
  } else if (cycleCount > 0 && cycleCount % 5 === 0 && meter.meterId === 'ESP32-005') {
    batteryPercent = 12;
    alertReason = 'TRIGGERING LOW BATTERY ALERT (<15%)';
  }

  meter.totalUsage += parseFloat(((flowRateLpm * INTERVAL_SECONDS) / 60).toFixed(1));

  const payload = {
    deviceId: meter.deviceId,
    meterId: meter.meterId,
    flowRateLpm,
    totalUsageLiters: Math.round(meter.totalUsage),
    turbidityNtu,
    ph,
    conductivityUsCm,
    residualChlorineMgL,
    temperatureC,
    valveState: meter.valveState,
    connectivity: 'ONLINE',
    batteryPercent,
    sequenceNumber: meter.seq++,
    deviceTimestamp: new Date().toISOString(),
    isSimulated: true,
  };

  try {
    const res = await fetch(READING_URL, {
      method: 'POST',
      headers: headersForMeter(meter.meterId),
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.error(`[${formatTimestamp()}] [ERR] ${meter.meterId} HTTP ${res.status}: ${res.statusText}`);
      return;
    }

    const logPrefix = alertReason ? `\x1b[33m[SIM-ALERT]\x1b[0m` : `\x1b[32m[SIM-TELEMETRY]\x1b[0m`;
    console.log(
      `${logPrefix} [${formatTimestamp()}] ${meter.meterId} (${meter.zone}) -> Flow: ${flowRateLpm} L/min | Total: ${Math.round(meter.totalUsage)} L | Turbidity: ${turbidityNtu} NTU | Batt: ${batteryPercent}% | Valve: ${meter.valveState}`,
    );
    if (alertReason) {
      console.log(`   \x1b[31m-> ${alertReason}\x1b[0m`);
    }
  } catch (err) {
    console.error(`[${formatTimestamp()}] [ERR] Could not reach backend: ${err.message}`);
  }
}

async function runCycle() {
  cycleCount++;
  console.log(`\n======================================================`);
  console.log(` AquaSense Simulated Meter Telemetry Cycle #${cycleCount} (Every ${INTERVAL_SECONDS}s)`);
  console.log(`======================================================`);
  for (const meter of SIMULATED_METERS) {
    await pollAndAckCommands(meter);
    await sendReading(meter);
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function pollCommandsAll() {
  for (const meter of SIMULATED_METERS) {
    await pollAndAckCommands(meter);
  }
}

console.log(`\x1b[36mAquaSense IoT Smart Meter Telemetry Simulator Initialized (SIMULATED MODE)\x1b[0m`);
console.log(`Target Telemetry Endpoint: ${READING_URL}`);
console.log(`Simulating: ${SIMULATED_METERS.map((m) => m.meterId).join(', ')}`);
console.log(`Telemetry Interval: ${INTERVAL_SECONDS}s | Valve Command Poll: ${COMMAND_POLL_SECONDS}s\n`);

runCycle();
setInterval(runCycle, INTERVAL_SECONDS * 1000);
setInterval(pollCommandsAll, COMMAND_POLL_SECONDS * 1000);
