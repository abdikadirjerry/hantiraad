export function isValidDateInput(value) {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function sanitizePaymentFilters(filters) {
  const next = { ...filters };
  if (!isValidDateInput(next.fromDate)) next.fromDate = "";
  if (!isValidDateInput(next.toDate)) next.toDate = "";
  if (next.fromDate && next.toDate && next.fromDate > next.toDate) {
    return { valid: false, filters: next };
  }
  return { valid: true, filters: next };
}

export async function executeWithSingleFlightLock(lockRef, fn) {
  if (lockRef.current) return { skipped: true, value: undefined };
  lockRef.current = true;
  try {
    return { skipped: false, value: await fn() };
  } finally {
    lockRef.current = false;
  }
}

export async function loadPropertyFinanceData({
  accountId,
  canManageFinance,
  canTransfer,
  paymentPage,
  filters,
  listPayments,
  listArchives,
  listTransfers,
}) {
  const { valid: datesValid, filters: safeFilters } = sanitizePaymentFilters(filters);
  const paymentsPromise =
    !canManageFinance || !datesValid
      ? Promise.resolve(null)
      : listPayments(accountId, paymentPage, safeFilters);

  const [paymentsResult, archivesResult, transfersResult] = await Promise.allSettled([
    paymentsPromise,
    listArchives(accountId),
    canTransfer ? listTransfers(accountId) : Promise.resolve({ data: { transfers: [] } }),
  ]);

  return { datesValid, paymentsResult, archivesResult, transfersResult };
}

export async function runChildMutationAndRefresh({
  lockRef,
  kind,
  accountId,
  paymentId,
  body,
  idempotency,
  scope,
  createAdjustment,
  createRefund,
  refreshRelated,
  refreshList,
}) {
  return executeWithSingleFlightLock(lockRef, async () => {
    const idempotencyKey = idempotency.getKey(scope, body);
    if (kind === "adjustment") {
      await createAdjustment(accountId, paymentId, body, idempotencyKey);
    } else {
      await createRefund(accountId, paymentId, body, idempotencyKey);
    }
    idempotency.settle(scope, null);

    const [relatedRefresh, listRefresh] = await Promise.allSettled([
      refreshRelated(),
      refreshList(),
    ]);

    return {
      mutated: true,
      idempotencyKey,
      relatedRefresh,
      listRefresh,
    };
  });
}
