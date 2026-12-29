import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { BARCODE_REPOSITORY, PRODUCT_REPOSITORY, VARIANT_REPOSITORY } from '../catalog.tokens.js';
import type { BarcodeRepository } from './barcodes.repository.js';
import { BarcodesService } from './barcodes.service.js';
import type { ProductRepository } from './products.repository.js';
import type { Barcode, CreateBarcodeData, Product, Variant } from './products.types.js';
import type { VariantRepository } from './variants.repository.js';

const productId = '33333333-3333-4333-8333-333333333333';
const variantId = '44444444-4444-4444-8444-444444444444';

const productFixture: Product = {
  id: productId,
  sku: 'CAM-001',
  name: 'Camiseta de algodón',
  description: null,
  categoryId: null,
  brandId: null,
  status: 'active',
  basePrice: '12.50',
  cost: '6.00',
  taxRate: '21.00',
  unit: 'UND',
  trackLots: false,
  trackSerials: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const variantFixture: Variant = {
  id: variantId,
  productId,
  sku: 'CAM-001-M',
  name: 'Camiseta talla M',
  attributes: { talla: 'M' },
  price: '12.50',
  cost: '6.00',
  active: true,
};

const barcodeFixture: Barcode = {
  id: '55555555-5555-4555-8555-555555555555',
  productId,
  variantId: null,
  code: '7500000000011',
  isPrimary: true,
};

function createProductRepository(overrides: Partial<ProductRepository> = {}): ProductRepository {
  return {
    findMany: vi.fn(async () => ({ items: [], total: 0 })),
    findById: vi.fn(async () => productFixture),
    findBySku: vi.fn(async () => null),
    categoryExists: vi.fn(async () => true),
    brandExists: vi.fn(async () => true),
    create: vi.fn(async () => productFixture),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    ...overrides,
  };
}

function createVariantRepository(overrides: Partial<VariantRepository> = {}): VariantRepository {
  return {
    findById: vi.fn(async () => variantFixture),
    findByProductId: vi.fn(async () => [variantFixture]),
    findBySku: vi.fn(async () => null),
    create: vi.fn(async () => variantFixture),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    ...overrides,
  };
}

function createBarcodeRepository(overrides: Partial<BarcodeRepository> = {}): BarcodeRepository {
  const repository: BarcodeRepository = {
    findById: vi.fn(async () => null),
    findByProductId: vi.fn(async () => [barcodeFixture]),
    findByCode: vi.fn(async () => null),
    create: vi.fn(async (data: CreateBarcodeData) => ({ ...barcodeFixture, ...data })),
    remove: vi.fn(async () => true),
    unsetPrimary: vi.fn(async () => undefined),
    promoteOldest: vi.fn(async () => null),
    transaction: vi.fn((work: (repository: BarcodeRepository) => Promise<unknown>) => work(repository)) as BarcodeRepository['transaction'],
    ...overrides,
  };
  return repository;
}

async function createService(
  products: ProductRepository,
  variants: VariantRepository,
  barcodes: BarcodeRepository,
): Promise<BarcodesService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      BarcodesService,
      { provide: PRODUCT_REPOSITORY, useValue: products },
      { provide: VARIANT_REPOSITORY, useValue: variants },
      { provide: BARCODE_REPOSITORY, useValue: barcodes },
    ],
  }).compile();
  return module.get(BarcodesService);
}

describe('BarcodesService', () => {
  it('crea un código de barras del producto', async () => {
    const barcodes = createBarcodeRepository();
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    const created = await service.create(productId, {
      code: '7500000000011',
      variantId: undefined,
      isPrimary: true,
    });

    expect(barcodes.create).toHaveBeenCalledWith({
      productId,
      variantId: null,
      code: '7500000000011',
      isPrimary: true,
    });
    expect(created.code).toBe('7500000000011');
  });

  it('rechaza un código de barras duplicado con 409', async () => {
    const barcodes = createBarcodeRepository({ findByCode: vi.fn(async () => barcodeFixture) });
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await expect(
      service.create(productId, { code: '7500000000011', variantId: undefined, isPrimary: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(barcodes.create).not.toHaveBeenCalled();
  });

  it('rechaza una variante que no pertenece al producto', async () => {
    const variants = createVariantRepository({
      findById: vi.fn(async () => ({ ...variantFixture, productId: 'otro-producto' })),
    });
    const barcodes = createBarcodeRepository();
    const service = await createService(createProductRepository(), variants, barcodes);

    await expect(
      service.create(productId, { code: '7500000000099', variantId, isPrimary: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(barcodes.create).not.toHaveBeenCalled();
  });

  it('no borra códigos de barras de otro producto', async () => {
    const barcodes = createBarcodeRepository({
      findById: vi.fn(async () => ({ ...barcodeFixture, productId: 'otro-producto' })),
    });
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await expect(service.remove(productId, barcodeFixture.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(barcodes.remove).not.toHaveBeenCalled();
  });

  it('borra un código de barras propio', async () => {
    const barcodes = createBarcodeRepository({ findById: vi.fn(async () => barcodeFixture) });
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await service.remove(productId, barcodeFixture.id);

    expect(barcodes.remove).toHaveBeenCalledWith(barcodeFixture.id);
  });

  it('desmarca los demás códigos del producto antes de crear uno principal', async () => {
    const calls: string[] = [];
    const barcodes = createBarcodeRepository({
      unsetPrimary: vi.fn(async () => {
        calls.push('unset');
      }),
      create: vi.fn(async (data: CreateBarcodeData) => {
        calls.push('create');
        return { ...barcodeFixture, ...data };
      }),
    });
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await service.create(productId, { code: '7500000000099', variantId: undefined, isPrimary: true });

    expect(barcodes.transaction).toHaveBeenCalledTimes(1);
    expect(barcodes.unsetPrimary).toHaveBeenCalledWith(productId);
    expect(calls).toEqual(['unset', 'create']);
  });

  it('no desmarca nada cuando el código nuevo no es principal', async () => {
    const barcodes = createBarcodeRepository();
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await service.create(productId, { code: '7500000000099', variantId: undefined, isPrimary: false });

    expect(barcodes.unsetPrimary).not.toHaveBeenCalled();
    expect(barcodes.create).toHaveBeenCalledWith({
      productId,
      variantId: null,
      code: '7500000000099',
      isPrimary: false,
    });
  });

  it('promociona el más antiguo restante al borrar el código principal', async () => {
    const calls: string[] = [];
    const barcodes = createBarcodeRepository({
      findById: vi.fn(async () => barcodeFixture),
      remove: vi.fn(async () => {
        calls.push('remove');
        return true;
      }),
      promoteOldest: vi.fn(async () => {
        calls.push('promote');
        return null;
      }),
    });
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await service.remove(productId, barcodeFixture.id);

    expect(barcodes.transaction).toHaveBeenCalledTimes(1);
    expect(barcodes.promoteOldest).toHaveBeenCalledWith(productId);
    expect(calls).toEqual(['remove', 'promote']);
  });

  it('no promociona nada cuando el código borrado no era principal', async () => {
    const barcodes = createBarcodeRepository({
      findById: vi.fn(async () => ({ ...barcodeFixture, isPrimary: false })),
    });
    const service = await createService(createProductRepository(), createVariantRepository(), barcodes);

    await service.remove(productId, barcodeFixture.id);

    expect(barcodes.remove).toHaveBeenCalledWith(barcodeFixture.id);
    expect(barcodes.promoteOldest).not.toHaveBeenCalled();
  });
});
