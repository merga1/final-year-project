import { Injectable, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Tariff, TariffBlock } from './tariff.entity';
import { Bill, TariffSnapshot } from './bill.entity';
import { AuditService } from '../audit/audit.service';
import { CreateTariffDto, TariffBlockInputDto, UpdateTariffDto } from './dto/tariff-billing.dto';

export interface TariffCalculationResult {
  tariff: Tariff | null;
  fixedChargeEtb: number;
  consumptionChargeEtb: number;
  totalAmountEtb: number;
  effectiveRatePer100L: number;
  snapshot: TariffSnapshot;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

@Injectable()
export class TariffService {
  constructor(
    @InjectRepository(Tariff)
    private readonly tariffRepo: Repository<Tariff>,
    @InjectRepository(TariffBlock)
    private readonly blockRepo: Repository<TariffBlock>,
    @InjectRepository(Bill)
    private readonly billRepo: Repository<Bill>,
    @Optional() private readonly audit?: AuditService,
  ) {}

  private normalizeBlocks(blocks: TariffBlockInputDto[]) {
    if (!blocks || blocks.length === 0) {
      throw new BadRequestException('At least one tariff block is required');
    }
    const sorted = [...blocks].sort((a, b) => a.minLiters - b.minLiters);
    for (let i = 0; i < sorted.length; i++) {
      const b = sorted[i];
      if (b.maxLiters != null && b.maxLiters <= b.minLiters) {
        throw new BadRequestException('Tariff block maxLiters must exceed minLiters');
      }
      if (i > 0) {
        const prevMax = sorted[i - 1].maxLiters;
        if (prevMax === null || prevMax === undefined || b.minLiters < prevMax) {
          throw new BadRequestException('Tariff blocks must not overlap');
        }
      }
    }
    return sorted.map((b, idx) => ({
      blockOrder: b.blockOrder ?? idx + 1,
      minLiters: b.minLiters,
      maxLiters: b.maxLiters ?? null,
      ratePerUnitEtb: b.ratePerUnitEtb,
      unitSizeLiters: b.unitSizeLiters ?? 100,
    }));
  }

  async findAll(includeInactive = true) {
    const tariffs = await this.tariffRepo.find({
      where: includeInactive ? {} : { isActive: true },
      order: { customerCategory: 'ASC', version: 'DESC', createdAt: 'DESC' },
    });
    const allBlocks = await this.blockRepo.find({
      order: { blockOrder: 'ASC', minLiters: 'ASC' },
    });
    const blockMap = new Map<string, TariffBlock[]>();
    for (const b of allBlocks) {
      const arr = blockMap.get(b.tariffId) ?? [];
      arr.push(b);
      blockMap.set(b.tariffId, arr);
    }
    return tariffs.map((t) => ({
      ...t,
      blocks: blockMap.get(t.id) ?? [],
    }));
  }

  async findOne(id: string) {
    const tariff = await this.tariffRepo.findOneBy({ id });
    if (!tariff) throw new NotFoundException(`Tariff ${id} not found`);
    const blocks = await this.blockRepo.find({
      where: { tariffId: id },
      order: { blockOrder: 'ASC', minLiters: 'ASC' },
    });
    return { ...tariff, blocks };
  }

  async create(dto: CreateTariffDto) {
    const normalizedBlocks = this.normalizeBlocks(dto.blocks);
    const category = dto.customerCategory.trim().toLowerCase();

    const tariff = await this.tariffRepo.save(
      this.tariffRepo.create({
        name: dto.name.trim(),
        customerCategory: category,
        fixedMonthlyChargeEtb: dto.fixedMonthlyChargeEtb ?? 0,
        currency: dto.currency?.trim() || 'ETB',
        effectiveFrom: dto.effectiveFrom.slice(0, 10),
        effectiveTo: dto.effectiveTo ? dto.effectiveTo.slice(0, 10) : null,
        isActive: dto.isActive ?? true,
        version: 1,
        notes: dto.notes ?? null,
      }),
    );

    const blocks = await this.blockRepo.save(
      normalizedBlocks.map((b) =>
        this.blockRepo.create({
          tariffId: tariff.id,
          ...b,
        }),
      ),
    );

    await this.audit?.record({
      actor: 'Admin',
      action: 'TARIFF_CREATED',
      category: 'BILLING',
      targetEntity: tariff.id,
      details: `Created tariff "${tariff.name}" for ${tariff.customerCategory} (fixed ETB ${tariff.fixedMonthlyChargeEtb}, blocks=${blocks.length})`,
      status: 'SUCCESS',
    });

    return { ...tariff, blocks };
  }

  /**
   * Preserves historical tariff records: if pricing/blocks change on a tariff
   * already referenced by bills (or when preserveHistory !== false), archives
   * the previous version and creates a new versioned record.
   */
  async update(id: string, dto: UpdateTariffDto) {
    const existing = await this.findOne(id);
    const pricingChanged =
      dto.fixedMonthlyChargeEtb !== undefined ||
      dto.blocks !== undefined ||
      dto.customerCategory !== undefined;

    const referencedByBills = (await this.billRepo.count({ where: { tariffId: id } })) > 0;
    const shouldVersion =
      dto.preserveHistory !== false && pricingChanged && referencedByBills;

    if (shouldVersion) {
      const todayIso = new Date().toISOString().slice(0, 10);
      await this.tariffRepo.update(id, {
        isActive: false,
        effectiveTo: existing.effectiveTo || todayIso,
      });

      const nextCategory = (dto.customerCategory ?? existing.customerCategory).trim().toLowerCase();
      const nextEffectiveFrom = (dto.effectiveFrom ?? todayIso).slice(0, 10);
      const nextBlocks = dto.blocks
        ? this.normalizeBlocks(dto.blocks)
        : existing.blocks.map((b) => ({
            blockOrder: b.blockOrder,
            minLiters: b.minLiters,
            maxLiters: b.maxLiters,
            ratePerUnitEtb: b.ratePerUnitEtb,
            unitSizeLiters: b.unitSizeLiters,
          }));

      const nextTariff = await this.tariffRepo.save(
        this.tariffRepo.create({
          name: dto.name?.trim() || existing.name,
          customerCategory: nextCategory,
          fixedMonthlyChargeEtb: dto.fixedMonthlyChargeEtb ?? existing.fixedMonthlyChargeEtb,
          currency: existing.currency,
          effectiveFrom: nextEffectiveFrom,
          effectiveTo: dto.effectiveTo !== undefined ? dto.effectiveTo : null,
          isActive: dto.isActive ?? true,
          version: (existing.version || 1) + 1,
          notes: dto.notes ?? existing.notes,
        }),
      );

      const savedBlocks = await this.blockRepo.save(
        nextBlocks.map((b) =>
          this.blockRepo.create({
            tariffId: nextTariff.id,
            ...b,
          }),
        ),
      );
      await this.audit?.record({
        actor: 'Admin',
        action: 'TARIFF_VERSIONED',
        category: 'BILLING',
        targetEntity: nextTariff.id,
        details: `Archived tariff ${id} (v${existing.version}) and created v${nextTariff.version} for ${nextTariff.customerCategory}`,
        status: 'SUCCESS',
      });
      return { ...nextTariff, blocks: savedBlocks };
    }

    const patch: Partial<Tariff> = {};
    if (dto.name !== undefined) patch.name = dto.name.trim();
    if (dto.customerCategory !== undefined) patch.customerCategory = dto.customerCategory.trim().toLowerCase();
    if (dto.fixedMonthlyChargeEtb !== undefined) patch.fixedMonthlyChargeEtb = dto.fixedMonthlyChargeEtb;
    if (dto.effectiveFrom !== undefined) patch.effectiveFrom = dto.effectiveFrom.slice(0, 10);
    if (dto.effectiveTo !== undefined) patch.effectiveTo = dto.effectiveTo ? dto.effectiveTo.slice(0, 10) : null;
    if (dto.isActive !== undefined) patch.isActive = dto.isActive;
    if (dto.notes !== undefined) patch.notes = dto.notes;

    if (Object.keys(patch).length > 0) {
      await this.tariffRepo.update(id, patch);
    }

    if (dto.blocks) {
      const normalized = this.normalizeBlocks(dto.blocks);
      await this.blockRepo.delete({ tariffId: id });
      await this.blockRepo.save(
        normalized.map((b) => this.blockRepo.create({ tariffId: id, ...b })),
      );
    }

    return this.findOne(id);
  }

  async deactivate(id: string) {
    const existing = await this.findOne(id);
    const todayIso = new Date().toISOString().slice(0, 10);
    await this.tariffRepo.update(id, {
      isActive: false,
      effectiveTo: existing.effectiveTo || todayIso,
    });
    return this.findOne(id);
  }

  /**
   * Resolves the tariff effective for `customerCategory` at `asOfDate` (`YYYY-MM-DD`).
   * Looks up exact category match first, then falls back to `residential` / `all`.
   */
  async resolveApplicableTariff(
    customerCategory = 'residential',
    asOfDate = new Date().toISOString().slice(0, 10),
  ): Promise<(Tariff & { blocks: TariffBlock[] }) | null> {
    const targetDay = asOfDate.slice(0, 10);
    const cat = customerCategory.trim().toLowerCase() || 'residential';

    const all = await this.findAll(true);
    const isEffective = (t: Tariff) =>
      t.effectiveFrom.slice(0, 10) <= targetDay &&
      (!t.effectiveTo || t.effectiveTo.slice(0, 10) >= targetDay);

    const pickFrom = (candidates: Array<Tariff & { blocks: TariffBlock[] }>) => {
      const effectiveActive = candidates
        .filter((t) => t.isActive && isEffective(t))
        .sort((a, b) => b.version - a.version || b.effectiveFrom.localeCompare(a.effectiveFrom));
      if (effectiveActive.length > 0) return effectiveActive[0];

      // Historical fallback if generating an older period bill whose tariff was later superseded
      const effectiveHistorical = candidates
        .filter((t) => isEffective(t))
        .sort((a, b) => b.version - a.version || b.effectiveFrom.localeCompare(a.effectiveFrom));
      return effectiveHistorical[0] ?? null;
    };

    const byCategory = pickFrom(all.filter((t) => t.customerCategory.toLowerCase() === cat));
    if (byCategory) return byCategory;

    if (cat !== 'residential') {
      const residential = pickFrom(all.filter((t) => t.customerCategory.toLowerCase() === 'residential'));
      if (residential) return residential;
    }

    return pickFrom(all.filter((t) => t.customerCategory.toLowerCase() === 'all'));
  }

  /**
   * Calculates progressive/block-based + fixed monthly charge deterministically.
   * Falls back to 5 ETB per 100L if no tariff record exists yet.
   */
  calculateCharges(
    tariff: (Tariff & { blocks?: TariffBlock[] }) | null,
    usageLiters: number,
    fallbackRatePer100L = 5,
  ): TariffCalculationResult {
    const usage = Math.max(0, Number(usageLiters) || 0);

    if (!tariff || !tariff.blocks || tariff.blocks.length === 0) {
      const fixedChargeEtb = tariff ? round2(tariff.fixedMonthlyChargeEtb || 0) : 0;
      const consumptionChargeEtb = round2((usage * fallbackRatePer100L) / 100);
      const totalAmountEtb = round2(fixedChargeEtb + consumptionChargeEtb);
      return {
        tariff,
        fixedChargeEtb,
        consumptionChargeEtb,
        totalAmountEtb,
        effectiveRatePer100L: fallbackRatePer100L,
        snapshot: {
          tariffId: tariff?.id ?? null,
          name: tariff?.name ?? 'Default Flat Tariff',
          customerCategory: tariff?.customerCategory ?? 'residential',
          version: tariff?.version ?? 1,
          fixedMonthlyChargeEtb: fixedChargeEtb,
          effectiveFrom: tariff?.effectiveFrom ?? null,
          effectiveTo: tariff?.effectiveTo ?? null,
          blocks: [
            {
              blockOrder: 1,
              minLiters: 0,
              maxLiters: null,
              ratePerUnitEtb: fallbackRatePer100L,
              unitSizeLiters: 100,
              billableLiters: usage,
              subtotalEtb: consumptionChargeEtb,
            },
          ],
        },
      };
    }

    const sortedBlocks = [...tariff.blocks].sort((a, b) => a.minLiters - b.minLiters);
    let consumptionChargeEtb = 0;
    const snapshotBlocks = sortedBlocks.map((b) => {
      const upper = b.maxLiters != null ? b.maxLiters : Infinity;
      const billableLiters = Math.max(0, Math.min(usage, upper) - b.minLiters);
      const unitSize = b.unitSizeLiters > 0 ? b.unitSizeLiters : 100;
      const subtotalEtb = round2((billableLiters / unitSize) * b.ratePerUnitEtb);
      consumptionChargeEtb += subtotalEtb;
      return {
        blockOrder: b.blockOrder,
        minLiters: b.minLiters,
        maxLiters: b.maxLiters ?? null,
        ratePerUnitEtb: b.ratePerUnitEtb,
        unitSizeLiters: unitSize,
        billableLiters: round2(billableLiters),
        subtotalEtb,
      };
    });

    const fixedChargeEtb = round2(tariff.fixedMonthlyChargeEtb || 0);
    consumptionChargeEtb = round2(consumptionChargeEtb);
    const totalAmountEtb = round2(fixedChargeEtb + consumptionChargeEtb);
    const effectiveRatePer100L =
      usage > 0
        ? round2((consumptionChargeEtb / usage) * 100)
        : sortedBlocks[0]?.ratePerUnitEtb ?? fallbackRatePer100L;

    return {
      tariff,
      fixedChargeEtb,
      consumptionChargeEtb,
      totalAmountEtb,
      effectiveRatePer100L,
      snapshot: {
        tariffId: tariff.id,
        name: tariff.name,
        customerCategory: tariff.customerCategory,
        version: tariff.version,
        fixedMonthlyChargeEtb: fixedChargeEtb,
        effectiveFrom: tariff.effectiveFrom,
        effectiveTo: tariff.effectiveTo,
        blocks: snapshotBlocks,
      },
    };
  }
}
