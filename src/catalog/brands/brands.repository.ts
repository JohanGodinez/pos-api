import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { and, asc, count, eq, ilike, or } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../database/pg-errors.js';
import { brand, product, type BrandRow } from '../../database/schema.js';
import { toLikePattern } from '../catalog.utils.js';
import type { Brand, BrandListFilters, BrandListResult, CreateBrandData, UpdateBrandData } from './brands.types.js';

export interface BrandRepository {
  findMany(filters: BrandListFilters): Promise<BrandListResult>;
  findById(id: string): Promise<Brand | null>;
  findByCode(code: string): Promise<Brand | null>;
  create(data: CreateBrandData): Promise<Brand>;
  update(id: string, changes: UpdateBrandData): Promise<Brand | null>;
  remove(id: string): Promise<boolean>;
  countProducts(id: string): Promise<number>;
}

function toBrand(row: BrandRow): Brand {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class DrizzleBrandRepository implements BrandRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async findMany(filters: BrandListFilters): Promise<BrandListResult> {
    const pattern = filters.search ? toLikePattern(filters.search) : undefined;
    const where = and(
      pattern ? or(ilike(brand.name, pattern), ilike(brand.code, pattern)) : undefined,
      filters.active === undefined ? undefined : eq(brand.active, filters.active),
    );

    const rows = await this.db.select().from(brand).where(where).orderBy(asc(brand.name));
    const [{ value: total }] = await this.db.select({ value: count() }).from(brand).where(where);

    return { items: rows.map(toBrand), total };
  }

  async findById(id: string): Promise<Brand | null> {
    const [row] = await this.db.select().from(brand).where(eq(brand.id, id));
    return row ? toBrand(row) : null;
  }

  async findByCode(code: string): Promise<Brand | null> {
    const [row] = await this.db.select().from(brand).where(eq(brand.code, code));
    return row ? toBrand(row) : null;
  }

  async create(data: CreateBrandData): Promise<Brand> {
    try {
      const [row] = await this.db
        .insert(brand)
        .values({ name: data.name, code: data.code, active: data.active })
        .returning();
      return toBrand(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una marca con el código "${data.code}"`);
      }
      throw error;
    }
  }

  async update(id: string, changes: UpdateBrandData): Promise<Brand | null> {
    try {
      const [row] = await this.db
        .update(brand)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(brand.id, id))
        .returning();
      return row ? toBrand(row) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una marca con el código "${changes.code}"`);
      }
      throw error;
    }
  }

  async remove(id: string): Promise<boolean> {
    try {
      const rows = await this.db.delete(brand).where(eq(brand.id, id)).returning({ id: brand.id });
      return rows.length > 0;
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ConflictException('No se puede eliminar la marca porque tiene productos asociados');
      }
      throw error;
    }
  }

  async countProducts(id: string): Promise<number> {
    const [{ value }] = await this.db.select({ value: count() }).from(product).where(eq(product.brandId, id));
    return value;
  }
}
