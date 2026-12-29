export interface PriceListItemDto {
  id: string;
  priceListId: string;
  variantId: string;
  price: string;
  updatedAt: string;
}

export interface PriceListDto {
  id: string;
  code: string;
  name: string;
  description: string | null;
  active: boolean;
  itemsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PriceListDetailDto extends PriceListDto {
  items: PriceListItemDto[];
}
