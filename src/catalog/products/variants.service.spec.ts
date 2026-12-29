import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { PRODUCT_REPOSITORY, VARIANT_REPOSITORY } from '../catalog.tokens.js';
import type { ProductRepository } from './products.repository.js';
import type { CreateVariantData, Product, Variant } from './products.types.js';
import type { VariantRepository } from './variants.repository.js';
import { VariantsService } from './variants.service.js';

const productId = '33333333-3333-4333-8333-333333333333';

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
  id: '44444444-4444-4444-8444-444444444444',
  productId,
  sku: 'CAM-001-M',
  name: 'Camiseta talla M',
  attributes: { talla: 'M' },
  price: '12.50',
  cost: '6.00',
  active: true,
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
    findById: vi.fn(async () => null),
    findByProductId: vi.fn(async () => [variantFixture]),
    findBySku: vi.fn(async () => null),
    create: vi.fn(async (data: CreateVariantData) => ({ ...variantFixture, ...data })),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    ...overrides,
  };
}

async function createService(
  products: ProductRepository,
  variants: VariantRepository,
): Promise<VariantsService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      VariantsService,
      { provide: PRODUCT_REPOSITORY, useValue: products },
      { provide: VARIANT_REPOSITORY, useValue: variants },
    ],
  }).compile();
  return module.get(VariantsService);
}

describe('VariantsService', () => {
  it('crea una variante del producto', async () => {
    const variants = createVariantRepository();
    const service = await createService(createProductRepository(), variants);

    const created = await service.create(productId, {
      sku: 'CAM-001-M',
      name: 'Camiseta talla M',
      attributes: { talla: 'M' },
      price: '12.50',
      cost: '6.00',
      active: true,
    });

    expect(variants.create).toHaveBeenCalledWith({
      productId,
      sku: 'CAM-001-M',
      name: 'Camiseta talla M',
      attributes: { talla: 'M' },
      price: '12.50',
      cost: '6.00',
      active: true,
    });
    expect(created.sku).toBe('CAM-001-M');
  });

  it('rechaza un SKU de variante duplicado con 409', async () => {
    const variants = createVariantRepository({ findBySku: vi.fn(async () => variantFixture) });
    const service = await createService(createProductRepository(), variants);

    await expect(
      service.create(productId, {
        sku: 'CAM-001-M',
        name: 'Otra',
        attributes: {},
        price: '12.50',
        cost: '6.00',
        active: true,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(variants.create).not.toHaveBeenCalled();
  });

  it('devuelve 404 si el producto no existe', async () => {
    const products = createProductRepository({ findById: vi.fn(async () => null) });
    const variants = createVariantRepository();
    const service = await createService(products, variants);

    await expect(
      service.create(productId, {
        sku: 'CAM-001-M',
        name: 'Camiseta talla M',
        attributes: {},
        price: '12.50',
        cost: '6.00',
        active: true,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('actualiza solo los campos presentes en el PATCH', async () => {
    const updated = { ...variantFixture, price: '14.00' };
    const variants = createVariantRepository({
      findById: vi.fn(async () => variantFixture),
      update: vi.fn(async () => updated),
    });
    const service = await createService(createProductRepository(), variants);

    const result = await service.update(productId, variantFixture.id, { price: '14.00' });

    expect(variants.update).toHaveBeenCalledWith(variantFixture.id, { price: '14.00' });
    expect(result.price).toBe('14.00');
  });

  it('no toca variantes de otro producto', async () => {
    const variants = createVariantRepository({
      findById: vi.fn(async () => ({ ...variantFixture, productId: 'otro-producto' })),
    });
    const service = await createService(createProductRepository(), variants);

    await expect(service.update(productId, variantFixture.id, { price: '14.00' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.remove(productId, variantFixture.id)).rejects.toBeInstanceOf(NotFoundException);
    expect(variants.update).not.toHaveBeenCalled();
    expect(variants.remove).not.toHaveBeenCalled();
  });
});
