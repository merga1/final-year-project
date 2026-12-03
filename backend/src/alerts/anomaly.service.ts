import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AnomalyRule, AnomalyRuleSeverity, AnomalyRuleType } from './anomaly-rule.entity';
import { Alert, AlertSeverity, AlertType } from './alert.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { Device } from '../devices/device.entity';
import { AuditService } from '../audit/audit.service';

export interface AnomalyRuleSpec {
  id?: string;
  code: string;
  name: string;
  customerCategory: string | null;
  ruleType: AnomalyRuleType;
  config: Record<string, any>;
  severity: AnomalyRuleSeverity;
  isEnabled: boolean;
}

export interface DetectedAnomaly {
  ruleCode: string;
  ruleType: AnomalyRuleType;
  alertType: AlertType;
  category: string;
  severity: AlertSeverity;
  message: string;
  detectionReason: string;
  suspiciousOnly?: boolean;
}

export const DEFAULT_ANOMALY_RULES: AnomalyRuleSpec[] = [
  {
    code: 'DAILY_SPIKE',
    name: 'Rolling Baseline Daily Usage Spike',
    customerCategory: null,
    ruleType: 'daily_spike',
    config: {
      lookbackDays: 14,
      minActiveDays: 2,
      multiplier: 2.0,
      minExcessLiters: 150,
    },
    severity: 'warning',
    isEnabled: true,
  },
  {
    code: 'INACTIVE_HOURS_FLOW',
    name: 'Continuous Inactive-Hours Flow',
    customerCategory: null,
    ruleType: 'inactive_hours_flow',
    config: {
      startHourUtc: 0,
      endHourUtc: 4,
      minFlowRateLpm: 1.2,
      minConsecutiveReadings: 2,
    },
    severity: 'warning',
    isEnabled: true,
  },
  {
    code: 'NIGHT_MINIMUM_FLOW',
    name: 'Elevated Minimum Night Flow (MNF)',
    customerCategory: null,
    ruleType: 'night_consumption',
    config: {
      startHourUtc: 0,
      endHourUtc: 5,
      maxNightLiters: 120,
      minNightFlowRateLpm: 3.0,
    },
    severity: 'warning',
    isEnabled: true,
  },
  {
    code: 'CONTINUOUS_FLOW_DURATION',
    name: 'Continuous Unbroken Flow Duration',
    customerCategory: null,
    ruleType: 'continuous_flow_duration',
    config: {
      minFlowRateLpm: 0.5,
      minDurationMinutes: 180,
      minReadings: 3,
    },
    severity: 'critical',
    isEnabled: true,
  },
  {
    code: 'SUDDEN_SURGE',
    name: 'Sudden High-Flow Surge',
    customerCategory: null,
    ruleType: 'sudden_surge',
    config: {
      maxFlowRateLpm: 30,
      surgeMultiplier: 3.5,
      minSurgeBaselineLpm: 2.0,
    },
    severity: 'warning',
    isEnabled: true,
  },
  {
    code: 'SUSPICIOUS_READING',
    name: 'Negative or Counter-Drop Reading',
    customerCategory: null,
    ruleType: 'suspicious_reading',
    config: {
      maxCounterDropLiters: 5,
    },
    severity: 'warning',
    isEnabled: true,
  },
];

function isHourInWindow(hour: number, startHour: number, endHour: number): boolean {
  if (startHour === endHour) return true;
  if (startHour < endHour) return hour >= startHour && hour < endHour;
  return hour >= startHour || hour < endHour;
}

@Injectable()
export class AnomalyService {
  constructor(
    @InjectRepository(AnomalyRule)
    private readonly ruleRepo: Repository<AnomalyRule>,
    @InjectRepository(DeviceReading)
    private readonly readingRepo: Repository<DeviceReading>,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async listRules(): Promise<AnomalyRuleSpec[]> {
    const saved = await this.ruleRepo.find({ order: { code: 'ASC' } });
    const byCode = new Map(saved.map((r) => [r.code, r]));
    const defaults = DEFAULT_ANOMALY_RULES.map((def) => {
      const override = byCode.get(def.code);
      return override
        ? {
            id: override.id,
            code: override.code,
            name: override.name,
            customerCategory: override.customerCategory ?? null,
            ruleType: override.ruleType,
            config: override.config ?? def.config,
            severity: override.severity,
            isEnabled: override.isEnabled,
          }
        : def;
    });
    const custom = saved
      .filter((r) => !DEFAULT_ANOMALY_RULES.some((d) => d.code === r.code))
      .map((r) => ({
        id: r.id,
        code: r.code,
        name: r.name,
        customerCategory: r.customerCategory ?? null,
        ruleType: r.ruleType,
        config: r.config ?? {},
        severity: r.severity,
        isEnabled: r.isEnabled,
      }));
    return [...defaults, ...custom];
  }

  /** Resolves enabled effective rule map for a customerCategory (category override beats global default). */
  async getEffectiveRules(customerCategory?: string | null): Promise<AnomalyRuleSpec[]> {
    const all = await this.listRules();
    const cat = customerCategory?.trim().toLowerCase() || null;
    const picked = new Map<string, AnomalyRuleSpec>();

    for (const r of all) {
      if (!r.customerCategory) {
        picked.set(`${r.ruleType}`, r);
      }
    }
    if (cat) {
      for (const r of all) {
        if ((r.customerCategory ?? '').toLowerCase() === cat) {
          picked.set(`${r.ruleType}`, r);
        }
      }
    }
    return [...picked.values()].filter((r) => r.isEnabled);
  }

  async upsertRule(
    code: string,
    body: {
      name?: string;
      customerCategory?: string | null;
      ruleType?: AnomalyRuleType;
      config?: Record<string, any>;
      severity?: AnomalyRuleSeverity;
      isEnabled?: boolean;
    },
    actor = 'Admin',
  ) {
    const cleanCode = code.trim().toUpperCase();
    if (!cleanCode) throw new BadRequestException('Rule code is required');

    const existing = await this.ruleRepo.findOneBy({ code: cleanCode });
    const def = DEFAULT_ANOMALY_RULES.find((d) => d.code === cleanCode);
    const ruleType = body.ruleType ?? existing?.ruleType ?? def?.ruleType;
    if (!ruleType) {
      throw new BadRequestException('ruleType is required when creating a custom anomaly rule');
    }

    const row = existing
      ? Object.assign(existing, {
          name: body.name ?? existing.name,
          customerCategory:
            body.customerCategory !== undefined
              ? body.customerCategory?.trim().toLowerCase() || null
              : existing.customerCategory,
          ruleType,
          config: body.config ? { ...(existing.config ?? {}), ...body.config } : existing.config,
          severity: body.severity ?? existing.severity,
          isEnabled: body.isEnabled ?? existing.isEnabled,
          updatedBy: actor,
        })
      : this.ruleRepo.create({
          code: cleanCode,
          name: body.name ?? def?.name ?? cleanCode,
          customerCategory: body.customerCategory?.trim().toLowerCase() || def?.customerCategory || null,
          ruleType,
          config: { ...(def?.config ?? {}), ...(body.config ?? {}) },
          severity: body.severity ?? def?.severity ?? 'warning',
          isEnabled: body.isEnabled ?? true,
          updatedBy: actor,
        });

    const saved = await this.ruleRepo.save(row);
    await this.audit?.record({
      actor,
      action: 'ANOMALY_RULE_UPDATED',
      category: 'ALERT',
      targetEntity: saved.code,
      details: `Updated anomaly rule ${saved.code} (enabled=${saved.isEnabled}, severity=${saved.severity})`,
      status: 'SUCCESS',
    });
    return saved;
  }

  async deleteRule(codeOrId: string, actor = 'Admin') {
    const existing =
      (await this.ruleRepo.findOneBy({ id: codeOrId })) ??
      (await this.ruleRepo.findOneBy({ code: codeOrId.trim().toUpperCase() }));
    if (!existing) throw new NotFoundException(`Anomaly rule ${codeOrId} not found`);
    await this.ruleRepo.delete(existing.id);
    await this.audit?.record({
      actor,
      action: 'ANOMALY_RULE_DELETED',
      category: 'ALERT',
      targetEntity: existing.code,
      details: `Removed custom/override anomaly rule ${existing.code}`,
      status: 'WARNING',
    });
    return { deleted: true, code: existing.code };
  }

  /**
   * Evaluates an incoming telemetry reading against active anomaly rules using recent
   * meter history. Missing days never skew daily baselines toward zero because only active
   * positive-consumption days are averaged.
   */
  async evaluateReading(params: {
    device: Device;
    reading: DeviceReading;
    customerCategory?: string | null;
  }): Promise<{ flags: string[]; detections: DetectedAnomaly[] }> {
    const { device, reading, customerCategory } = params;
    const rules = await this.getEffectiveRules(customerCategory);
    if (!rules.length) return { flags: [], detections: [] };

    const history = await this.readingRepo.find({
      where: { meterId: device.meterId },
      order: { timestamp: 'ASC' },
      take: 500,
    });

    const readTs = new Date(reading.deviceTimestamp ?? reading.timestamp ?? Date.now());
    const ordered = history
      .filter((h) => h.id !== reading.id)
      .concat([reading])
      .sort((a, b) => new Date(a.deviceTimestamp ?? a.timestamp).getTime() - new Date(b.deviceTimestamp ?? b.timestamp).getTime());

    const prev = ordered.length >= 2 ? ordered[ordered.length - 2] : null;
    const detections: DetectedAnomaly[] = [];
    const flags: string[] = [];

    for (const rule of rules) {
      const cfg = rule.config ?? {};
      const sev: AlertSeverity = rule.severity === 'critical' ? 'critical' : rule.severity === 'info' ? 'info' : 'warning';

      if (rule.ruleType === 'suspicious_reading') {
        const maxDrop = Number(cfg.maxCounterDropLiters ?? 5);
        const negativeMetric =
          Number(reading.flowRateLpm) < 0 ||
          Number(reading.totalUsageLiters) < 0 ||
          Number(reading.turbidityNtu) < 0;
        const counterDropped =
          prev != null && Number(prev.totalUsageLiters) - Number(reading.totalUsageLiters) > maxDrop;

        if (negativeMetric || counterDropped) {
          flags.push(rule.code);
          const reason = negativeMetric
            ? `Negative sensor value detected (flow=${reading.flowRateLpm} L/min, total=${reading.totalUsageLiters} L, turbidity=${reading.turbidityNtu} NTU).`
            : `Cumulative meter counter dropped backwards from ${prev?.totalUsageLiters} L to ${reading.totalUsageLiters} L without replacement context.`;
          detections.push({
            ruleCode: rule.code,
            ruleType: rule.ruleType,
            alertType: 'SUSPICIOUS_READING',
            category: 'suspicious_reading',
            severity: sev,
            message: `Suspicious meter reading flagged on ${device.meterId} — verify sensor/tamper status.`,
            detectionReason: reason,
            suspiciousOnly: true,
          });
        }
        continue;
      }

      if (rule.ruleType === 'sudden_surge') {
        const maxFlow = Number(cfg.maxFlowRateLpm ?? 30);
        const surgeMult = Number(cfg.surgeMultiplier ?? 3.5);
        const minBaseline = Number(cfg.minSurgeBaselineLpm ?? 2.0);
        const prevSamples = ordered.slice(-6, -1).filter((r) => !r.isSuspicious && Number(r.flowRateLpm) >= 0);
        const avgPrevFlow = prevSamples.length
          ? prevSamples.reduce((s, r) => s + Number(r.flowRateLpm), 0) / prevSamples.length
          : 0;
        const hitHardThreshold = Number(reading.flowRateLpm) > maxFlow;
        const hitRelativeSurge =
          prevSamples.length >= 3 &&
          avgPrevFlow >= minBaseline &&
          Number(reading.flowRateLpm) > avgPrevFlow * surgeMult;

        if (hitHardThreshold || hitRelativeSurge) {
          flags.push(rule.code);
          const reason = hitHardThreshold
            ? `Flow rate ${reading.flowRateLpm} L/min exceeded configured surge limit (${maxFlow} L/min).`
            : `Flow rate ${reading.flowRateLpm} L/min surged ${(Number(reading.flowRateLpm) / avgPrevFlow).toFixed(1)}x above recent baseline (${avgPrevFlow.toFixed(1)} L/min).`;
          detections.push({
            ruleCode: rule.code,
            ruleType: rule.ruleType,
            alertType: 'POSSIBLE_LEAK',
            category: 'possible_leak',
            severity: sev,
            message: `Possible Leak Detected on ${device.meterId}: sudden high flow (${reading.flowRateLpm} L/min).`,
            detectionReason: reason,
          });
        }
        continue;
      }

      if (rule.ruleType === 'inactive_hours_flow') {
        const startH = Number(cfg.startHourUtc ?? 0);
        const endH = Number(cfg.endHourUtc ?? 4);
        const minFlow = Number(cfg.minFlowRateLpm ?? 1.2);
        const minConsec = Number(cfg.minConsecutiveReadings ?? 2);
        const hour = readTs.getUTCHours();

        if (isHourInWindow(hour, startH, endH) && Number(reading.flowRateLpm) >= minFlow) {
          const tail = ordered.slice(-minConsec);
          const allInactiveFlow =
            tail.length >= minConsec &&
            tail.every((r) => {
              const rh = new Date(r.deviceTimestamp ?? r.timestamp).getUTCHours();
              return isHourInWindow(rh, startH, endH) && Number(r.flowRateLpm) >= minFlow;
            });
          if (allInactiveFlow) {
            flags.push(rule.code);
            detections.push({
              ruleCode: rule.code,
              ruleType: rule.ruleType,
              alertType: 'POSSIBLE_LEAK',
              category: 'inactive_hours_flow',
              severity: sev,
              message: `Possible Leak Detected on ${device.meterId}: active flow during inactive hours (${String(startH).padStart(2, '0')}:00–${String(endH).padStart(2, '0')}:00 UTC).`,
              detectionReason: `${tail.length} consecutive readings >= ${minFlow} L/min recorded during inactive hours (latest ${reading.flowRateLpm} L/min).`,
            });
          }
        }
        continue;
      }

      if (rule.ruleType === 'night_consumption') {
        const startH = Number(cfg.startHourUtc ?? 0);
        const endH = Number(cfg.endHourUtc ?? 5);
        const maxNightL = Number(cfg.maxNightLiters ?? 120);
        const minNightFlow = Number(cfg.minNightFlowRateLpm ?? 3.0);
        const hour = readTs.getUTCHours();

        if (isHourInWindow(hour, startH, endH)) {
          const dayStr = readTs.toISOString().slice(0, 10);
          const nightRows = ordered.filter((r) => {
            if (r.isSuspicious) return false;
            const t = new Date(r.deviceTimestamp ?? r.timestamp);
            return t.toISOString().slice(0, 10) === dayStr && isHourInWindow(t.getUTCHours(), startH, endH);
          });
          const nightVolume =
            nightRows.length >= 2
              ? Math.max(0, Number(nightRows[nightRows.length - 1].totalUsageLiters) - Number(nightRows[0].totalUsageLiters))
              : 0;
          if (nightVolume > maxNightL || (nightRows.length >= 2 && nightRows.every((r) => Number(r.flowRateLpm) >= minNightFlow))) {
            flags.push(rule.code);
            detections.push({
              ruleCode: rule.code,
              ruleType: rule.ruleType,
              alertType: 'POSSIBLE_LEAK',
              category: 'night_flow',
              severity: sev,
              message: `Possible Leak Detected on ${device.meterId}: elevated minimum night flow (MNF).`,
              detectionReason: `Night-window consumption reached ${Math.round(nightVolume)} L (threshold ${maxNightL} L; latest flow ${reading.flowRateLpm} L/min).`,
            });
          }
        }
        continue;
      }

      if (rule.ruleType === 'continuous_flow_duration') {
        const minFlow = Number(cfg.minFlowRateLpm ?? 0.5);
        const minDurationMin = Number(cfg.minDurationMinutes ?? 180);
        const minCount = Number(cfg.minReadings ?? 3);

        if (Number(reading.flowRateLpm) >= minFlow) {
          const validStreak: DeviceReading[] = [];
          for (let i = ordered.length - 1; i >= 0; i--) {
            const item = ordered[i];
            if (item.isSuspicious || Number(item.flowRateLpm) < minFlow) break;
            validStreak.unshift(item);
          }
          if (validStreak.length >= minCount) {
            const firstTs = new Date(validStreak[0].deviceTimestamp ?? validStreak[0].timestamp).getTime();
            const lastTs = readTs.getTime();
            const spanMin = (lastTs - firstTs) / 60000;
            if (spanMin >= minDurationMin) {
              flags.push(rule.code);
              detections.push({
                ruleCode: rule.code,
                ruleType: rule.ruleType,
                alertType: 'POSSIBLE_LEAK',
                category: 'continuous_flow',
                severity: sev,
                message: `Possible Leak Detected on ${device.meterId}: continuous unbroken flow for ${Math.round(spanMin)} minutes.`,
                detectionReason: `${validStreak.length} consecutive readings stayed >= ${minFlow} L/min over ${Math.round(spanMin)} min (limit ${minDurationMin} min).`,
              });
            }
          }
        }
        continue;
      }

      if (rule.ruleType === 'daily_spike') {
        const lookbackDays = Number(cfg.lookbackDays ?? 14);
        const minActiveDays = Number(cfg.minActiveDays ?? 2);
        const multiplier = Number(cfg.multiplier ?? 2.0);
        const minExcess = Number(cfg.minExcessLiters ?? 150);

        const cutoffMs = readTs.getTime() - lookbackDays * 86400000;
        const perDay = new Map<string, { min: number; max: number }>();
        for (const r of ordered) {
          if (r.isSuspicious) continue;
          const t = new Date(r.deviceTimestamp ?? r.timestamp);
          if (t.getTime() < cutoffMs) continue;
          const dk = t.toISOString().slice(0, 10);
          const cur = perDay.get(dk);
          const val = Number(r.totalUsageLiters);
          if (!cur) perDay.set(dk, { min: val, max: val });
          else {
            cur.min = Math.min(cur.min, val);
            cur.max = Math.max(cur.max, val);
          }
        }
        const todayKey = readTs.toISOString().slice(0, 10);
        const todaySpan = perDay.get(todayKey);
        const todayUsage = todaySpan ? Math.max(0, todaySpan.max - todaySpan.min) : 0;

        // Exclude today and zero-delta missing/offline days from baseline average.
        const pastActiveTotals: number[] = [];
        for (const [dk, span] of perDay.entries()) {
          if (dk === todayKey) continue;
          const delta = span.max - span.min;
          if (delta > 0) pastActiveTotals.push(delta);
        }

        if (pastActiveTotals.length >= minActiveDays && todayUsage >= minExcess) {
          const avgDaily = pastActiveTotals.reduce((a, b) => a + b, 0) / pastActiveTotals.length;
          if (avgDaily > 0 && todayUsage > avgDaily * multiplier) {
            flags.push(rule.code);
            detections.push({
              ruleCode: rule.code,
              ruleType: rule.ruleType,
              alertType: 'POSSIBLE_LEAK',
              category: 'high_usage',
              severity: sev,
              message: `Possible Leak Detected on ${device.meterId}: today's consumption (${Math.round(todayUsage)} L) is ${(todayUsage / avgDaily).toFixed(1)}x above baseline.`,
              detectionReason: `Today's volume ${Math.round(todayUsage)} L exceeded ${multiplier}x rolling ${pastActiveTotals.length}-active-day average (${Math.round(avgDaily)} L/day).`,
            });
          }
        }
      }
    }

    return {
      flags: Array.from(new Set(flags)),
      detections,
    };
  }
}
