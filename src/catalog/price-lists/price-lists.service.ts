import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { asc, eq, inArray, sql } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../../database/database.module.js';
import { isUniqueViolation } from '../../database/pg-errors.js';
import {
  priceList,
  priceListItem,
  productVariant,
  type PriceListItemRow,
  type PriceListRow,
} from '../../database/schema.js';
import type {
  CreatePriceList,
  ListPriceListsQuery,
  ReplacePriceListItems,
  UpdatePriceList,
} from './price-lists.schema.js';
import type {
  PriceListDetailDto,
  PriceListDto,
  PriceListItemDto,
} from './price-lists.types.js';

function toItemDto(row: PriceListItemRow): PriceListItemDto {
  return {
    id: row.id,
    priceListId: row.priceListId,
    variantId: row.variantId,
    price: row.price,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toDto(row: PriceListRow, itemsCount: number): PriceListDto {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description,
    active: row.active,
    itemsCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

@Injectable()
export class PriceListsService {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async list(query: ListPriceListsQuery = {}): Promise<PriceListDto[]> {
    const rows = await this.db
      .select()
      .from(priceList)
      .where(query.active === undefined ? undefined : eq(priceList.active, query.active))
      .orderBy(asc(priceList.name), asc(priceList.id));

    if (rows.length === 0) return [];

    const counts = await this.db
      .select({
        priceListId: priceListItem.priceListId,
        count: sql<number>`count(*)::int`,
      })
      .from(priceListItem)
      .where(
        inArray(
          priceListItem.priceListId,
          rows.map((r) => r.id),
        ),
      )
      .groupBy(priceListItem.priceListId);

    const countMap = new Map(counts.map((c) => [c.priceListId, Number(c.count)]));
    return rows.map((row) => toDto(row, countMap.get(row.id) ?? 0));
  }

  async findOne(id: string): Promise<PriceListDetailDto> {
    const [row] = await this.db.select().from(priceList).where(eq(priceList.id, id));
    if (!row) {
      throw new NotFoundException('La lista de precios indicada no existe');
    }
    const items = await this.db
      .select()
      .from(priceListItem)
      .where(eq(priceListItem.priceListId, id))
      .orderBy(asc(priceListItem.variantId));

    return {
      ...toDto(row, items.length),
      items: items.map(toItemDto),
    };
  }

  async create(input: CreatePriceList): Promise<PriceListDto> {
    const code = input.code.trim().toUpperCase();
    try {
      const [created] = await this.db
        .insert(priceList)
        .values({
          code,
          name: input.name.trim(),
          description: input.description ?? null,
          active: input.active ?? true,
        })
        .returning();
      return toDto(created, 0);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una lista de precios con el código "${code}"`);
      }
      throw error;
    }
  }

  async update(id: string, input: UpdatePriceList): Promise<PriceListDto> {
    const patch: Partial<typeof priceList.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.code !== undefined) patch.code = input.code.trim().toUpperCase();
    if (input.name !== undefined) patch.name = input.name.trim();
    if (input.description !== undefined) patch.description = input.description;
    if (input.active !== undefined) patch.active = input.active;

    try {
      const [updated] = await this.db
        .update(priceList)
        .set(patch)
        .where(eq(priceList.id, id))
        .returning();

      if (!updated) {
        throw new NotFoundException('La lista de precios indicada no existe');
      }

      const [{ count }] = await this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(priceListItem)
        .where(eq(priceListItem.priceListId, id));

      return toDto(updated, Number(count ?? 0));
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(`Ya existe una lista de precios con el código "${patch.code}"`);
      }
      throw error;
    }
  }

  async remove(id: string): Promise<void> {
    const [deleted] = await this.db
      .delete(priceList)
      .where(eq(priceList.id, id))
      .returning({ id: priceList.id });

    if (!deleted) {
      throw new NotFoundException('La lista de precios indicada no existe');
    }
  }

  async replaceItems(id: string, input: ReplacePriceListItems): Promise<PriceListDetailDto> {
    return this.db.transaction(async (tx) => {
      const [existing] = await tx.select().from(priceList).where(eq(priceList.id, id));
      if (!existing) {
        throw new NotFoundException('La lista de precios indicada no existe');
      }

      const uniqueByVariant = new Map<string, string>();
      for (const item of input.items) {
        uniqueByVariant.set(item.variantId, new Decimal(item.price).toFixed(2));
      }

      const variantIds = [...uniqueByVariant.keys()];
      if (variantIds.length > 0) {
        const foundVariants = await tx
          .select({ id: productVariant.id })
          .from(productVariant)
          .where(inArray(productVariant.id, variantIds));

        if (foundVariants.length !== variantIds.length) {
          throw new NotFoundException('Una o más variantes indicadas no existen');
        }
      }

      await tx.delete(priceListItem).where(eq(priceListItem.priceListId, id));

      let inserted: PriceListItemRow[] = [];
      if (variantIds.length > 0) {
        inserted = await tx
          .insert(priceListItem)
          .values(
            variantIds.map((variantId) => ({
              priceListId: id,
              variantId,
              price: uniqueByVariant.get(variantId)!,
            })),
          )
          .returning();
      }

      const [touched] = await tx
        .update(priceList)
        .set({ updatedAt: new Date() })
        .where(eq(priceList.id, id))
        .returning();

      return {
        ...toDto(touched, inserted.length),
        items: inserted.map(toItemDto),
      };
    });
  }
}
