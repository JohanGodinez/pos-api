import { Module } from '@nestjs/common';
import { BrandsController } from './brands/brands.controller.js';
import { DrizzleBrandRepository } from './brands/brands.repository.js';
import { BrandsService } from './brands/brands.service.js';
import {
  BARCODE_REPOSITORY,
  BRAND_REPOSITORY,
  CATEGORY_REPOSITORY,
  PRODUCT_REPOSITORY,
  VARIANT_REPOSITORY,
} from './catalog.tokens.js';
import { CategoriesController } from './categories/categories.controller.js';
import { DrizzleCategoryRepository } from './categories/categories.repository.js';
import { CategoriesService } from './categories/categories.service.js';
import { PriceListsController } from './price-lists/price-lists.controller.js';
import { PriceListsService } from './price-lists/price-lists.service.js';
import { BarcodesController } from './products/barcodes.controller.js';
import { DrizzleBarcodeRepository } from './products/barcodes.repository.js';
import { BarcodesService } from './products/barcodes.service.js';
import { ProductsController } from './products/products.controller.js';
import { DrizzleProductRepository } from './products/products.repository.js';
import { ProductsService } from './products/products.service.js';
import { VariantsController } from './products/variants.controller.js';
import { DrizzleVariantRepository } from './products/variants.repository.js';
import { VariantsService } from './products/variants.service.js';

@Module({
  controllers: [
    CategoriesController,
    BrandsController,
    ProductsController,
    VariantsController,
    BarcodesController,
    PriceListsController,
  ],
  providers: [
    { provide: CATEGORY_REPOSITORY, useClass: DrizzleCategoryRepository },
    { provide: BRAND_REPOSITORY, useClass: DrizzleBrandRepository },
    { provide: PRODUCT_REPOSITORY, useClass: DrizzleProductRepository },
    { provide: VARIANT_REPOSITORY, useClass: DrizzleVariantRepository },
    { provide: BARCODE_REPOSITORY, useClass: DrizzleBarcodeRepository },
    CategoriesService,
    BrandsService,
    ProductsService,
    VariantsService,
    BarcodesService,
    PriceListsService,
  ],
  exports: [
    CategoriesService,
    BrandsService,
    ProductsService,
    VariantsService,
    BarcodesService,
    PriceListsService,
  ],
})
export class CatalogModule {}
