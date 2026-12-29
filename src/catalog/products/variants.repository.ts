import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../database/pg-errors.js';
import { productVariant, type ProductVariantRow } from '../../database/schema.js';
import type { CreateVariantData, UpdateVariantData, Variant } from './products.types.js';

export interface VariantRepository {
  findById(id: string): Promise<Variant | null>;
  findByProductId(productId: string): Promise<Variant[]>;
  findBySku(sku: string): Promise<Variant | null>;
  create(data: CreateVariantData): Promise<Variant>;
  update(id: string, changes: UpdateVariantData): Promise<Variant | null>;
  remove(id: string): Promise<boolean>;
}

function toVariant(row: ProductVariantRow): Variant {
  return {
    id: row.id,
    productId: row.productId,
    sku: row.sku,
    name: row.name,
    attributes: row.attributes ?? {},
    price: row.price,
    cost: row.cost,
    active: row.active,
  };
}

@Injectable()
export class DrizzleVariantRepository implements VariantRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async findById(id: string): Promise<Variant | null> {
    const [row] = await this.db.select().from(productVariant).where(eq(productVariant.id, id));
    return row ? toVariant(row) : null;
  }

  async findByProductId(productId: string): Promise<Variant[]> {
    const rows = await this.db
      .select()
      .from(productVariant)
      .where(eq(productVariant.productId, productId))
      .orderBy(asc(productVariant.name), asc(productVariant.id));
    return rows.map(toVariant);
  }

  async findBySku(sku: string): Promise<Variant | null> {
    const [row] = await this.db.select().from(productVariant).where(eq(productVariant.sku, sku));
    return row ? toVariant(row) : null;
  }

  async create(data: CreateVariantData): Promise<Variant> {
    try {
      const [row] = await this.db.insert(productVariant).values({ ...data }).returning();
      return toVariant(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una variante con el SKU "${data.sku}"`);
      }
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('El producto de la variante no existe');
      }
      throw error;
    }
  }

  async update(id: string, changes: UpdateVariantData): Promise<Variant | null> {
    try {
      const [row] = await this.db
        .update(productVariant)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(productVariant.id, id))
        .returning();
      return row ? toVariant(row) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una variante con el SKU "${changes.sku}"`);
      }
      throw error;
    }
  }

  async remove(id: string): Promise<boolean> {
    const rows = await this.db
      .delete(productVariant)
      .where(eq(productVariant.id, id))
      .returning({ id: productVariant.id });
    return rows.length > 0;
  }
}
