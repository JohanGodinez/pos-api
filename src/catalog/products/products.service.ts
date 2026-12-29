import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { BARCODE_REPOSITORY, PRODUCT_REPOSITORY, VARIANT_REPOSITORY } from '../catalog.tokens.js';
import { definedOnly } from '../catalog.utils.js';
import type { BarcodeRepository } from './barcodes.repository.js';
import type { ProductRepository } from './products.repository.js';
import type { CreateProduct, ListProductsQuery, UpdateProduct } from './products.schema.js';
import type { PaginatedProducts, Product, ProductDetail } from './products.types.js';
import type { VariantRepository } from './variants.repository.js';

@Injectable()
export class ProductsService {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly repository: ProductRepository,
    @Inject(VARIANT_REPOSITORY) private readonly variants: VariantRepository,
    @Inject(BARCODE_REPOSITORY) private readonly barcodes: BarcodeRepository,
  ) {}

  async list(query: ListProductsQuery): Promise<PaginatedProducts> {
    const { page, pageSize } = query;
    const { items, total } = await this.repository.findMany({
      search: query.search,
      categoryId: query.categoryId,
      brandId: query.brandId,
      status: query.status,
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    return { items, total, page, pageSize };
  }

  async findOne(id: string): Promise<ProductDetail> {
    const found = await this.findProductOrFail(id);
    const [variants, barcodes] = await Promise.all([
      this.variants.findByProductId(id),
      this.barcodes.findByProductId(id),
    ]);
    return { ...found, variants, barcodes };
  }

  async create(input: CreateProduct): Promise<Product> {
    const duplicated = await this.repository.findBySku(input.sku);
    if (duplicated) {
      throw new ConflictException(`Ya existe un producto con el SKU "${input.sku}"`);
    }
    await this.assertRelations(input.categoryId ?? null, input.brandId ?? null);

    return this.repository.create({
      sku: input.sku,
      name: input.name,
      description: input.description ?? null,
      categoryId: input.categoryId ?? null,
      brandId: input.brandId ?? null,
      status: input.status,
      basePrice: input.basePrice,
      cost: input.cost,
      taxRate: input.taxRate,
      unit: input.unit,
      trackLots: input.trackLots,
      trackSerials: input.trackSerials,
    });
  }

  async update(id: string, input: UpdateProduct): Promise<Product> {
    const current = await this.findProductOrFail(id);
    const changes = definedOnly(input);
    if (Object.keys(changes).length === 0) {
      return current;
    }

    if (changes.sku !== undefined && changes.sku !== current.sku) {
      const duplicated = await this.repository.findBySku(changes.sku);
      if (duplicated) {
        throw new ConflictException(`Ya existe un producto con el SKU "${changes.sku}"`);
      }
    }
    if (changes.categoryId !== undefined || changes.brandId !== undefined) {
      await this.assertRelations(
        changes.categoryId === undefined ? current.categoryId : changes.categoryId,
        changes.brandId === undefined ? current.brandId : changes.brandId,
      );
    }

    const updated = await this.repository.update(id, changes);
    if (!updated) {
      throw new NotFoundException('El producto no existe');
    }
    return updated;
  }

  async remove(id: string): Promise<void> {
    await this.findProductOrFail(id);
    await this.repository.remove(id);
  }

  private async findProductOrFail(id: string): Promise<Product> {
    const found = await this.repository.findById(id);
    if (!found) {
      throw new NotFoundException('El producto no existe');
    }
    return found;
  }

  private async assertRelations(categoryId: string | null, brandId: string | null): Promise<void> {
    if (categoryId && !(await this.repository.categoryExists(categoryId))) {
      throw new NotFoundException('La categoría indicada no existe');
    }
    if (brandId && !(await this.repository.brandExists(brandId))) {
      throw new NotFoundException('La marca indicada no existe');
    }
  }
}
