import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { InventoryItem, InventoryCategory } from './inventory-item.entity';
import {
  InventoryTransaction,
  InventoryTransactionType,
} from './inventory-transaction.entity';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(InventoryItem) private readonly itemRepo: Repository<InventoryItem>,
    @InjectRepository(InventoryTransaction)
    private readonly txRepo: Repository<InventoryTransaction>,
    private readonly dataSource: DataSource,
  ) {}

  listItems() {
    return this.itemRepo.find({ order: { sku: 'ASC' } });
  }

  async getItem(id: string) {
    const item = await this.itemRepo.findOne({ where: { id } });
    if (!item) throw new NotFoundException('Inventory item not found');
    const transactions = await this.txRepo.find({
      where: { itemId: id },
      order: { createdAt: 'DESC' },
      take: 40,
    });
    return {
      ...item,
      isLowStock: item.quantityOnHand <= item.reorderThreshold,
      transactions,
    };
  }

  async getOverview() {
    const items = await this.itemRepo.find();
    const lowStock = items.filter((i) => i.quantityOnHand <= i.reorderThreshold);
    const stockValueEtb = items.reduce(
      (sum, i) => sum + Number(i.quantityOnHand) * Number(i.unitCostEtb || 0),
      0,
    );
    return {
      totalSkus: items.length,
      lowStockCount: lowStock.length,
      stockValueEtb: Math.round(stockValueEtb * 100) / 100,
      lowStock: lowStock.map((i) => ({
        id: i.id,
        sku: i.sku,
        name: i.name,
        quantityOnHand: i.quantityOnHand,
        reorderThreshold: i.reorderThreshold,
        category: i.category,
      })),
    };
  }

  async createItem(body: {
    sku: string;
    name: string;
    category?: InventoryCategory;
    unit?: string;
    quantityOnHand?: number;
    reorderThreshold?: number;
    unitCostEtb?: number;
    locationBin?: string | null;
    notes?: string | null;
  }) {
    if (!body?.sku?.trim()) throw new BadRequestException('sku is required');
    if (!body?.name?.trim()) throw new BadRequestException('name is required');
    const sku = body.sku.trim().toUpperCase();
    const existing = await this.itemRepo.findOne({ where: { sku } });
    if (existing) throw new BadRequestException(`SKU ${sku} already exists`);

    const qty = Math.max(0, Math.floor(Number(body.quantityOnHand ?? 0)));
    const item = await this.itemRepo.save(
      this.itemRepo.create({
        sku,
        name: body.name.trim(),
        category: body.category ?? 'other',
        unit: body.unit?.trim() || 'ea',
        quantityOnHand: qty,
        reorderThreshold: Math.max(0, Math.floor(Number(body.reorderThreshold ?? 5))),
        unitCostEtb: Number(body.unitCostEtb ?? 0),
        locationBin: body.locationBin?.trim() || null,
        notes: body.notes ?? null,
      }),
    );

    if (qty > 0) {
      await this.txRepo.save(
        this.txRepo.create({
          itemId: item.id,
          transactionType: 'restock',
          quantityDelta: qty,
          quantityAfter: qty,
          ticketId: null,
          pumpMaintenanceId: null,
          performedById: null,
          notes: 'Initial stock on create',
        }),
      );
    }
    return item;
  }

  async updateItem(id: string, body: Partial<InventoryItem>) {
    const item = await this.itemRepo.findOne({ where: { id } });
    if (!item) throw new NotFoundException('Inventory item not found');
    if (body.sku != null) item.sku = String(body.sku).trim().toUpperCase();
    if (body.name != null) item.name = String(body.name).trim();
    if (body.category != null) item.category = body.category;
    if (body.unit != null) item.unit = String(body.unit).trim() || 'ea';
    if (body.reorderThreshold != null) {
      item.reorderThreshold = Math.max(0, Math.floor(Number(body.reorderThreshold)));
    }
    if (body.unitCostEtb != null) item.unitCostEtb = Number(body.unitCostEtb);
    if (body.locationBin !== undefined) item.locationBin = body.locationBin?.trim() || null;
    if (body.notes !== undefined) item.notes = body.notes;
    // quantityOnHand must change via transactions only
    return this.itemRepo.save(item);
  }

  async applyTransaction(
    body: {
      itemId: string;
      transactionType: InventoryTransactionType;
      quantity: number;
      ticketId?: string | null;
      pumpMaintenanceId?: string | null;
      notes?: string | null;
    },
    performedById?: string | null,
  ) {
    if (!body?.itemId) throw new BadRequestException('itemId is required');
    if (!body?.transactionType) throw new BadRequestException('transactionType is required');
    const qty = Math.floor(Number(body.quantity));
    if (!Number.isFinite(qty) || qty === 0) {
      throw new BadRequestException('quantity must be a non-zero integer');
    }

    const type = body.transactionType;
    let delta = qty;
    if (type === 'issue_ticket' || type === 'issue_pump') {
      delta = -Math.abs(qty);
      if (type === 'issue_ticket' && !body.ticketId) {
        throw new BadRequestException('ticketId is required for issue_ticket');
      }
      if (type === 'issue_pump' && !body.pumpMaintenanceId) {
        throw new BadRequestException('pumpMaintenanceId is required for issue_pump');
      }
    } else if (type === 'restock' || type === 'return') {
      delta = Math.abs(qty);
    } else if (type === 'adjustment') {
      delta = qty; // signed
    } else {
      throw new BadRequestException('Unsupported transactionType');
    }

    // Prefer a real DB transaction when available; fall back for in-memory tests.
    const runner =
      typeof (this.dataSource as any)?.createQueryRunner === 'function'
        ? this.dataSource.createQueryRunner()
        : null;

    if (runner) {
      await runner.connect();
      await runner.startTransaction();
      try {
        const item = await runner.manager.findOne(InventoryItem, {
          where: { id: body.itemId },
          lock: { mode: 'pessimistic_write' } as any,
        });
        if (!item) throw new NotFoundException('Inventory item not found');

        const nextQty = item.quantityOnHand + delta;
        if (nextQty < 0) {
          throw new BadRequestException(
            `Insufficient stock for ${item.sku}: on hand ${item.quantityOnHand}, requested ${Math.abs(delta)}`,
          );
        }
        item.quantityOnHand = nextQty;
        await runner.manager.save(item);

        const tx = await runner.manager.save(
          runner.manager.create(InventoryTransaction, {
            itemId: item.id,
            transactionType: type,
            quantityDelta: delta,
            quantityAfter: nextQty,
            ticketId: body.ticketId ?? null,
            pumpMaintenanceId: body.pumpMaintenanceId ?? null,
            performedById: performedById ?? null,
            notes: body.notes ?? null,
          }),
        );
        await runner.commitTransaction();
        return {
          item,
          transaction: tx,
          lowStockAlert:
            nextQty <= item.reorderThreshold
              ? {
                  type: 'LOW_STOCK',
                  severity: 'warning',
                  message: `${item.sku} (${item.name}) is at or below reorder threshold (${nextQty} ≤ ${item.reorderThreshold})`,
                }
              : null,
        };
      } catch (err) {
        await runner.rollbackTransaction();
        throw err;
      } finally {
        await runner.release();
      }
    }

    // In-memory / test path
    const item = await this.itemRepo.findOne({ where: { id: body.itemId } });
    if (!item) throw new NotFoundException('Inventory item not found');
    const nextQty = item.quantityOnHand + delta;
    if (nextQty < 0) {
      throw new BadRequestException(
        `Insufficient stock for ${item.sku}: on hand ${item.quantityOnHand}, requested ${Math.abs(delta)}`,
      );
    }
    item.quantityOnHand = nextQty;
    await this.itemRepo.save(item);
    const tx = await this.txRepo.save(
      this.txRepo.create({
        itemId: item.id,
        transactionType: type,
        quantityDelta: delta,
        quantityAfter: nextQty,
        ticketId: body.ticketId ?? null,
        pumpMaintenanceId: body.pumpMaintenanceId ?? null,
        performedById: performedById ?? null,
        notes: body.notes ?? null,
      }),
    );
    return {
      item,
      transaction: tx,
      lowStockAlert:
        nextQty <= item.reorderThreshold
          ? {
              type: 'LOW_STOCK',
              severity: 'warning',
              message: `${item.sku} (${item.name}) is at or below reorder threshold (${nextQty} ≤ ${item.reorderThreshold})`,
            }
          : null,
    };
  }

  listTransactions(itemId?: string) {
    if (itemId) {
      return this.txRepo.find({ where: { itemId }, order: { createdAt: 'DESC' }, take: 100 });
    }
    return this.txRepo.find({ order: { createdAt: 'DESC' }, take: 100 });
  }
}
