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

export async function exportAdminSubscriptionPaymentsCsv({
  accountId,
  provider,
  outcome,
  from,
  to,
} = {}) {
  try {
    const response = await API.get("/admin/subscription-payments/export", {
      params: {
        accountId: accountId || undefined,
        provider: provider || undefined,
        outcome: outcome || undefined,
        from: from || undefined,
        to: to || undefined,
      },
      responseType: "blob",
    });
    const disposition = response?.headers?.["content-disposition"] || "";
    const match = /filename="?([^";\n]+)"?/i.exec(disposition);
    return {
      blob: response.data,
      filename: match?.[1] || "hantiraad-subscription-payments.csv",
    };
  } catch (error) {
    // Axios returns error bodies as a Blob when responseType is "blob".
    // Decode JSON error payloads so code-based localized errors work properly.
    const data = error?.response?.data;
    if (data && typeof data.text === "function") {
      try {
        const parsed = JSON.parse(await data.text());
        if (parsed && typeof parsed === "object") {
          error.response = { ...error.response, data: parsed };
        }
      } catch {
        // Leave original error intact when body is not JSON.
      }
    }
    throw error;
  }
}
