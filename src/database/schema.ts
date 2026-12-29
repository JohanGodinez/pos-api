import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  check,
  index,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export type ProductStatus = 'active' | 'draft' | 'archived';
export type StockMovementType = 'in' | 'out' | 'adjustment';
export type StockTransferStatus = 'in_transit' | 'received' | 'cancelled';
export type StockCountType = 'full' | 'cycle';
export type StockCountStatus = 'open' | 'closed' | 'cancelled';
export type StockSerialStatus = 'available' | 'sold' | 'adjusted_out';
export type SaleStatus = 'completed' | 'pending_review' | 'voided';
export type PaymentMethod = 'cash' | 'card' | 'transfer' | 'credit';
export type CustomerCreditMovementType = 'charge' | 'payment' | 'void_refund';
export type PurchaseOrderStatus = 'ordered' | 'partial' | 'received' | 'cancelled';
export type CashSessionStatus = 'open' | 'closed';
export type CashMovementType = 'in' | 'out';

export const category = pgTable(
  'category',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    parentId: uuid('parent_id').references((): AnyPgColumn => category.id, {
      onDelete: 'restrict',
    }),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('category_code_unique').on(t.code)],
);

export const brand = pgTable(
  'brand',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    code: text('code').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('brand_code_unique').on(t.code)],
);

export const product = pgTable(
  'product',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    categoryId: uuid('category_id').references(() => category.id, { onDelete: 'restrict' }),
    brandId: uuid('brand_id').references(() => brand.id, { onDelete: 'restrict' }),
    status: text('status').$type<ProductStatus>().notNull().default('draft'),
    // Importes: siempre NUMERIC y siempre cadenas en el código.
    basePrice: numeric('base_price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cost: numeric('cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    unit: text('unit').notNull().default('UND'),
    trackLots: boolean('track_lots').notNull().default(false),
    trackSerials: boolean('track_serials').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('product_sku_unique').on(t.sku),
    index('product_category_id_idx').on(t.categoryId),
    index('product_brand_id_idx').on(t.brandId),
  ],
);

export const productVariant = pgTable(
  'product_variant',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    attributes: jsonb('attributes').$type<Record<string, string>>().notNull().default({}),
    price: numeric('price', { precision: 12, scale: 2 }).notNull().default('0.00'),
    cost: numeric('cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('product_variant_sku_unique').on(t.sku), index('product_variant_product_id_idx').on(t.productId)],
);

export const barcode = pgTable(
  'barcode',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id').references(() => productVariant.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    isPrimary: boolean('is_primary').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('barcode_code_unique').on(t.code),
    index('barcode_product_id_idx').on(t.productId),
    // Un solo código principal por producto (índice único parcial).
    uniqueIndex('barcode_primary_unique')
      .on(t.productId)
      .where(sql`${t.isPrimary} = true`),
  ],
);

export const warehouse = pgTable(
  'warehouse',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('warehouse_code_unique').on(t.code)],
);

/**
 * Kardex: los movimientos son inmutables (un error se corrige con un movimiento
 * inverso, nunca con UPDATE ni DELETE). Un trigger de PostgreSQL lo garantiza.
 * `quantity` es con signo: negativa en las salidas, de modo que la suma del
 * kardex de una variante y almacén coincide siempre con `stock_balance`.
 */
export const stockMovement = pgTable(
  'stock_movement',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    type: text('type').$type<StockMovementType>().notNull(),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
    balanceAfter: numeric('balance_after', { precision: 12, scale: 3 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }),
    reason: text('reason'),
    // Origen del movimiento (venta, compra, ajuste...): referencia polimórfica.
    referenceType: text('reference_type'),
    referenceId: uuid('reference_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_movement_variant_warehouse_idx').on(t.variantId, t.warehouseId),
    index('stock_movement_reference_idx').on(t.referenceType, t.referenceId),
    check('stock_movement_quantity_not_zero', sql`quantity <> 0`),
    check(
      'stock_movement_sign_matches_type',
      sql`(type = 'in' AND quantity > 0) OR (type = 'out' AND quantity < 0) OR (type = 'adjustment' AND quantity <> 0)`,
    ),
  ],
);

/**
 * Saldo derivado del kardex: se actualiza en la misma transacción que el
 * movimiento y solo lo escribe el módulo de inventario.
 *
 * No lleva CHECK de cantidad no negativa a propósito: en modo sin conexión la
 * caja acepta la venta con saldo negativo temporal y la marca para revisión.
 * En modo online el rechazo por falta de stock lo aplica el módulo de inventario
 * al bloquear la fila con SELECT ... FOR UPDATE.
 */
export const stockBalance = pgTable(
  'stock_balance',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull().default('0.000'),
    minStock: numeric('min_stock', { precision: 12, scale: 3 }).notNull().default('0.000'),
    averageCost: numeric('average_cost', { precision: 12, scale: 2 }).notNull().default('0.00'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_balance_variant_warehouse_unique').on(t.variantId, t.warehouseId),
    check('stock_balance_min_stock_non_negative', sql`min_stock >= 0`),
    check('stock_balance_average_cost_non_negative', sql`average_cost >= 0`),
  ],
);

/**
 * Transferencia de mercancía entre dos almacenes con estado en tránsito.
 * Al despachar se descuenta del almacén origen (`transfer_out`), al recibir se
 * ingresa en el destino (`transfer_in`) y al cancelar se revierte en el origen
 * (`transfer_cancel`).
 */
export const stockTransfer = pgTable(
  'stock_transfer',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    fromWarehouseId: uuid('from_warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    toWarehouseId: uuid('to_warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    status: text('status').$type<StockTransferStatus>().notNull().default('in_transit'),
    notes: text('notes'),
    cancelReason: text('cancel_reason'),
    dispatchedAt: timestamp('dispatched_at', { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_transfer_from_warehouse_idx').on(t.fromWarehouseId),
    index('stock_transfer_to_warehouse_idx').on(t.toWarehouseId),
    index('stock_transfer_status_idx').on(t.status),
    check('stock_transfer_distinct_warehouses', sql`from_warehouse_id <> to_warehouse_id`),
    check('stock_transfer_status_valid', sql`status IN ('in_transit', 'received', 'cancelled')`),
  ],
);

export const stockTransferLine = pgTable(
  'stock_transfer_line',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    transferId: uuid('transfer_id')
      .notNull()
      .references(() => stockTransfer.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex('stock_transfer_line_transfer_variant_unique').on(t.transferId, t.variantId),
    check('stock_transfer_line_quantity_positive', sql`quantity > 0`),
  ],
);

/**
 * Sesión de conteo físico (total o cíclico) en un almacén. Al cerrar se
 * comparan las cantidades contadas contra el saldo actual y se generan los
 * ajustes correspondientes en el kardex (`reference_type = 'stock_count'`).
 */
export const stockCount = pgTable(
  'stock_count',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    type: text('type').$type<StockCountType>().notNull(),
    status: text('status').$type<StockCountStatus>().notNull().default('open'),
    notes: text('notes'),
    cancelReason: text('cancel_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('stock_count_warehouse_idx').on(t.warehouseId),
    index('stock_count_status_idx').on(t.status),
    check('stock_count_type_valid', sql`type IN ('full', 'cycle')`),
    check('stock_count_status_valid', sql`status IN ('open', 'closed', 'cancelled')`),
  ],
);

export const stockCountLine = pgTable(
  'stock_count_line',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    countId: uuid('count_id')
      .notNull()
      .references(() => stockCount.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    expectedQuantity: numeric('expected_quantity', { precision: 12, scale: 3 }).notNull().default('0.000'),
    countedQuantity: numeric('counted_quantity', { precision: 12, scale: 3 }),
    difference: numeric('difference', { precision: 12, scale: 3 }),
  },
  (t) => [
    uniqueIndex('stock_count_line_count_variant_unique').on(t.countId, t.variantId),
    check('stock_count_line_counted_non_negative', sql`counted_quantity IS NULL OR counted_quantity >= 0`),
  ],
);

/**
 * Existencias por lote y fecha de vencimiento para productos con `track_lots = true`.
 * Las salidas sin lote explícito consumen en orden FEFO (`expires_at ASC NULLS LAST`).
 */
export const stockLot = pgTable(
  'stock_lot',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    lotNumber: text('lot_number').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull().default('0.000'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_lot_variant_warehouse_number_unique').on(t.variantId, t.warehouseId, t.lotNumber),
    index('stock_lot_fefo_idx').on(t.variantId, t.warehouseId, t.expiresAt),
    check('stock_lot_quantity_non_negative', sql`quantity >= 0`),
  ],
);

/**
 * Números de serie individuales para productos con `track_serials = true`.
 */
export const stockSerial = pgTable(
  'stock_serial',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    serialNumber: text('serial_number').notNull(),
    status: text('status').$type<StockSerialStatus>().notNull().default('available'),
    lotId: uuid('lot_id').references(() => stockLot.id, { onDelete: 'set null' }),
    lastMovementId: uuid('last_movement_id').references(() => stockMovement.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('stock_serial_variant_number_unique').on(t.variantId, t.serialNumber),
    index('stock_serial_warehouse_status_idx').on(t.variantId, t.warehouseId, t.status),
    check('stock_serial_status_valid', sql`status IN ('available', 'sold', 'adjusted_out')`),
  ],
);

export const cashSession = pgTable(
  'cash_session',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    status: text('status').$type<CashSessionStatus>().notNull().default('open'),
    openingAmount: numeric('opening_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    closingAmount: numeric('closing_amount', { precision: 12, scale: 2 }),
    notes: text('notes'),
    openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow(),
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (t) => [index('cash_session_warehouse_id_idx').on(t.warehouseId)],
);

export const priceList = pgTable(
  'price_list',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    description: text('description'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('price_list_code_unique').on(t.code)],
);

export const priceListItem = pgTable(
  'price_list_item',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    priceListId: uuid('price_list_id')
      .notNull()
      .references(() => priceList.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'cascade' }),
    price: numeric('price', { precision: 12, scale: 2 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('price_list_item_list_variant_unique').on(t.priceListId, t.variantId),
    index('price_list_item_variant_idx').on(t.variantId),
    check('price_list_item_price_non_negative', sql`price >= 0`),
  ],
);

export const customer = pgTable(
  'customer',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    taxId: text('tax_id'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    priceListId: uuid('price_list_id').references(() => priceList.id, { onDelete: 'set null' }),
    creditLimit: numeric('credit_limit', { precision: 12, scale: 2 }).notNull().default('0.00'),
    creditBalance: numeric('credit_balance', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('customer_code_unique').on(t.code),
    index('customer_price_list_idx').on(t.priceListId),
    check('customer_credit_limit_non_negative', sql`credit_limit >= 0`),
    check('customer_credit_balance_non_negative', sql`credit_balance >= 0`),
  ],
);

/**
 * `client_uuid` lo genera la caja: identifica la venta entre reintentos y
 * evita duplicados cuando la misma operación llega dos veces.
 */
export const sale = pgTable(
  'sale',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    clientUuid: uuid('client_uuid').notNull(),
    cashSessionId: uuid('cash_session_id')
      .notNull()
      .references(() => cashSession.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').references(() => customer.id, { onDelete: 'restrict' }),
    status: text('status').$type<SaleStatus>().notNull().default('completed'),
    // Venta aceptada sin stock suficiente (modo sin conexión): pendiente de revisión.
    needsReview: boolean('needs_review').notNull().default(false),
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull(),
    discountTotal: numeric('discount_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxTotal: numeric('tax_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    total: numeric('total', { precision: 12, scale: 2 }).notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('sale_client_uuid_unique').on(t.clientUuid),
    index('sale_cash_session_id_idx').on(t.cashSessionId),
    index('sale_customer_id_idx').on(t.customerId),
  ],
);

export const saleLine = pgTable(
  'sale_line',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sale.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 12, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    taxAmount: numeric('tax_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
  },
  (t) => [index('sale_line_sale_id_idx').on(t.saleId), index('sale_line_variant_id_idx').on(t.variantId)],
);

export const payment = pgTable(
  'payment',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sale.id, { onDelete: 'cascade' }),
    method: text('method').$type<PaymentMethod>().notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    tendered: numeric('tendered', { precision: 12, scale: 2 }),
    changeAmount: numeric('change_amount', { precision: 12, scale: 2 }),
    reference: text('reference'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('payment_sale_id_idx').on(t.saleId)],
);

/**
 * Devolución parcial o total de una venta: reingresa existencias al inventario
 * (`reference_type = 'return'`) y registra el reembolso en caja o crédito.
 */
export const saleReturn = pgTable(
  'sale_return',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    saleId: uuid('sale_id')
      .notNull()
      .references(() => sale.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    cashSessionId: uuid('cash_session_id').references(() => cashSession.id, { onDelete: 'restrict' }),
    refundMethod: text('refund_method').$type<PaymentMethod>().notNull(),
    total: numeric('total', { precision: 12, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('sale_return_sale_id_idx').on(t.saleId),
    check('sale_return_total_positive', sql`total > 0`),
  ],
);

export const saleReturnLine = pgTable(
  'sale_return_line',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    returnId: uuid('return_id')
      .notNull()
      .references(() => saleReturn.id, { onDelete: 'cascade' }),
    saleLineId: uuid('sale_line_id')
      .notNull()
      .references(() => saleLine.id, { onDelete: 'restrict' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    quantity: numeric('quantity', { precision: 12, scale: 3 }).notNull(),
    refundAmount: numeric('refund_amount', { precision: 12, scale: 2 }).notNull(),
  },
  (t) => [
    index('sale_return_line_return_id_idx').on(t.returnId),
    index('sale_return_line_sale_line_id_idx').on(t.saleLineId),
    check('sale_return_line_quantity_positive', sql`quantity > 0`),
    check('sale_return_line_refund_non_negative', sql`refund_amount >= 0`),
  ],
);

export const cashMovement = pgTable(
  'cash_movement',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    cashSessionId: uuid('cash_session_id')
      .notNull()
      .references(() => cashSession.id, { onDelete: 'restrict' }),
    type: text('type').$type<CashMovementType>().notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    reason: text('reason').notNull(),
    saleId: uuid('sale_id').references(() => sale.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('cash_movement_cash_session_id_idx').on(t.cashSessionId),
    check('cash_movement_amount_positive', sql`amount > 0`),
  ],
);

/**
 * Libro auxiliar de cuentas por cobrar por cliente: cargos por ventas a crédito,
 * abonos recibidos y reversas por anulación de ventas.
 */
export const customerCreditMovement = pgTable(
  'customer_credit_movement',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customer.id, { onDelete: 'restrict' }),
    type: text('type').$type<CustomerCreditMovementType>().notNull(),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    balanceAfter: numeric('balance_after', { precision: 12, scale: 2 }).notNull(),
    paymentMethod: text('payment_method').$type<'cash' | 'card' | 'transfer'>(),
    saleId: uuid('sale_id').references(() => sale.id, { onDelete: 'restrict' }),
    cashSessionId: uuid('cash_session_id').references(() => cashSession.id, { onDelete: 'restrict' }),
    reference: text('reference'),
    reason: text('reason').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('customer_credit_movement_customer_idx').on(t.customerId, t.createdAt),
    index('customer_credit_movement_sale_idx').on(t.saleId),
    check('customer_credit_movement_amount_positive', sql`amount > 0`),
    check('customer_credit_movement_balance_non_negative', sql`balance_after >= 0`),
    check(
      'customer_credit_movement_type_valid',
      sql`type IN ('charge', 'payment', 'void_refund')`,
    ),
  ],
);

export const supplier = pgTable(
  'supplier',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    taxId: text('tax_id'),
    email: text('email'),
    phone: text('phone'),
    address: text('address'),
    notes: text('notes'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('supplier_code_unique').on(t.code)],
);

export const purchaseOrder = pgTable(
  'purchase_order',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    supplierId: uuid('supplier_id')
      .notNull()
      .references(() => supplier.id, { onDelete: 'restrict' }),
    warehouseId: uuid('warehouse_id')
      .notNull()
      .references(() => warehouse.id, { onDelete: 'restrict' }),
    status: text('status').$type<PurchaseOrderStatus>().notNull().default('ordered'),
    subtotal: numeric('subtotal', { precision: 12, scale: 2 }).notNull().default('0.00'),
    taxTotal: numeric('tax_total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    total: numeric('total', { precision: 12, scale: 2 }).notNull().default('0.00'),
    notes: text('notes'),
    cancelReason: text('cancel_reason'),
    orderedAt: timestamp('ordered_at', { withTimezone: true }).notNull().defaultNow(),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('purchase_order_supplier_idx').on(t.supplierId),
    index('purchase_order_warehouse_idx').on(t.warehouseId),
    index('purchase_order_status_idx').on(t.status),
    check('purchase_order_status_valid', sql`status IN ('ordered', 'partial', 'received', 'cancelled')`),
  ],
);

export const purchaseOrderLine = pgTable(
  'purchase_order_line',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => purchaseOrder.id, { onDelete: 'cascade' }),
    variantId: uuid('variant_id')
      .notNull()
      .references(() => productVariant.id, { onDelete: 'restrict' }),
    orderedQuantity: numeric('ordered_quantity', { precision: 12, scale: 3 }).notNull(),
    receivedQuantity: numeric('received_quantity', { precision: 12, scale: 3 }).notNull().default('0.000'),
    unitCost: numeric('unit_cost', { precision: 12, scale: 2 }).notNull(),
    taxRate: numeric('tax_rate', { precision: 5, scale: 2 }).notNull().default('0.00'),
    lineTotal: numeric('line_total', { precision: 12, scale: 2 }).notNull(),
  },
  (t) => [
    uniqueIndex('purchase_order_line_order_variant_unique').on(t.orderId, t.variantId),
    check('purchase_order_line_ordered_positive', sql`ordered_quantity > 0`),
    check('purchase_order_line_received_non_negative', sql`received_quantity >= 0`),
    check('purchase_order_line_received_lte_ordered', sql`received_quantity <= ordered_quantity`),
    check('purchase_order_line_unit_cost_non_negative', sql`unit_cost >= 0`),
  ],
);

export type CategoryRow = typeof category.$inferSelect;
export type BrandRow = typeof brand.$inferSelect;
export type ProductRow = typeof product.$inferSelect;
export type ProductVariantRow = typeof productVariant.$inferSelect;
export type BarcodeRow = typeof barcode.$inferSelect;
export type WarehouseRow = typeof warehouse.$inferSelect;
export type StockMovementRow = typeof stockMovement.$inferSelect;
export type StockBalanceRow = typeof stockBalance.$inferSelect;
export type StockTransferRow = typeof stockTransfer.$inferSelect;
export type StockTransferLineRow = typeof stockTransferLine.$inferSelect;
export type StockCountRow = typeof stockCount.$inferSelect;
export type StockCountLineRow = typeof stockCountLine.$inferSelect;
export type StockLotRow = typeof stockLot.$inferSelect;
export type StockSerialRow = typeof stockSerial.$inferSelect;
export type CashSessionRow = typeof cashSession.$inferSelect;
export type CustomerRow = typeof customer.$inferSelect;
export type CustomerCreditMovementRow = typeof customerCreditMovement.$inferSelect;
export type SupplierRow = typeof supplier.$inferSelect;
export type PurchaseOrderRow = typeof purchaseOrder.$inferSelect;
export type PurchaseOrderLineRow = typeof purchaseOrderLine.$inferSelect;
export type SaleRow = typeof sale.$inferSelect;
export type SaleLineRow = typeof saleLine.$inferSelect;
export type PaymentRow = typeof payment.$inferSelect;
export type SaleReturnRow = typeof saleReturn.$inferSelect;
export type SaleReturnLineRow = typeof saleReturnLine.$inferSelect;
export type CashMovementRow = typeof cashMovement.$inferSelect;

export const userRoleValues = ['admin', 'supervisor', 'cajero', 'bodeguero'] as const;
export type UserRole = (typeof userRoleValues)[number];

export const userRoleEnum = pgEnum('user_role_enum', userRoleValues);

/**
 * Cuenta de acceso. `password_hash` guarda siempre el hash scrypt de
 * `PasswordHasher` (nunca la contraseña en claro) y `activo` permite dar de
 * baja a un usuario sin borrar su historial.
 */
export const user = pgTable(
  'user',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    activo: boolean('activo').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('user_email_unique').on(t.email)],
);

/** Roles de un usuario: se leen de la base en cada petición, nunca del token. */
export const userRole = pgTable(
  'user_role',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: userRoleEnum('role').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.role] })],
);

/** Permisos granulares asignados a cada rol: se leen de la base en cada petición. */
export const rolePermission = pgTable(
  'role_permission',
  {
    role: userRoleEnum('role').notNull(),
    permission: text('permission').notNull(),
  },
  (t) => [primaryKey({ columns: [t.role, t.permission] })],
);

/** Bitácora de auditoría de acciones sensibles (anulaciones, devoluciones, ajustes). */
export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => user.id, { onDelete: 'set null' }),
    userEmail: text('user_email'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: uuid('entity_id'),
    summary: text('summary').notNull(),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('audit_log_created_at_idx').on(t.createdAt),
    index('audit_log_action_idx').on(t.action),
    index('audit_log_entity_idx').on(t.entityType, t.entityId),
  ],
);

/** Configuración general editable del negocio (registro único `id = 'default'`). */
export const businessSettings = pgTable('business_settings', {
  id: text('id').primaryKey().default('default'),
  businessName: text('business_name').notNull().default('Mi Negocio'),
  taxId: text('tax_id'),
  phone: text('phone'),
  address: text('address'),
  currencyCode: text('currency_code').notNull().default('USD'),
  currencySymbol: text('currency_symbol').notNull().default('$'),
  timeZone: text('time_zone').notNull().default('America/Managua'),
  receiptFooter: text('receipt_footer').notNull().default('¡Gracias por su compra!'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export type PriceListRow = typeof priceList.$inferSelect;
export type PriceListItemRow = typeof priceListItem.$inferSelect;
export type BusinessSettingsRow = typeof businessSettings.$inferSelect;
export type UserRow = typeof user.$inferSelect;
export type UserRoleRow = typeof userRole.$inferSelect;
export type RolePermissionRow = typeof rolePermission.$inferSelect;
export type AuditLogRow = typeof auditLog.$inferSelect;
