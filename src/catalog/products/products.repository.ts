import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, eq, ilike, or } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../database/pg-errors.js';
import { brand, category, product, type ProductRow } from '../../database/schema.js';
import { toLikePattern } from '../catalog.utils.js';
import type {
  CreateProductData,
  Product,
  ProductListFilters,
  ProductListResult,
  UpdateProductData,
} from './products.types.js';

export interface ProductRepository {
  findMany(filters: ProductListFilters): Promise<ProductListResult>;
  findById(id: string): Promise<Product | null>;
  findBySku(sku: string): Promise<Product | null>;
  categoryExists(id: string): Promise<boolean>;
  brandExists(id: string): Promise<boolean>;
  create(data: CreateProductData): Promise<Product>;
  update(id: string, changes: UpdateProductData): Promise<Product | null>;
  remove(id: string): Promise<boolean>;
}

function toProduct(row: ProductRow): Product {
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    description: row.description,
    categoryId: row.categoryId,
    brandId: row.brandId,
    status: row.status,
    basePrice: row.basePrice,
    cost: row.cost,
    taxRate: row.taxRate,
    unit: row.unit,
    trackLots: row.trackLots,
    trackSerials: row.trackSerials,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class DrizzleProductRepository implements ProductRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async findMany(filters: ProductListFilters): Promise<ProductListResult> {
    const pattern = filters.search ? toLikePattern(filters.search) : undefined;
    const where = and(
      pattern ? or(ilike(product.name, pattern), ilike(product.sku, pattern)) : undefined,
      filters.categoryId ? eq(product.categoryId, filters.categoryId) : undefined,
      filters.brandId ? eq(product.brandId, filters.brandId) : undefined,
      filters.status ? eq(product.status, filters.status) : undefined,
    );

    const rows = await this.db
      .select()
      .from(product)
      .where(where)
      .orderBy(asc(product.name), asc(product.id))
      .limit(filters.limit)
      .offset(filters.offset);
    const [{ value: total }] = await this.db.select({ value: count() }).from(product).where(where);

    return { items: rows.map(toProduct), total };
  }

  async findById(id: string): Promise<Product | null> {
    const [row] = await this.db.select().from(product).where(eq(product.id, id));
    return row ? toProduct(row) : null;
  }

  async findBySku(sku: string): Promise<Product | null> {
    const [row] = await this.db.select().from(product).where(eq(product.sku, sku));
    return row ? toProduct(row) : null;
  }

  async categoryExists(id: string): Promise<boolean> {
    const rows = await this.db.select({ id: category.id }).from(category).where(eq(category.id, id));
    return rows.length > 0;
  }

  async brandExists(id: string): Promise<boolean> {
    const rows = await this.db.select({ id: brand.id }).from(brand).where(eq(brand.id, id));
    return rows.length > 0;
  }

  async create(data: CreateProductData): Promise<Product> {
    try {
      const [row] = await this.db.insert(product).values({ ...data }).returning();
      return toProduct(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un producto con el SKU "${data.sku}"`);
      }
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('La categoría o la marca indicada no existe');
      }
      throw error;
    }
  }

  async update(id: string, changes: UpdateProductData): Promise<Product | null> {
    try {
      const [row] = await this.db
        .update(product)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(product.id, id))
        .returning();
      return row ? toProduct(row) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe un producto con el SKU "${changes.sku}"`);
      }
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('La categoría o la marca indicada no existe');
      }
      throw error;
    }
  }

  async remove(id: string): Promise<boolean> {
    try {
      const rows = await this.db.delete(product).where(eq(product.id, id)).returning({ id: product.id });
      return rows.length > 0;
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ConflictException('No se puede eliminar el producto porque tiene registros asociados');
      }
      throw error;
    }
  }
}
