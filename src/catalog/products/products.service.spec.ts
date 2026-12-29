import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { BARCODE_REPOSITORY, PRODUCT_REPOSITORY, VARIANT_REPOSITORY } from '../catalog.tokens.js';
import type { BarcodeRepository } from './barcodes.repository.js';
import type { ProductRepository } from './products.repository.js';
import { ProductsService } from './products.service.js';
import type { Barcode, CreateProductData, Product, Variant } from './products.types.js';
import type { VariantRepository } from './variants.repository.js';

const productFixture: Product = {
  id: '33333333-3333-4333-8333-333333333333',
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
  id: '44444444-4444-4444-8444-444444444444',
  productId: productFixture.id,
  sku: 'CAM-001-M',
  name: 'Camiseta talla M',
  attributes: { talla: 'M', color: 'azul' },
  price: '12.50',
  cost: '6.00',
  active: true,
};

const barcodeFixture: Barcode = {
  id: '55555555-5555-4555-8555-555555555555',
  productId: productFixture.id,
  variantId: null,
  code: '7500000000011',
  isPrimary: true,
};

function createProductRepository(overrides: Partial<ProductRepository> = {}): ProductRepository {
  return {
    findMany: vi.fn(async () => ({ items: [], total: 0 })),
    findById: vi.fn(async () => null),
    findBySku: vi.fn(async () => null),
    categoryExists: vi.fn(async () => true),
    brandExists: vi.fn(async () => true),
    create: vi.fn(async (data: CreateProductData) => ({ ...productFixture, ...data })),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    ...overrides,
  };
}

function createVariantRepository(overrides: Partial<VariantRepository> = {}): VariantRepository {
  return {
    findById: vi.fn(async () => null),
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
    create: vi.fn(async () => barcodeFixture),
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
  variants: VariantRepository = createVariantRepository(),
  barcodes: BarcodeRepository = createBarcodeRepository(),
): Promise<ProductsService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      ProductsService,
      { provide: PRODUCT_REPOSITORY, useValue: products },
      { provide: VARIANT_REPOSITORY, useValue: variants },
      { provide: BARCODE_REPOSITORY, useValue: barcodes },
    ],
  }).compile();
  return module.get(ProductsService);
}

describe('ProductsService', () => {
  it('crea un producto con los valores por defecto ya resueltos', async () => {
    const repository = createProductRepository();
    const service = await createService(repository);

    const created = await service.create({
      sku: 'CAM-001',
      name: 'Camiseta de algodón',
      description: undefined,
      categoryId: undefined,
      brandId: undefined,
      status: 'draft',
      basePrice: '12.50',
      cost: '6.00',
      taxRate: '21.00',
      unit: 'UND',
      trackLots: false,
      trackSerials: false,
    });

    expect(repository.create).toHaveBeenCalledWith({
      sku: 'CAM-001',
      name: 'Camiseta de algodón',
      description: null,
      categoryId: null,
      brandId: null,
      status: 'draft',
      basePrice: '12.50',
      cost: '6.00',
      taxRate: '21.00',
      unit: 'UND',
      trackLots: false,
      trackSerials: false,
    });
    expect(created.basePrice).toBe('12.50');
  });

  it('rechaza un SKU duplicado con 409', async () => {
    const repository = createProductRepository({ findBySku: vi.fn(async () => productFixture) });
    const service = await createService(repository);

    await expect(
      service.create({
        sku: 'CAM-001',
        name: 'Otra camiseta',
        description: undefined,
        categoryId: undefined,
        brandId: undefined,
        status: 'draft',
        basePrice: '10.00',
        cost: '5.00',
        taxRate: '21.00',
        unit: 'UND',
        trackLots: false,
        trackSerials: false,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('rechaza una categoría inexistente con 404', async () => {
    const repository = createProductRepository({ categoryExists: vi.fn(async () => false) });
    const service = await createService(repository);

    await expect(
      service.create({
        sku: 'CAM-002',
        name: 'Camiseta',
        description: undefined,
        categoryId: '66666666-6666-4666-8666-666666666666',
        brandId: undefined,
        status: 'draft',
        basePrice: '10.00',
        cost: '5.00',
        taxRate: '21.00',
        unit: 'UND',
        trackLots: false,
        trackSerials: false,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('pagina el listado a partir de page y pageSize', async () => {
    const items = [productFixture];
    const repository = createProductRepository({
      findMany: vi.fn(async () => ({ items, total: 25 })),
    });
    const service = await createService(repository);

    const result = await service.list({
      search: undefined,
      categoryId: undefined,
      brandId: undefined,
      status: undefined,
      page: 2,
      pageSize: 10,
    });

    expect(repository.findMany).toHaveBeenCalledWith({
      search: undefined,
      categoryId: undefined,
      brandId: undefined,
      status: undefined,
      limit: 10,
      offset: 10,
    });
    expect(result).toEqual({ items, total: 25, page: 2, pageSize: 10 });
  });

  it('actualiza solo los campos presentes en el PATCH', async () => {
    const updated = { ...productFixture, basePrice: '14.00' };
    const repository = createProductRepository({
      findById: vi.fn(async () => productFixture),
      update: vi.fn(async () => updated),
    });
    const service = await createService(repository);

    const result = await service.update(productFixture.id, { basePrice: '14.00' });

    expect(repository.update).toHaveBeenCalledWith(productFixture.id, { basePrice: '14.00' });
    expect(repository.findBySku).not.toHaveBeenCalled();
    expect(result.basePrice).toBe('14.00');
  });

  it('rechaza un SKU duplicado al actualizar', async () => {
    const repository = createProductRepository({
      findById: vi.fn(async () => productFixture),
      findBySku: vi.fn(async () => ({ ...productFixture, id: 'otro-id' })),
    });
    const service = await createService(repository);

    await expect(service.update(productFixture.id, { sku: 'CAM-999' })).rejects.toBeInstanceOf(ConflictException);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('devuelve el producto con sus variantes y códigos de barras', async () => {
    const repository = createProductRepository({ findById: vi.fn(async () => productFixture) });
    const service = await createService(repository);

    const detail = await service.findOne(productFixture.id);

    expect(detail).toEqual({ ...productFixture, variants: [variantFixture], barcodes: [barcodeFixture] });
  });

  it('devuelve 404 si el producto no existe', async () => {
    const repository = createProductRepository();
    const service = await createService(repository);

    await expect(service.findOne(productFixture.id)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(productFixture.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(repository.remove).not.toHaveBeenCalled();
  });
});
