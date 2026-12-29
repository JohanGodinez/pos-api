import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PRODUCT_REPOSITORY, VARIANT_REPOSITORY } from '../catalog.tokens.js';
import { definedOnly } from '../catalog.utils.js';
import type { ProductRepository } from './products.repository.js';
import type { CreateVariant, UpdateVariant } from './products.schema.js';
import type { Variant } from './products.types.js';
import type { VariantRepository } from './variants.repository.js';

@Injectable()
export class VariantsService {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(VARIANT_REPOSITORY) private readonly variants: VariantRepository,
  ) {}

  async create(productId: string, input: CreateVariant): Promise<Variant> {
    await this.assertProductExists(productId);

    const duplicated = await this.variants.findBySku(input.sku);
    if (duplicated) {
      throw new ConflictException(`Ya existe una variante con el SKU "${input.sku}"`);
    }

    return this.variants.create({
      productId,
      sku: input.sku,
      name: input.name,
      attributes: input.attributes,
      price: input.price,
      cost: input.cost,
      active: input.active,
    });
  }

  async update(productId: string, variantId: string, input: UpdateVariant): Promise<Variant> {
    const current = await this.findOwned(productId, variantId);
    const changes = definedOnly(input);
    if (Object.keys(changes).length === 0) {
      return current;
    }

    if (changes.sku !== undefined && changes.sku !== current.sku) {
      const duplicated = await this.variants.findBySku(changes.sku);
      if (duplicated) {
        throw new ConflictException(`Ya existe una variante con el SKU "${changes.sku}"`);
      }
    }

    const updated = await this.variants.update(variantId, changes);
    if (!updated) {
      throw new NotFoundException('La variante no existe');
    }
    return updated;
  }

  async remove(productId: string, variantId: string): Promise<void> {
    await this.findOwned(productId, variantId);
    await this.variants.remove(variantId);
  }

  private async findOwned(productId: string, variantId: string): Promise<Variant> {
    const variant = await this.variants.findById(variantId);
    if (!variant || variant.productId !== productId) {
      throw new NotFoundException('La variante no existe en este producto');
    }
    return variant;
  }

  private async assertProductExists(productId: string): Promise<void> {
    const found = await this.products.findById(productId);
    if (!found) {
      throw new NotFoundException('El producto no existe');
    }
  }
}
