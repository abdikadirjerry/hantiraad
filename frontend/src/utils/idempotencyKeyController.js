function newIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `req-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/**
 * Manages signature-bound Idempotency-Key reuse across retries.
 * A key is cleared only after a definitive server outcome (2xx success or a
 * non-ambiguous 4xx client rejection where no write occurred). On ambiguous
 * failures (network error, timeout, 5xx), the same key is preserved so retries
 * remain idempotent.
 */
export function createIdempotencyKeyController() {
  const pending = new Map();

  return {
    getKey(scope, payload) {
      const signature = JSON.stringify(payload);
      const entry = pending.get(scope);
      if (entry?.signature === signature) return entry.key;
      const key = newIdempotencyKey();
      pending.set(scope, { signature, key });
      return key;
    },
    clear(scope) {
      pending.delete(scope);
    },
    clearAll() {
      pending.clear();
    },
    isAmbiguousError(error) {
      const status = error?.response?.status;
      return !status || status >= 500;
    },
    settle(scope, error = null) {
      if (!error || !this.isAmbiguousError(error)) {
        pending.delete(scope);
      }
    },
  };
}
