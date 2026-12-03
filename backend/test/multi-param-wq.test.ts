process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-strong-jwt-secret-key-2026';

import 'reflect-metadata';
import { describe, it, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';

import { ReadingsService } from '../src/readings/readings.service';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { AppService } from '../src/app.service';
import { DevicesService } from '../src/devices/devices.service';
import { Device } from '../src/devices/device.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { AlertsService } from '../src/alerts/alerts.service';
import { Alert } from '../src/alerts/alert.entity';
import { WaterQualityService } from '../src/devices/water-quality.service';
import { WaterQualityThreshold } from '../src/devices/water-quality-threshold.entity';
import { AuditService } from '../src/audit/audit.service';
import { AuditLog } from '../src/audit/audit-log.entity';
import { InMemoryRepository } from './helpers/in-memory-repo';

describe('Phase 2 Task 2.4 Multi-Parameter Water Quality Expansion Suite', () => {
  const readingRepo = new InMemoryRepository<DeviceReading>({
    defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.5, valveState: 'OPEN', connectivity: 'ONLINE', batteryPercent: 95 },
  });
  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 95, zone: 'Zone A' },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>();
  const credRepo = new InMemoryRepository<DeviceCredential>({ hiddenFields: ['secretHash'] });
  const alertRepo = new InMemoryRepository<Alert>({ defaults: { acknowledged: false, severity: 'warning' } });
  const thresholdRepo = new InMemoryRepository<WaterQualityThreshold>({ defaults: { isEnabled: true } });
  const auditRepo = new InMemoryRepository<AuditLog>({ defaults: { status: 'SUCCESS' } });

  let readingsService: ReadingsService;
  let waterQualityService: WaterQualityService;
  let alertsService: AlertsService;
  let devicesService: DevicesService;
  let appService: AppService;

  beforeEach(async () => {
    readingRepo.clear();
    deviceRepo.clear();
    commandRepo.clear();
    credRepo.clear();
    alertRepo.clear();
    thresholdRepo.clear();
    auditRepo.clear();

    readingsService = new ReadingsService(readingRepo as any);
    const auditService = new AuditService(auditRepo as any);
    waterQualityService = new WaterQualityService(thresholdRepo as any, auditService);
    alertsService = new AlertsService(alertRepo as any, auditService);
    const noopNotify = { create: async () => ({}), notifyAdmins: async () => [] } as any;

    devicesService = new DevicesService(
      deviceRepo as any,
      commandRepo as any,
      credRepo as any,
      readingsService,
      alertsService,
      noopNotify,
      waterQualityService,
      auditService,
    );

    const custStub = {
      findOne: async () => ({
        id: 'cust-wq-full',
        name: 'Tigist D',
        email: 'tigist@test.local',
        address: 'Bole',
        zone: 'Zone A',
        accountStatus: 'active',
        meterId: 'M-WQ-FULL',
      }),
    } as any;

    appService = new AppService(
      custStub,
      devicesService,
      { findByCustomer: async () => [] } as any,
      alertsService,
      {} as any,
      {} as any,
      readingsService,
      { findOne: async () => null } as any,
      waterQualityService,
      auditService,
    );

    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-wq-full',
        meterId: 'M-WQ-FULL',
        customerId: 'cust-wq-full',
        zone: 'Zone A',
      }),
    );
  });

  it('aggregates daily quality trend across turbidity, pH, conductivity, residual chlorine, and temperature', async () => {
    const today = new Date();
    await readingRepo.save([
      readingRepo.create({
        deviceId: 'dev-wq-full',
        meterId: 'M-WQ-FULL',
        flowRateLpm: 10,
        totalUsageLiters: 100,
        turbidityNtu: 0.6,
        ph: 7.0,
        conductivityUsCm: 400,
        residualChlorineMgL: 0.6,
        temperatureC: 20,
        timestamp: today,
      }),
      readingRepo.create({
        deviceId: 'dev-wq-full',
        meterId: 'M-WQ-FULL',
        flowRateLpm: 14,
        totalUsageLiters: 150,
        turbidityNtu: 0.8,
        ph: 7.4,
        conductivityUsCm: 440,
        residualChlorineMgL: null,
        temperatureC: null,
        timestamp: today,
      }),
    ]);

    const trend = await readingsService.getQualityTrend();
    assert.equal(trend.length, 1);
    assert.equal(trend[0].avgTurbidity, 0.7);
    assert.equal(trend[0].avgPh, 7.2);
    assert.equal(trend[0].avgConductivityUsCm, 420);
    // Single non-null sample should average over non-null count (0.6 / 1 = 0.6, not polluted by null)
    assert.equal(trend[0].avgResidualChlorineMgL, 0.6);
    assert.equal(trend[0].avgTemperatureC, 20);
  });

  it('surfaces full multi-parameter telemetry and complete panel status on getMobileHome & alerts on limit breaches', async () => {
    await devicesService.ingestReading({
      meterId: 'M-WQ-FULL',
      flowRateLpm: 9.5,
      totalUsageLiters: 500,
      turbidityNtu: 0.6,
      ph: 7.2,
      conductivityUsCm: 450,
      residualChlorineMgL: 0.8,
      temperatureC: 19.5,
      valveState: 'OPEN',
      batteryPercent: 90,
    });

    const home = await appService.getMobileHome('cust-wq-full', 'M-WQ-FULL');
    assert.equal(home.waterQualityStatus, 'Within Monitored Limits');
    assert.equal(home.waterQualityPanelComplete, true);
    assert.equal(home.ph, 7.2);
    assert.equal(home.conductivityUsCm, 450);
    assert.equal(home.residualChlorineMgL, 0.8);
    assert.equal(home.temperatureC, 19.5);
    assert.match(home.cards[0].subtitle, /pH 7\.2/);
    assert.match(home.cards[0].subtitle, /Cl 0\.8 mg\/L/);

    // Out-of-bounds pH and low residual chlorine trigger critical alert even with low turbidity
    await devicesService.ingestReading({
      meterId: 'M-WQ-FULL',
      flowRateLpm: 9.5,
      totalUsageLiters: 520,
      turbidityNtu: 0.5,
      ph: 5.5,
      conductivityUsCm: 450,
      residualChlorineMgL: 0.05,
      temperatureC: 21.0,
      valveState: 'OPEN',
      batteryPercent: 90,
    });

    const alerts = await alertsService.findByMeterId('M-WQ-FULL');
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].type, 'WATER_QUALITY');
    assert.equal(alerts[0].severity, 'critical');
  });
});
