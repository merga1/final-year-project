import { Injectable, BadRequestException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  WaterQualityParameter,
  WaterQualityThreshold,
} from './water-quality-threshold.entity';
import { AuditService } from '../audit/audit.service';

export interface ThresholdSpec {
  parameter: WaterQualityParameter;
  unit: string;
  warningMin: number | null;
  warningMax: number | null;
  criticalMin: number | null;
  criticalMax: number | null;
  isEnabled: boolean;
}

/**
 * Default non-overlapping WHO-aligned water-quality thresholds:
 * turbidity <= 1.0 NTU (normal), 1.0 < x <= 5.0 (warning), > 5.0 (critical).
 */
export const DEFAULT_WATER_QUALITY_THRESHOLDS: ThresholdSpec[] = [
  {
    parameter: 'turbidityNtu',
    unit: 'NTU',
    warningMin: null,
    warningMax: 1.0,
    criticalMin: null,
    criticalMax: 5.0,
    isEnabled: true,
  },
  {
    parameter: 'ph',
    unit: 'pH',
    criticalMin: 6.0,
    warningMin: 6.5,
    warningMax: 8.5,
    criticalMax: 9.0,
    isEnabled: true,
  },
  {
    parameter: 'conductivityUsCm',
    unit: 'uS/cm',
    warningMin: null,
    warningMax: 1000,
    criticalMin: null,
    criticalMax: 1500,
    isEnabled: true,
  },
  {
    parameter: 'residualChlorineMgL',
    unit: 'mg/L',
    criticalMin: 0.1,
    warningMin: 0.2,
    warningMax: 4.0,
    criticalMax: 5.0,
    isEnabled: true,
  },
  {
    parameter: 'temperatureC',
    unit: 'C',
    warningMin: null,
    warningMax: 30,
    criticalMin: null,
    criticalMax: 35,
    isEnabled: true,
  },
];

export interface WaterQualityReadingSample {
  turbidityNtu?: number | null;
  ph?: number | null;
  conductivityUsCm?: number | null;
  residualChlorineMgL?: number | null;
  temperatureC?: number | null;
}

export interface ParameterEvaluation {
  parameter: WaterQualityParameter;
  value: number;
  unit: string;
  severity: 'normal' | 'warning' | 'critical';
  message?: string;
}

export interface WaterQualityEvaluation {
  status:
    | 'Within Monitored Limits'
    | 'Normal (Turbidity Only — Incomplete Panel)'
    | 'Warning'
    | 'Critical Alert'
    | 'Unknown';
  cardValue: string;
  tone: 'success' | 'warning' | 'danger';
  advice: string;
  severity: 'normal' | 'warning' | 'critical' | 'unknown';
  panelComplete: boolean;
  measuredParameters: WaterQualityParameter[];
  breaches: ParameterEvaluation[];
}

@Injectable()
export class WaterQualityService {
  constructor(
    @InjectRepository(WaterQualityThreshold)
    private readonly repo: Repository<WaterQualityThreshold>,
    @Optional() private readonly audit?: AuditService,
  ) {}

  async getThresholds(): Promise<ThresholdSpec[]> {
    const saved = await this.repo.find();
    const byParam = new Map(saved.map((row) => [row.parameter, row]));
    return DEFAULT_WATER_QUALITY_THRESHOLDS.map((def) => {
      const override = byParam.get(def.parameter);
      return override
        ? {
            parameter: override.parameter,
            unit: override.unit,
            warningMin: override.warningMin ?? null,
            warningMax: override.warningMax ?? null,
            criticalMin: override.criticalMin ?? null,
            criticalMax: override.criticalMax ?? null,
            isEnabled: override.isEnabled,
          }
        : def;
    });
  }

  private validateNonOverlapping(spec: Partial<ThresholdSpec>) {
    const cMin = spec.criticalMin ?? null;
    const wMin = spec.warningMin ?? null;
    const wMax = spec.warningMax ?? null;
    const cMax = spec.criticalMax ?? null;

    if (cMin !== null && wMin !== null && cMin > wMin) {
      throw new BadRequestException('criticalMin must be <= warningMin (non-overlapping bounds)');
    }
    if (wMin !== null && wMax !== null && wMin >= wMax) {
      throw new BadRequestException('warningMin must be < warningMax');
    }
    if (wMax !== null && cMax !== null && wMax > cMax) {
      throw new BadRequestException('warningMax must be <= criticalMax (non-overlapping bounds)');
    }
    if (cMin !== null && cMax !== null && cMin >= cMax) {
      throw new BadRequestException('criticalMin must be < criticalMax');
    }
  }

  async upsertThreshold(
    parameter: WaterQualityParameter,
    input: Partial<ThresholdSpec>,
    actor = 'Admin',
  ) {
    const defaults = DEFAULT_WATER_QUALITY_THRESHOLDS.find((d) => d.parameter === parameter);
    if (!defaults) {
      throw new BadRequestException(`Unsupported water quality parameter: ${parameter}`);
    }

    const existing = await this.repo.findOneBy({ parameter });
    const merged: ThresholdSpec = {
      parameter,
      unit: input.unit ?? existing?.unit ?? defaults.unit,
      warningMin: input.warningMin !== undefined ? input.warningMin : (existing?.warningMin ?? defaults.warningMin),
      warningMax: input.warningMax !== undefined ? input.warningMax : (existing?.warningMax ?? defaults.warningMax),
      criticalMin: input.criticalMin !== undefined ? input.criticalMin : (existing?.criticalMin ?? defaults.criticalMin),
      criticalMax: input.criticalMax !== undefined ? input.criticalMax : (existing?.criticalMax ?? defaults.criticalMax),
      isEnabled: input.isEnabled !== undefined ? input.isEnabled : (existing?.isEnabled ?? defaults.isEnabled),
    };

    this.validateNonOverlapping(merged);

    let saved: WaterQualityThreshold;
    if (existing) {
      await this.repo.update(existing.id, { ...merged, updatedBy: actor });
      saved = (await this.repo.findOneBy({ id: existing.id }))!;
    } else {
      saved = await this.repo.save(this.repo.create({ ...merged, updatedBy: actor }));
    }

    await this.audit?.record({
      actor,
      action: 'WATER_QUALITY_THRESHOLD_UPDATED',
      category: 'WATER_QUALITY',
      targetEntity: parameter,
      details: `Updated ${parameter} thresholds (warn: [${saved.warningMin}, ${saved.warningMax}], crit: [${saved.criticalMin}, ${saved.criticalMax}], enabled: ${saved.isEnabled})`,
      status: 'SUCCESS',
    });

    return saved;
  }

  async evaluateReading(sample: WaterQualityReadingSample | null | undefined): Promise<WaterQualityEvaluation> {
    if (!sample) {
      return {
        status: 'Unknown',
        cardValue: 'N/A',
        tone: 'warning',
        advice: 'No sensor reading is available yet.',
        severity: 'unknown',
        panelComplete: false,
        measuredParameters: [],
        breaches: [],
      };
    }

    const thresholds = await this.getThresholds();
    const measuredParameters: WaterQualityParameter[] = [];
    const breaches: ParameterEvaluation[] = [];

    for (const spec of thresholds) {
      if (!spec.isEnabled) continue;
      const rawVal = sample[spec.parameter];
      if (rawVal === undefined || rawVal === null || !Number.isFinite(Number(rawVal))) {
        continue;
      }
      const value = Number(rawVal);
      measuredParameters.push(spec.parameter);

      if (
        (spec.criticalMin !== null && value < spec.criticalMin) ||
        (spec.criticalMax !== null && value > spec.criticalMax)
      ) {
        breaches.push({
          parameter: spec.parameter,
          value,
          unit: spec.unit,
          severity: 'critical',
          message: `${spec.parameter} (${value} ${spec.unit}) breached critical limit`,
        });
      } else if (
        (spec.warningMin !== null && value < spec.warningMin) ||
        (spec.warningMax !== null && value > spec.warningMax)
      ) {
        breaches.push({
          parameter: spec.parameter,
          value,
          unit: spec.unit,
          severity: 'warning',
          message: `${spec.parameter} (${value} ${spec.unit}) breached warning limit`,
        });
      }
    }

    if (measuredParameters.length === 0) {
      return {
        status: 'Unknown',
        cardValue: 'N/A',
        tone: 'warning',
        advice: 'No enabled water quality parameters reported yet.',
        severity: 'unknown',
        panelComplete: false,
        measuredParameters,
        breaches,
      };
    }

    const hasCritical = breaches.some((b) => b.severity === 'critical');
    const hasWarning = breaches.some((b) => b.severity === 'warning');
    const corePanel: WaterQualityParameter[] = [
      'turbidityNtu',
      'ph',
      'conductivityUsCm',
      'residualChlorineMgL',
    ];
    const panelComplete = corePanel.every((p) => measuredParameters.includes(p));

    if (hasCritical) {
      const reasons = breaches
        .filter((b) => b.severity === 'critical')
        .map((b) => b.message)
        .join('; ');
      return {
        status: 'Critical Alert',
        cardValue: 'Alert',
        tone: 'danger',
        advice: `${reasons}. Do not drink the water until inspected.`,
        severity: 'critical',
        panelComplete,
        measuredParameters,
        breaches,
      };
    }

    if (hasWarning) {
      const reasons = breaches.map((b) => b.message).join('; ');
      return {
        status: 'Warning',
        cardValue: 'Warning',
        tone: 'warning',
        advice: `${reasons}. Flush the tap and monitor readings.`,
        severity: 'warning',
        panelComplete,
        measuredParameters,
        breaches,
      };
    }

    if (!panelComplete) {
      // Never certify potability ("Safe") from turbidity alone without full chemical panel.
      const turbThreshold = thresholds.find((t) => t.parameter === 'turbidityNtu')?.warningMax ?? 1.0;
      return {
        status: 'Normal (Turbidity Only — Incomplete Panel)',
        cardValue: 'Normal (Partial)',
        tone: 'success',
        advice: `Turbidity is within threshold (<= ${turbThreshold} NTU), though pH, residual chlorine, and conductivity are not monitored on this device.`,
        severity: 'normal',
        panelComplete: false,
        measuredParameters,
        breaches,
      };
    }

    return {
      status: 'Within Monitored Limits',
      cardValue: 'Normal',
      tone: 'success',
      advice: 'All monitored water quality parameters (turbidity, pH, conductivity, residual chlorine) are within normal thresholds.',
      severity: 'normal',
      panelComplete: true,
      measuredParameters,
      breaches,
    };
  }
}
