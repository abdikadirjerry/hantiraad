import API from "./axios.js";
import { accountRequestConfig } from "./accountContext.js";

export async function requestVerificationBadge(accountId) {
  const { data } = await API.post(
    "/verification-requests",
    {},
    accountRequestConfig(accountId),
  );
  return data;
}

export async function fetchAdminVerificationRequests({ page = 1, limit = 20 } = {}) {
  const { data } = await API.get("/admin/verification-requests", {
    params: { page, limit },
  });
  return data;
}

export async function reviewUserVerification(
  userId,
  { action, reason, requestId, accountId } = {},
) {
  const body = { action };
  if (reason !== undefined && reason.trim() !== "") body.reason = reason.trim();
  if (requestId) body.requestId = requestId;
  if (accountId) body.accountId = accountId;

  const { data } = await API.patch(
    `/admin/users/${encodeURIComponent(userId)}/verification`,
    body,
  );
  return data;
}
