import { Body, Controller, Delete, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CatalogPolicy } from '../../auth/access.policy.js';
import { uuidSchema } from '../catalog.schema.js';
import { createVariantSchema, updateVariantSchema } from './products.schema.js';
import type { CreateVariant, UpdateVariant } from './products.schema.js';
import type { Variant } from './products.types.js';
import { VariantsService } from './variants.service.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('catalog/products/:productId/variants')
export class VariantsController {
  constructor(private readonly variants: VariantsService) {}

  @Can(CatalogPolicy, 'create')
  @Post()
  create(
    @Param('productId', { schema: uuidSchema }) productId: string,
    @Body({ schema: createVariantSchema }) body: CreateVariant,
  ): Promise<Variant> {
    return this.variants.create(productId, body);
  }

  @Can(CatalogPolicy, 'update')
  @Patch(':variantId')
  update(
    @Param('productId', { schema: uuidSchema }) productId: string,
    @Param('variantId', { schema: uuidSchema }) variantId: string,
    @Body({ schema: updateVariantSchema }) body: UpdateVariant,
  ): Promise<Variant> {
    return this.variants.update(productId, variantId, body);
  }

  @Can(CatalogPolicy, 'delete')
  @Delete(':variantId')
  @HttpCode(204)
  async remove(
    @Param('productId', { schema: uuidSchema }) productId: string,
    @Param('variantId', { schema: uuidSchema }) variantId: string,
  ): Promise<void> {
    await this.variants.remove(productId, variantId);
  }
}
