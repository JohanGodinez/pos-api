import { Body, Controller, Delete, HttpCode, Param, Post, UseGuards } from '@nestjs/common';
import { AuthenticationGuard } from '@nestjs/authentication';
import { AuthorizationGuard, Can } from '@nestjs/authorization';
import { CatalogPolicy } from '../../auth/access.policy.js';
import { uuidSchema } from '../catalog.schema.js';
import { BarcodesService } from './barcodes.service.js';
import { createBarcodeSchema } from './products.schema.js';
import type { CreateBarcode } from './products.schema.js';
import type { Barcode } from './products.types.js';

@UseGuards(AuthenticationGuard, AuthorizationGuard)
@Controller('catalog/products/:productId/barcodes')
export class BarcodesController {
  constructor(private readonly barcodes: BarcodesService) {}

  @Can(CatalogPolicy, 'create')
  @Post()
  create(
    @Param('productId', { schema: uuidSchema }) productId: string,
    @Body({ schema: createBarcodeSchema }) body: CreateBarcode,
  ): Promise<Barcode> {
    return this.barcodes.create(productId, body);
  }

  @Can(CatalogPolicy, 'delete')
  @Delete(':barcodeId')
  @HttpCode(204)
  async remove(
    @Param('productId', { schema: uuidSchema }) productId: string,
    @Param('barcodeId', { schema: uuidSchema }) barcodeId: string,
  ): Promise<void> {
    await this.barcodes.remove(productId, barcodeId);
  }
}
