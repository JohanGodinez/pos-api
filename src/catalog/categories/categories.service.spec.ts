import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { CATEGORY_REPOSITORY } from '../catalog.tokens.js';
import type { CategoryRepository } from './categories.repository.js';
import { CategoriesService } from './categories.service.js';
import type { Category, CreateCategoryData } from './categories.types.js';

const categoryFixture: Category = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Ropa',
  code: 'ROPA',
  parentId: null,
  active: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function createRepository(overrides: Partial<CategoryRepository> = {}): CategoryRepository {
  return {
    findMany: vi.fn(async () => ({ items: [], total: 0 })),
    findById: vi.fn(async () => null),
    findByCode: vi.fn(async () => null),
    create: vi.fn(async (data: CreateCategoryData) => ({ ...categoryFixture, ...data })),
    update: vi.fn(async () => null),
    remove: vi.fn(async () => true),
    countProducts: vi.fn(async () => 0),
    countChildren: vi.fn(async () => 0),
    ...overrides,
  };
}

async function createService(repository: CategoryRepository): Promise<CategoriesService> {
  const module: TestingModule = await Test.createTestingModule({
    providers: [CategoriesService, { provide: CATEGORY_REPOSITORY, useValue: repository }],
  }).compile();
  return module.get(CategoriesService);
}

describe('CategoriesService', () => {
  it('crea una categoría normalizando los campos opcionales', async () => {
    const repository = createRepository();
    const service = await createService(repository);

    const created = await service.create({ name: 'Ropa', code: 'ROPA', parentId: undefined, active: true });

    expect(repository.create).toHaveBeenCalledWith({
      name: 'Ropa',
      code: 'ROPA',
      parentId: null,
      active: true,
    });
    expect(created).toMatchObject({ code: 'ROPA', parentId: null });
  });

  it('rechaza un código duplicado con 409', async () => {
    const repository = createRepository({ findByCode: vi.fn(async () => categoryFixture) });
    const service = await createService(repository);

    await expect(service.create({ name: 'Otra', code: 'ROPA', parentId: undefined, active: true })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('no permite eliminar una categoría con productos', async () => {
    const repository = createRepository({
      findById: vi.fn(async () => categoryFixture),
      countProducts: vi.fn(async () => 3),
    });
    const service = await createService(repository);

    await expect(service.remove(categoryFixture.id)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.remove).not.toHaveBeenCalled();
  });

  it('no permite eliminar una categoría con subcategorías', async () => {
    const repository = createRepository({
      findById: vi.fn(async () => categoryFixture),
      countChildren: vi.fn(async () => 1),
    });
    const service = await createService(repository);

    await expect(service.remove(categoryFixture.id)).rejects.toBeInstanceOf(ConflictException);
    expect(repository.remove).not.toHaveBeenCalled();
  });

  it('elimina una categoría sin dependencias', async () => {
    const repository = createRepository({ findById: vi.fn(async () => categoryFixture) });
    const service = await createService(repository);

    await service.remove(categoryFixture.id);

    expect(repository.remove).toHaveBeenCalledWith(categoryFixture.id);
  });

  it('actualiza solo los campos presentes en el PATCH', async () => {
    const updated = { ...categoryFixture, name: 'Ropa de temporada' };
    const repository = createRepository({
      findById: vi.fn(async () => categoryFixture),
      update: vi.fn(async () => updated),
    });
    const service = await createService(repository);

    const result = await service.update(categoryFixture.id, { name: 'Ropa de temporada' });

    expect(repository.update).toHaveBeenCalledWith(categoryFixture.id, { name: 'Ropa de temporada' });
    expect(repository.findByCode).not.toHaveBeenCalled();
    expect(result).toEqual(updated);
  });

  it('no escribe nada cuando el PATCH llega vacío', async () => {
    const repository = createRepository({ findById: vi.fn(async () => categoryFixture) });
    const service = await createService(repository);

    const result = await service.update(categoryFixture.id, {});

    expect(repository.update).not.toHaveBeenCalled();
    expect(result).toEqual(categoryFixture);
  });

  it('rechaza un código duplicado al actualizar', async () => {
    const repository = createRepository({
      findById: vi.fn(async () => categoryFixture),
      findByCode: vi.fn(async () => ({ ...categoryFixture, id: 'otro-id' })),
    });
    const service = await createService(repository);

    await expect(service.update(categoryFixture.id, { code: 'OTRO' })).rejects.toBeInstanceOf(ConflictException);
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('devuelve 404 si la categoría no existe', async () => {
    const repository = createRepository();
    const service = await createService(repository);

    await expect(service.findOne(categoryFixture.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rechaza que una categoría sea su propia categoría padre', async () => {
    const repository = createRepository({ findById: vi.fn(async () => categoryFixture) });
    const service = await createService(repository);

    await expect(service.update(categoryFixture.id, { parentId: categoryFixture.id })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('rechaza un ciclo directo en la jerarquía (A→B→A)', async () => {
    const parent: Category = { ...categoryFixture, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', parentId: categoryFixture.id };
    const repository = createRepository({
      findById: vi.fn(async (id: string) => (id === parent.id ? parent : categoryFixture)),
    });
    const service = await createService(repository);

    await expect(service.update(categoryFixture.id, { parentId: parent.id })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('rechaza un ciclo indirecto en la jerarquía (A→B→C→A)', async () => {
    const grandParent: Category = {
      ...categoryFixture,
      id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      parentId: categoryFixture.id,
    };
    const parent: Category = {
      ...categoryFixture,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      parentId: grandParent.id,
    };
    const repository = createRepository({
      findById: vi.fn(async (id: string) => {
        if (id === parent.id) return parent;
        if (id === grandParent.id) return grandParent;
        return categoryFixture;
      }),
    });
    const service = await createService(repository);

    await expect(service.update(categoryFixture.id, { parentId: parent.id })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('permite cambiar de padre cuando no hay ciclo', async () => {
    const parent: Category = {
      ...categoryFixture,
      id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      parentId: null,
    };
    const updated = { ...categoryFixture, parentId: parent.id };
    const repository = createRepository({
      findById: vi.fn(async (id: string) => (id === parent.id ? parent : categoryFixture)),
      update: vi.fn(async () => updated),
    });
    const service = await createService(repository);

    const result = await service.update(categoryFixture.id, { parentId: parent.id });

    expect(repository.update).toHaveBeenCalledWith(categoryFixture.id, { parentId: parent.id });
    expect(result).toEqual(updated);
  });
});
