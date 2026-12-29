import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CatalogPolicy } from '../../auth/access.policy.js';
import { uuidSchema } from '../catalog.schema.js';
import { createBrandSchema, listBrandsQuerySchema, updateBrandSchema } from './brands.schema.js';
import type { CreateBrand, ListBrandsQuery, UpdateBrand } from './brands.schema.js';
import { BrandsService } from './brands.service.js';
import type { Brand, BrandListResult } from './brands.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('catalog/brands')
export class BrandsController {
  constructor(private readonly brands: BrandsService) {}

  @Can(CatalogPolicy, 'read')
  @Get()
  list(@Query({ schema: listBrandsQuerySchema }) query: ListBrandsQuery): Promise<BrandListResult> {
    return this.brands.list(query);
  }

  @Can(CatalogPolicy, 'read')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<Brand> {
    return this.brands.findOne(id);
  }

  @Can(CatalogPolicy, 'create')
  @Post()
  create(@Body({ schema: createBrandSchema }) body: CreateBrand): Promise<Brand> {
    return this.brands.create(body);
  }

  @Can(CatalogPolicy, 'update')
  @Patch(':id')
  update(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateBrandSchema }) body: UpdateBrand,
  ): Promise<Brand> {
    return this.brands.update(id, body);
  }

  @Can(CatalogPolicy, 'delete')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', { schema: uuidSchema }) id: string): Promise<void> {
    await this.brands.remove(id);
  }
}
