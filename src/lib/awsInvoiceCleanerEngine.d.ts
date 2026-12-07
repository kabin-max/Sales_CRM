export interface AwsCleanerMetadata {
  invoiceNum: string;
  invoiceDate: string;
  billingPeriod: string;
  masterAccount: string;
  customerName: string;
  customerAccountId: string;
}

export interface AwsCleanerAccount {
  id: string;
  name: string;
  accountId: string;
}

export interface AwsCleanerServiceItem {
  name: string;
  charges: number;
  tax: number;
  total: number;
}

export interface AwsCleanerSummary {
  subtotal: number;
  creditsRemoved: number;
  discountsRemoved: number;
  tax: number;
  grandTotal: number;
}

export interface AwsCleanerResult {
  success: boolean;
  error?: string;
  data: {
    metadata: AwsCleanerMetadata;
    accounts: AwsCleanerAccount[];
    services: AwsCleanerServiceItem[];
    summary: AwsCleanerSummary;
  };
  pdfBlob: Blob;
  pdfUrl: string;
}

export function cleanAwsInvoiceClientSide(
  arrayBuffer: ArrayBuffer,
  targetFilter?: string
): Promise<AwsCleanerResult>;
