import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CatalogPolicy } from '../../auth/access.policy.js';
import { uuidSchema } from '../catalog.schema.js';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from './products.schema.js';
import type { CreateProduct, ListProductsQuery, UpdateProduct } from './products.schema.js';
import { ProductsService } from './products.service.js';
import type { PaginatedProducts, Product, ProductDetail } from './products.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('catalog/products')
export class ProductsController {
  constructor(private readonly products: ProductsService) {}

  @Can(CatalogPolicy, 'read')
  @Get()
  list(@Query({ schema: listProductsQuerySchema }) query: ListProductsQuery): Promise<PaginatedProducts> {
    return this.products.list(query);
  }

  @Can(CatalogPolicy, 'read')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<ProductDetail> {
    return this.products.findOne(id);
  }

  @Can(CatalogPolicy, 'create')
  @Post()
  create(@Body({ schema: createProductSchema }) body: CreateProduct): Promise<Product> {
    return this.products.create(body);
  }

  @Can(CatalogPolicy, 'update')
  @Patch(':id')
  update(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateProductSchema }) body: UpdateProduct,
  ): Promise<Product> {
    return this.products.update(id, body);
  }

  @Can(CatalogPolicy, 'delete')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', { schema: uuidSchema }) id: string): Promise<void> {
    await this.products.remove(id);
  }
}
