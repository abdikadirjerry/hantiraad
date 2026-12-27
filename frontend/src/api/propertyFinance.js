import API from "./axios.js";
import { accountRequestConfig } from "./accountContext.js";

export const listPropertyPayments = (accountId, page = 1, filters = {}) => {
  const params = { page, limit: 25 };
  for (const field of ["propertyId", "paymentMethod", "transactionType", "fromDate", "toDate"]) {
    if (filters?.[field]) params[field] = filters[field];
  }
  return API.get("/property-transactions", { params, ...accountRequestConfig(accountId) });
};
export const createPropertyPayment = (accountId, body, key) => API.post("/property-transactions", body, accountRequestConfig(accountId, { headers: { "Idempotency-Key": key } }));
export const relatedPropertyRecords = (accountId, paymentId, page = 1) => API.get(`/property-transactions/${paymentId}/adjustments-refunds?page=${page}&limit=50`, accountRequestConfig(accountId));
export const createPropertyAdjustment = (accountId, paymentId, body, key) => API.post(`/property-transactions/${paymentId}/adjustments`, body, accountRequestConfig(accountId, { headers: { "Idempotency-Key": key } }));
export const createPropertyRefund = (accountId, paymentId, body, key) => API.post(`/property-transactions/${paymentId}/refunds`, body, accountRequestConfig(accountId, { headers: { "Idempotency-Key": key } }));
export const listPropertyTransfers = (accountId) => API.get("/property-transfers?limit=100", accountRequestConfig(accountId));
export const initiatePropertyTransfer = (accountId, body, key) => API.post("/property-transfers", body, accountRequestConfig(accountId, { headers: { "Idempotency-Key": key } }));
export const acceptPropertyTransfer = (accountId, transferId) => API.post(`/property-transfers/${transferId}/accept`, {}, accountRequestConfig(accountId));
export const rejectPropertyTransfer = (accountId, transferId) => API.post(`/property-transfers/${transferId}/reject`, {}, accountRequestConfig(accountId));
export const archiveProperty = (accountId, propertyId) => API.delete(`/properties/${propertyId}`, accountRequestConfig(accountId));
export const listArchivedProperties = (accountId) => API.get("/properties/agent/archived-properties", accountRequestConfig(accountId));
