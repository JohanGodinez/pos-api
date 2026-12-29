export interface Category {
  id: string;
  name: string;
  code: string;
  parentId: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryListFilters {
  search?: string;
  active?: boolean;
}

export interface CategoryListResult {
  items: Category[];
  total: number;
}

export interface CreateCategoryData {
  name: string;
  code: string;
  parentId: string | null;
  active: boolean;
}

export type UpdateCategoryData = Partial<CreateCategoryData>;
