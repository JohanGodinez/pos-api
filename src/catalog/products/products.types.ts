import type { ProductStatus } from '../../database/schema.js';

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  brandId: string | null;
  status: ProductStatus;
  /** Importes como cadenas decimales: nunca se convierten a number. */
  basePrice: string;
  cost: string;
  taxRate: string;
  unit: string;
  trackLots: boolean;
  trackSerials: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Variant {
  id: string;
  productId: string;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  price: string;
  cost: string;
  active: boolean;
}

export interface Barcode {
  id: string;
  productId: string;
  variantId: string | null;
  code: string;
  isPrimary: boolean;
}

export interface ProductDetail extends Product {
  variants: Variant[];
  barcodes: Barcode[];
}

export interface ProductListFilters {
  search?: string;
  categoryId?: string;
  brandId?: string;
  status?: ProductStatus;
  limit: number;
  offset: number;
}

export interface ProductListResult {
  items: Product[];
  total: number;
}

export interface PaginatedProducts {
  items: Product[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateProductData {
  sku: string;
  name: string;
  description: string | null;
  categoryId: string | null;
  brandId: string | null;
  status: ProductStatus;
  basePrice: string;
  cost: string;
  taxRate: string;
  unit: string;
  trackLots: boolean;
  trackSerials: boolean;
}

export type UpdateProductData = Partial<CreateProductData>;

export interface CreateVariantData {
  productId: string;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  price: string;
  cost: string;
  active: boolean;
}

export type UpdateVariantData = Partial<Omit<CreateVariantData, 'productId'>>;

export interface CreateBarcodeData {
  productId: string;
  variantId: string | null;
  code: string;
  isPrimary: boolean;
}
