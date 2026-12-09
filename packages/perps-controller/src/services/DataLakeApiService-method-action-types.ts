/**
 * This file is auto generated.
 * Do not edit manually.
 */

import type { DataLakeApiService } from './DataLakeApiService.js';

/**
 * Reports an order to the data lake API. The request is a write, so it is
 * not retried here.
 *
 * @param bearerToken - JWT for authentication.
 * @param order - The order event to report.
 * @returns The response status and body text.
 * @throws {HttpError} If the API responds with a non-2xx status.
 */
export type DataLakeApiServiceReportOrderAction = {
  type: `DataLakeApiService:reportOrder`;
  handler: DataLakeApiService['reportOrder'];
};

/**
 * Union of all DataLakeApiService action types.
 */
export type DataLakeApiServiceMethodActions =
  DataLakeApiServiceReportOrderAction;
