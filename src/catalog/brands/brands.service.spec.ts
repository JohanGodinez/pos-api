import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { BRAND_REPOSITORY } from '../catalog.tokens.js';
import type { BrandRepository } from './brands.repository.js';
import { BrandsService } from './brands.service.js';
import type { Brand, CreateBrandData } from './brands.types.js';

const brandFixture: Brand = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Nike',
  code: 'NIKE',
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function createRepository(overrides: Partial<BrandRepository> = {}): BrandRepository {
  return {
    findMany: vi.fn(async () => ({ items: [], total: 0 })),
    findById: vi.fn(async () => null),
    findByCode: vi.fn(async () => null),
    create: vi.fn(async (data: CreateBrandData) => ({ ...brandFixture, ...data })),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    countProducts: vi.fn(async () => 0),
    ...overrides,
  };
}

async function createService(repository: BrandRepository): Promise<BrandsService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [BrandsService, { provide: BRAND_REPOSITORY, useValue: repository }],
  }).compile();
  return module.get(BrandsService);
}

describe('BrandsService', () => {
  it('crea una marca', async () => {
    const repository = createRepository();
    const service = await createService(repository);

    const created = await service.create({ name: 'Nike', code: 'NIKE', active: true });

    expect(repository.create).toHaveBeenCalledWith({ name: 'Nike', code: 'NIKE', active: true });
    expect(created).toMatchObject({ code: 'NIKE' });
  });

  it('rechaza un código duplicado con 409', async () => {
    const repository = createRepository({ findByCode: vi.fn(async () => brandFixture) });
    const service = await createService(repository);

    await expect(service.create({ name: 'Otra', code: 'NIKE', active: true })).rejects.toBeInstanceOf(ConflictException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('no permite eliminar una marca con productos', async () => {
    const repository = createRepository({
      findById: vi.fn(async () => brandFixture),
      countProducts: vi.fn(async () => 2),
    });
    const service = await createService(repository);

    await expect(service.remove(brandFixture.id)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.remove).not.toHaveBeenCalled();
  });

  it('actualiza solo los campos presentes en el PATCH', async () => {
    const updated = { ...brandFixture, active: false };
    const repository = createRepository({
      findById: vi.fn(async () => brandFixture),
      update: vi.fn(async () => updated),
    });
    const service = await createService(repository);

    const result = await service.update(brandFixture.id, { active: false });

    expect(repository.update).toHaveBeenCalledWith(brandFixture.id, { active: false });
    expect(result).toEqual(updated);
  });

  it('devuelve 404 si la marca no existe', async () => {
    const repository = createRepository();
    const service = await createService(repository);

    await expect(service.findOne(brandFixture.id)).rejects.toBeInstanceOf(NotFoundException);
  });
});
