export interface Brand {
  id: string;
  name: string;
  code: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BrandListFilters {
  search?: string;
  active?: boolean;
}

export interface BrandListResult {
  items: Brand[];
  total: number;
}

export interface CreateBrandData {
  name: string;
  code: string;
  active: boolean;
}

export type UpdateBrandData = Partial<CreateBrandData>;
