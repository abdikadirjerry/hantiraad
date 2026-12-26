import API from "./axios.js";

export async function fetchAdminSubscriptions({
  page = 1,
  limit = 20,
  search = "",
  planCode,
  status,
  accountType,
} = {}) {
  const { data } = await API.get("/admin/subscriptions", {
    params: { page, limit, search: search || undefined, planCode, status, accountType },
  });
  return data;
}

export async function fetchAdminSubscriptionPayments({
  page = 1,
  limit = 20,
  accountId,
  provider,
  outcome,
} = {}) {
  const { data } = await API.get("/admin/subscription-payments", {
    params: { page, limit, accountId, provider, outcome },
  });
  return data;
}
