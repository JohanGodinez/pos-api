import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CATEGORY_REPOSITORY } from '../catalog.tokens.js';
import { definedOnly } from '../catalog.utils.js';
import type { CategoryRepository } from './categories.repository.js';
import type { CreateCategory, ListCategoriesQuery, UpdateCategory } from './categories.schema.js';
import type { Category, CategoryListResult } from './categories.types.js';

@Injectable()
export class CategoriesService {
  constructor(@Inject(CATEGORY_REPOSITORY) private readonly repository: CategoryRepository) {}

  list(query: ListCategoriesQuery): Promise<CategoryListResult> {
    return this.repository.findMany({ search: query.search, active: query.active });
  }

  async findOne(id: string): Promise<Category> {
    const found = await this.repository.findById(id);
    if (!found) {
      throw new NotFoundException('La categoría no existe');
    }
    return found;
  }

  async create(input: CreateCategory): Promise<Category> {
    const duplicated = await this.repository.findByCode(input.code);
    if (duplicated) {
      throw new ConflictException(`Ya existe una categoría con el código "${input.code}"`);
    }
    if (input.parentId) {
      await this.assertParentExists(input.parentId);
    }
    return this.repository.create({
      name: input.name,
      code: input.code,
      parentId: input.parentId ?? null,
      active: input.active,
    });
  }

  async update(id: string, input: UpdateCategory): Promise<Category> {
    const current = await this.findOne(id);
    const changes = definedOnly(input);
    if (Object.keys(changes).length === 0) {
      return current;
    }

    if (changes.code !== undefined && changes.code !== current.code) {
      const duplicated = await this.repository.findByCode(changes.code);
      if (duplicated) {
        throw new ConflictException(`Ya existe una categoría con el código "${changes.code}"`);
      }
    }
    if (changes.parentId !== undefined && changes.parentId !== null) {
      if (changes.parentId === id) {
        throw new BadRequestException('Una categoría no puede ser su propia categoría padre');
      }
      await this.assertParentExists(changes.parentId);
      await this.assertNoCycle(id, changes.parentId);
    }

    const updated = await this.repository.update(id, changes);
    if (!updated) {
      throw new NotFoundException('La categoría no existe');
    }
    return updated;
  }

  async remove(id: string): Promise<void> {
    const current = await this.findOne(id);
    const [products, children] = await Promise.all([
      this.repository.countProducts(id),
      this.repository.countChildren(id),
    ]);

    if (products > 0) {
      throw new ConflictException(
        `No se puede eliminar la categoría "${current.name}" porque tiene ${products} producto(s) asociado(s)`,
      );
    }
    if (children > 0) {
      throw new ConflictException(
        `No se puede eliminar la categoría "${current.name}" porque tiene ${children} subcategoría(s)`,
      );
    }

    await this.repository.remove(id);
  }

  private async assertParentExists(parentId: string): Promise<void> {
    const parent = await this.repository.findById(parentId);
    if (!parent) {
      throw new NotFoundException('La categoría padre no existe');
    }
  }

  /** Recorre la cadena de padres desde la categoría destino: la categoría editada no puede aparecer en ella. */
  private async assertNoCycle(id: string, parentId: string): Promise<void> {
    const visited = new Set<string>();
    let currentId: string | null = parentId;

    while (currentId) {
      if (currentId === id) {
        throw new BadRequestException('La jerarquía de categorías no puede contener ciclos');
      }
      if (visited.has(currentId)) {
        // Ciclo ya existente en los datos: se corta el recorrido para no entrar en bucle.
        return;
      }
      visited.add(currentId);

      const current = await this.repository.findById(currentId);
      currentId = current?.parentId ?? null;
    }
  }
}
