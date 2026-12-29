import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, count, eq, ilike, or } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../database/pg-errors.js';
import { category, product, type CategoryRow } from '../../database/schema.js';
import { toLikePattern } from '../catalog.utils.js';
import type {
  Category,
  CategoryListFilters,
  CategoryListResult,
  CreateCategoryData,
  UpdateCategoryData,
} from './categories.types.js';

export interface CategoryRepository {
  findMany(filters: CategoryListFilters): Promise<CategoryListResult>;
  findById(id: string): Promise<Category | null>;
  findByCode(code: string): Promise<Category | null>;
  create(data: CreateCategoryData): Promise<Category>;
  update(id: string, changes: UpdateCategoryData): Promise<Category | null>;
  remove(id: string): Promise<boolean>;
  countProducts(id: string): Promise<number>;
  countChildren(id: string): Promise<number>;
}

function toCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    parentId: row.parentId,
    active: row.active,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class DrizzleCategoryRepository implements CategoryRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async findMany(filters: CategoryListFilters): Promise<CategoryListResult> {
    const pattern = filters.search ? toLikePattern(filters.search) : undefined;
    const where = and(
      pattern ? or(ilike(category.name, pattern), ilike(category.code, pattern)) : undefined,
      filters.active === undefined ? undefined : eq(category.active, filters.active),
    );

    const rows = await this.db.select().from(category).where(where).orderBy(asc(category.name));
    const [{ value: total }] = await this.db.select({ value: count() }).from(category).where(where);

    return { items: rows.map(toCategory), total };
  }

  async findById(id: string): Promise<Category | null> {
    const [row] = await this.db.select().from(category).where(eq(category.id, id));
    return row ? toCategory(row) : null;
  }

  async findByCode(code: string): Promise<Category | null> {
    const [row] = await this.db.select().from(category).where(eq(category.code, code));
    return row ? toCategory(row) : null;
  }

  async create(data: CreateCategoryData): Promise<Category> {
    try {
      const [row] = await this.db
        .insert(category)
        .values({ name: data.name, code: data.code, parentId: data.parentId, active: data.active })
        .returning();
      return toCategory(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una categoría con el código "${data.code}"`);
      }
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('La categoría padre no existe');
      }
      throw error;
    }
  }

  async update(id: string, changes: UpdateCategoryData): Promise<Category | null> {
    try {
      const [row] = await this.db
        .update(category)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(category.id, id))
        .returning();
      return row ? toCategory(row) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una categoría con el código "${changes.code}"`);
      }
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('La categoría padre no existe');
      }
      throw error;
    }
  }

  async remove(id: string): Promise<boolean> {
    try {
      const rows = await this.db.delete(category).where(eq(category.id, id)).returning({ id: category.id });
      return rows.length > 0;
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        throw new ConflictException('No se puede eliminar la categoría porque tiene registros asociados');
      }
      throw error;
    }
  }

  async countProducts(id: string): Promise<number> {
    const [{ value }] = await this.db.select({ value: count() }).from(product).where(eq(product.categoryId, id));
    return value;
  }

  async countChildren(id: string): Promise<number> {
    const [{ value }] = await this.db.select({ value: count() }).from(category).where(eq(category.parentId, id));
    return value;
  }
}
