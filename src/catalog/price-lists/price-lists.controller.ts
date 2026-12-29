import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CatalogPolicy } from '../../auth/access.policy.js';
import { uuidSchema } from '../catalog.schema.js';
import {
  createPriceListSchema,
  listPriceListsQuerySchema,
  replacePriceListItemsSchema,
  updatePriceListSchema,
  type CreatePriceList,
  type ListPriceListsQuery,
  type ReplacePriceListItems,
  type UpdatePriceList,
} from './price-lists.schema.js';
import { PriceListsService } from './price-lists.service.js';
import type { PriceListDetailDto, PriceListDto } from './price-lists.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('catalog/price-lists')
export class PriceListsController {
  constructor(private readonly priceLists: PriceListsService) {}

  @Can(CatalogPolicy, 'read')
  @Get()
  list(@Query({ schema: listPriceListsQuerySchema }) query: ListPriceListsQuery): Promise<PriceListDto[]> {
    return this.priceLists.list(query);
  }

  @Can(CatalogPolicy, 'read')
  @Get(':id')
  findOne(@Param('id', { schema: uuidSchema }) id: string): Promise<PriceListDetailDto> {
    return this.priceLists.findOne(id);
  }

  @Can(CatalogPolicy, 'create')
  @Post()
  create(@Body({ schema: createPriceListSchema }) body: CreatePriceList): Promise<PriceListDto> {
    return this.priceLists.create(body);
  }

  @Can(CatalogPolicy, 'update')
  @Patch(':id')
  update(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: updatePriceListSchema }) body: UpdatePriceList,
  ): Promise<PriceListDto> {
    return this.priceLists.update(id, body);
  }

  @Can(CatalogPolicy, 'update')
  @Put(':id/items')
  replaceItems(
    @Param('id', { schema: uuidSchema }) id: string,
    @Body({ schema: replacePriceListItemsSchema }) body: ReplacePriceListItems,
  ): Promise<PriceListDetailDto> {
    return this.priceLists.replaceItems(id, body);
  }

  @Can(CatalogPolicy, 'delete')
  @Delete(':id')
  @HttpCode(204)
  remove(@Param('id', { schema: uuidSchema }) id: string): Promise<void> {
    return this.priceLists.remove(id);
  }
}
