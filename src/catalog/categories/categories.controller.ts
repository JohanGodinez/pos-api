import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CatalogPolicy } from '../../auth/access.policy.js';
import { uuidSchema } from '../catalog.schema.js';
import { createCategorySchema, listCategoriesQuerySchema, updateCategorySchema } from './categories.schema.js';
import type { CreateCategory, ListCategoriesQuery, UpdateCategory } from './categories.schema.js';
import { CategoriesService } from './categories.service.js';
import type { Category, CategoryListResult } from './categories.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('catalog/categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Can(CatalogPolicy, 'read')
  @Get()
  list(@Query({ schema: listCategoriesQuerySchema }) query: ListCategoriesQuery): Promise<CategoryListResult> {
    return this.categories.list(query);
  }

  @Can(CatalogPolicy, 'read')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<Category> {
    return this.categories.findOne(id);
  }

  @Can(CatalogPolicy, 'create')
  @Post()
  create(@Body({ schema: createCategorySchema }) body: CreateCategory): Promise<Category> {
    return this.categories.create(body);
  }

  @Can(CatalogPolicy, 'update')
  @Patch(':id')
  update(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updateCategorySchema }) body: UpdateCategory,
  ): Promise<Category> {
    return this.categories.update(id, body);
  }

  @Can(CatalogPolicy, 'delete')
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', { schema: uuidSchema }) id: string): Promise<void> {
    await this.categories.remove(id);
  }
}
