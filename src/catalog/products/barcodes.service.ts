import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { BARCODE_REPOSITORY, PRODUCT_REPOSITORY, VARIANT_REPOSITORY } from '../catalog.tokens.js';
import type { BarcodeRepository } from './barcodes.repository.js';
import type { ProductRepository } from './products.repository.js';
import type { CreateBarcode } from './products.schema.js';
import type { Barcode } from './products.types.js';
import type { VariantRepository } from './variants.repository.js';

@Injectable()
export class BarcodesService {
  constructor(
    @Inject(PRODUCT_REPOSITORY) private readonly products: ProductRepository,
    @Inject(VARIANT_REPOSITORY) private readonly variants: VariantRepository,
    @Inject(BARCODE_REPOSITORY) private readonly barcodes: BarcodeRepository,
  ) {}

  async create(productId: string, input: CreateBarcode): Promise<Barcode> {
    await this.assertProductExists(productId);

    const duplicated = await this.barcodes.findByCode(input.code);
    if (duplicated) {
      throw new ConflictException(`Ya existe un código de barras "${input.code}"`);
    }

    const variantId = input.variantId ?? null;
    if (variantId) {
      const variant = await this.variants.findById(variantId);
      if (!variant || variant.productId !== productId) {
        throw new NotFoundException('La variante no existe en este producto');
      }
    }

    return this.barcodes.transaction(async (repository) => {
      if (input.isPrimary) {
        await repository.unsetPrimary(productId);
      }
      return repository.create({ productId, variantId, code: input.code, isPrimary: input.isPrimary });
    });
  }

  async remove(productId: string, barcodeId: string): Promise<void> {
    const found = await this.barcodes.findById(barcodeId);
    if (!found || found.productId !== productId) {
      throw new NotFoundException('El código de barras no existe en este producto');
    }
    await this.barcodes.transaction(async (repository) => {
      await repository.remove(barcodeId);
      if (found.isPrimary) {
        await repository.promoteOldest(productId);
      }
    });
  }

  private async assertProductExists(productId: string): Promise<void> {
    const found = await this.products.findById(productId);
    if (!found) {
      throw new NotFoundException('El producto no existe');
    }
  }
}
