import * as crypto from 'crypto';

/**
 * Lightweight in-memory repository compatible with TypeORM Repository methods
 * used in NestJS services (`find`, `findOneBy`, `count`, `countBy`, `create`,
 * `save`, `update`, `delete`, `createQueryBuilder` with `.addSelect`).
 */
export class InMemoryRepository<T extends Record<string, any>> {
  private rows: T[] = [];
  private readonly hiddenFields: string[];
  private readonly defaults: Partial<T>;

  constructor(options?: { hiddenFields?: string[]; defaults?: Partial<T> }) {
    this.hiddenFields = options?.hiddenFields ?? [];
    this.defaults = options?.defaults ?? {};
  }

  private matchesWhere(row: T, where: any): boolean {
    if (!where) return true;
    if (Array.isArray(where)) {
      return where.length === 0 ? true : where.some((w) => this.matchesWhere(row, w));
    }
    for (const [k, v] of Object.entries(where)) {
      if (v && typeof v === 'object' && '@instanceof' in v) {
        const type = (v as any)._type;
        const val = (v as any)._value;
        if (type === 'not') {
          if (row[k] === val) return false;
          continue;
        }
        if (type === 'in') {
          if (!Array.isArray(val) || !val.includes(row[k])) return false;
          continue;
        }
        if (type === 'isNull') {
          if (row[k] !== null && row[k] !== undefined) return false;
          continue;
        }
        if (type === 'between' && Array.isArray(val) && val.length === 2) {
          const rv = row[k] instanceof Date ? row[k].getTime() : new Date(row[k]).getTime();
          const minV = val[0] instanceof Date ? val[0].getTime() : new Date(val[0]).getTime();
          const maxV = val[1] instanceof Date ? val[1].getTime() : new Date(val[1]).getTime();
          if (!(rv >= minV && rv <= maxV)) return false;
          continue;
        }
        if (type === 'moreThanOrEqual') {
          const rv = row[k] instanceof Date ? row[k].getTime() : new Date(row[k]).getTime();
          const minV = val instanceof Date ? val.getTime() : new Date(val).getTime();
          if (!(rv >= minV)) return false;
          continue;
        }
        if (type === 'lessThanOrEqual') {
          const rv = row[k] instanceof Date ? row[k].getTime() : new Date(row[k]).getTime();
          const maxV = val instanceof Date ? val.getTime() : new Date(val).getTime();
          if (!(rv <= maxV)) return false;
          continue;
        }
      }
      if (v === null) {
        if (row[k] !== null && row[k] !== undefined) return false;
      } else if (row[k] !== v) {
        return false;
      }
    }
    return true;
  }

  private project(row: T, includeHidden = false): T {
    const copy: any = { ...row };
    if (!includeHidden) {
      for (const f of this.hiddenFields) {
        delete copy[f];
      }
    }
    return copy as T;
  }

  seed(items: Partial<T>[]) {
    for (const item of items) {
      this.rows.push(this.create(item));
    }
  }

  clear() {
    this.rows = [];
  }

  create(data: Partial<T>): T {
    const now = new Date();
    return {
      ...this.defaults,
      id: data.id || crypto.randomUUID(),
      createdAt: data.createdAt || now,
      updatedAt: data.updatedAt || now,
      ...data,
    } as unknown as T;
  }

  async save(entityOrList: Partial<T> | Partial<T>[]): Promise<any> {
    if (Array.isArray(entityOrList)) {
      return Promise.all(entityOrList.map((e) => this.save(e)));
    }
    const now = new Date();
    const incoming = entityOrList as T;
    const idx = incoming.id ? this.rows.findIndex((r) => r.id === incoming.id) : -1;
    if (idx >= 0) {
      const updated = { ...this.rows[idx], ...incoming, updatedAt: now };
      this.rows[idx] = updated;
      return { ...updated };
    }
    const created = this.create({ ...incoming, createdAt: incoming.createdAt ?? now, updatedAt: now });
    this.rows.push(created);
    return { ...created };
  }

  async find(options?: { where?: any; order?: any; take?: number }): Promise<T[]> {
    let matched = this.rows.filter((r) => this.matchesWhere(r, options?.where));
    if (options?.order) {
      const [[key, dir]] = Object.entries(options.order);
      matched = [...matched].sort((a, b) => {
        const av = a[key] instanceof Date ? a[key].getTime() : a[key];
        const bv = b[key] instanceof Date ? b[key].getTime() : b[key];
        if (av === bv) return 0;
        const cmp = av < bv ? -1 : 1;
        return String(dir).toUpperCase() === 'DESC' ? -cmp : cmp;
      });
    }
    if (typeof options?.take === 'number') {
      matched = matched.slice(0, options.take);
    }
    return matched.map((r) => this.project(r));
  }

  async findOne(options?: { where?: any; order?: any }): Promise<T | null> {
    const res = await this.find({ ...options, take: 1 });
    return res[0] ?? null;
  }

  async findOneBy(where: any): Promise<T | null> {
    const found = this.rows.find((r) => this.matchesWhere(r, where));
    return found ? this.project(found) : null;
  }

  async count(options?: { where?: any }): Promise<number> {
    return this.rows.filter((r) => this.matchesWhere(r, options?.where)).length;
  }

  async countBy(where: any): Promise<number> {
    return this.rows.filter((r) => this.matchesWhere(r, where)).length;
  }

  async update(criteria: any, partial: Partial<T>) {
    const where = typeof criteria === 'string' ? { id: criteria } : criteria;
    const now = new Date();
    for (let i = 0; i < this.rows.length; i++) {
      if (this.matchesWhere(this.rows[i], where)) {
        this.rows[i] = { ...this.rows[i], ...partial, updatedAt: now };
      }
    }
    return { affected: 1 };
  }

  async delete(criteria: any) {
    const where = typeof criteria === 'string' ? { id: criteria } : criteria;
    this.rows = this.rows.filter((r) => !this.matchesWhere(r, where));
    return { affected: 1 };
  }

  createQueryBuilder(_alias: string) {
    const self = this;
    let includeHidden = false;
    const predicates: Array<(row: T) => boolean> = [];

    const addPredicate = (expr: string, params: Record<string, any> = {}) => {
      if (expr.includes('LOWER(') && params?.email !== undefined) {
        predicates.push(
          (r) => String(r.email || '').toLowerCase() === String(params.email).toLowerCase(),
        );
      } else if (expr.includes('.id =') && params?.id !== undefined) {
        predicates.push((r) => r.id === params.id);
      } else {
        const match = expr.match(/(?:\w+\.)?(\w+)\s*=\s*:(\w+)/);
        if (match && params[match[2]] !== undefined) {
          const field = match[1];
          const val = params[match[2]];
          predicates.push((r) => r[field] === val);
        }
      }
    };

    const qb = {
      addSelect(field: string) {
        if (self.hiddenFields.some((h) => field.endsWith(`.${h}`) || field === h)) {
          includeHidden = true;
        }
        return qb;
      },
      where(expr: string, params: Record<string, any> = {}) {
        addPredicate(expr, params);
        return qb;
      },
      andWhere(expr: string, params: Record<string, any> = {}) {
        addPredicate(expr, params);
        return qb;
      },
      async getOne(): Promise<T | null> {
        const found = self.rows.find((r) => predicates.every((fn) => fn(r)));
        return found ? self.project(found, includeHidden) : null;
      },
      async getMany(): Promise<T[]> {
        return self.rows
          .filter((r) => predicates.every((fn) => fn(r)))
          .map((r) => self.project(r, includeHidden));
      },
    };
    return qb;
  }
}
