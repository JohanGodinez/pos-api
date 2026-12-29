export interface BusinessSettingsDto {
  businessName: string;
  taxId: string | null;
  phone: string | null;
  address: string | null;
  currencyCode: string;
  currencySymbol: string;
  timeZone: string;
  receiptFooter: string;
  updatedAt: string;
}
