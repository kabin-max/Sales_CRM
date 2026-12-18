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

export interface AwsCleanerScope {
  /** 'consolidated' or the linked account's 12-digit id. */
  accountId: string;
  accountName: string;
  pageCount: number;
  /** 1-based page numbers of the original invoice that were kept. */
  sourcePages: number[];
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
  /** Which part of the invoice the PDF holds: one linked company, or the whole consolidated bill. */
  scope: AwsCleanerScope;
  pdfBlob: Blob;
  pdfUrl: string;
}

export function cleanAwsInvoiceClientSide(
  arrayBuffer: ArrayBuffer,
  targetFilter?: string
): Promise<AwsCleanerResult>;

export function extractTextFromPdfInBrowser(pdfBuffer: ArrayBuffer): Promise<string>;

/** Text lines per page, top to bottom. */
export function extractPageLinesFromPdf(pdfBuffer: ArrayBuffer): Promise<string[][]>;
