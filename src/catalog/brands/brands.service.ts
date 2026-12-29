import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { BRAND_REPOSITORY } from '../catalog.tokens.js';
import { definedOnly } from '../catalog.utils.js';
import type { BrandRepository } from './brands.repository.js';
import type { CreateBrand, ListBrandsQuery, UpdateBrand } from './brands.schema.js';
import type { Brand, BrandListResult } from './brands.types.js';

@Injectable()
export class BrandsService {
  constructor(@Inject(BRAND_REPOSITORY) private readonly repository: BrandRepository) {}

  list(query: ListBrandsQuery): Promise<BrandListResult> {
    return this.repository.findMany({ search: query.search, active: query.active });
  }

  async findOne(id: string): Promise<Brand> {
    const found = await this.repository.findById(id);
    if (!found) {
      throw new NotFoundException('La marca no existe');
    }
    return found;
  }

  async create(input: CreateBrand): Promise<Brand> {
    const duplicated = await this.repository.findByCode(input.code);
    if (duplicated) {
      throw new ConflictException(`Ya existe una marca con el código "${input.code}"`);
    }
    return this.repository.create({ name: input.name, code: input.code, active: input.active });
  }

  async update(id: string, input: UpdateBrand): Promise<Brand> {
    const current = await this.findOne(id);
    const changes = definedOnly(input);
    if (Object.keys(changes).length === 0) {
      return current;
    }

    if (changes.code !== undefined && changes.code !== current.code) {
      const duplicated = await this.repository.findByCode(changes.code);
      if (duplicated) {
        throw new ConflictException(`Ya existe una marca con el código "${changes.code}"`);
      }
    }

    const updated = await this.repository.update(id, changes);
    if (!updated) {
      throw new NotFoundException('La marca no existe');
    }
    return updated;
  }

  async remove(id: string): Promise<void> {
    const current = await this.findOne(id);
    const products = await this.repository.countProducts(id);
    if (products > 0) {
      throw new ConflictException(
        `No se puede eliminar la marca "${current.name}" porque tiene ${products} producto(s) asociado(s)`,
      );
    }
    await this.repository.remove(id);
  }
}
