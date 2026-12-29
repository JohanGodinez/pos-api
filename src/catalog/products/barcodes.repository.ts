import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, asc, eq } from 'drizzle-orm';
import { DRIZZLE, type DrizzleDatabase } from '../../database/database.module.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../database/pg-errors.js';
import { barcode, type BarcodeRow } from '../../database/schema.js';
import type { Barcode, CreateBarcodeData } from './products.types.js';

export interface BarcodeRepository {
  findById(id: string): Promise<Barcode | null>;
  findByProductId(productId: string): Promise<Barcode[]>;
  findByCode(code: string): Promise<Barcode | null>;
  create(data: CreateBarcodeData): Promise<Barcode>;
  remove(id: string): Promise<boolean>;
  /** Desmarca como principal todos los códigos del producto. */
  unsetPrimary(productId: string): Promise<void>;
  /** Marca como principal el código más antiguo del producto; null si no queda ninguno. */
  promoteOldest(productId: string): Promise<Barcode | null>;
  /** Ejecuta `work` con un repositorio ligado a una transacción. */
  transaction<T>(work: (repository: BarcodeRepository) => Promise<T>): Promise<T>;
}

function toBarcode(row: BarcodeRow): Barcode {
  return {
    id: row.id,
    productId: row.productId,
    variantId: row.variantId,
    code: row.code,
    isPrimary: row.isPrimary,
  };
}

@Injectable()
export class DrizzleBarcodeRepository implements BarcodeRepository {
  constructor(@Inject(DRIZZLE) private readonly db: DrizzleDatabase) {}

  async findById(id: string): Promise<Barcode | null> {
    const [row] = await this.db.select().from(barcode).where(eq(barcode.id, id));
    return row ? toBarcode(row) : null;
  }

  async findByProductId(productId: string): Promise<Barcode[]> {
    const rows = await this.db
      .select()
      .from(barcode)
      .where(eq(barcode.productId, productId))
      .orderBy(asc(barcode.code), asc(barcode.id));
    return rows.map(toBarcode);
  }

  async findByCode(code: string): Promise<Barcode | null> {
    const [row] = await this.db.select().from(barcode).where(eq(barcode.code, code));
    return row ? toBarcode(row) : null;
  }

  async create(data: CreateBarcodeData): Promise<Barcode> {
    try {
      const [row] = await this.db.insert(barcode).values({ ...data }).returning();
      return toBarcode(row);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException(
          `Ya existe un código de barras "${data.code}" o el producto ya tiene un código principal`,
        );
      }
      if (isForeignKeyViolation(error)) {
        throw new NotFoundException('El producto o la variante del código de barras no existe');
      }
      throw error;
    }
  }

  async remove(id: string): Promise<boolean> {
    const rows = await this.db.delete(barcode).where(eq(barcode.id, id)).returning({ id: barcode.id });
    return rows.length > 0;
  }

  async unsetPrimary(productId: string): Promise<void> {
    await this.db
      .update(barcode)
      .set({ isPrimary: false, updatedAt: new Date() })
      .where(and(eq(barcode.productId, productId), eq(barcode.isPrimary, true)));
  }

  async promoteOldest(productId: string): Promise<Barcode | null> {
    const [oldest] = await this.db
      .select()
      .from(barcode)
      .where(eq(barcode.productId, productId))
      .orderBy(asc(barcode.createdAt), asc(barcode.id))
      .limit(1);
    if (!oldest) {
      return null;
    }

    try {
      const [row] = await this.db
        .update(barcode)
        .set({ isPrimary: true, updatedAt: new Date() })
        .where(eq(barcode.id, oldest.id))
        .returning();
      return row ? toBarcode(row) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('El producto ya tiene un código de barras principal');
      }
      throw error;
    }
  }

  async transaction<T>(work: (repository: BarcodeRepository) => Promise<T>): Promise<T> {
    // La transacción de Drizzle expone el mismo constructor de consultas que la
    // base, pero su tipo no es el de `NodePgDatabase`.
    return this.db.transaction(async (tx) =>
      work(new DrizzleBarcodeRepository(tx as unknown as DrizzleDatabase)),
    );
  }
}
