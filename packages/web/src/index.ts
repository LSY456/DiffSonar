import { REVIEW_REPORT_SCHEMA_VERSION, type ReviewReport } from '@diffsonar/core';

export const WEB_CONTRACT_VERSION = REVIEW_REPORT_SCHEMA_VERSION;

export function isCompatibleReport(report: Pick<ReviewReport, 'schemaVersion'>): boolean {
  return report.schemaVersion === WEB_CONTRACT_VERSION;
}

export { renderReviewAppHtml } from './html.js';
