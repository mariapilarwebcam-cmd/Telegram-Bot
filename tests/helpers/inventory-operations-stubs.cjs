// Stubs inertes de la Etapa 3.2 para arneses legacy de la ruta de imagen.
// Con el interruptor inactivo, prepareTokenImageOperation devuelve 'disabled' y la
// ruta debe seguir exactamente el camino anterior (consumo y reembolso legacy).
function inertOperations() {
  return {
    buildRequestFingerprint: parts => parts.map(part => String(part)).join('|'),
    consumeForOperation: async () => ({ kind: 'unavailable' }),
    failOperation: async () => {},
    markGenerated: async () => {},
    markProviderFinished: async () => {},
    markProviderStarted: async () => ({ kind: 'not_pending' }),
    markReview: async () => {},
    markStored: async () => {},
    startOperation: async () => ({ kind: 'pending' }),
    InventoryOperationError: class InventoryOperationError extends Error {
      constructor(code) { super(code); this.code = code }
    },
  }
}

function inertHttp() {
  return {
    isInventoryOperationsEnabled: async () => false,
    lookupTokenImageOperation: async () => null,
    reconcileTokenImageOperation: async () => ({ status: 409, body: { error: 'operation_unknown' } }),
    releaseFailedTokenImageQuota: async () => {},
    prepareTokenImageOperation: async () => ({ kind: 'disabled' }),
    replayForOperation: () => null,
    repetitionConflictResponse: () => ({ status: 409, body: { error: 'idempotency_conflict' } }),
    operationErrorResponse: () => ({ status: 500, body: { error: 'inventory_operation_failed' } }),
    publishImageOperation: async () => ({ kind: 'already_published' }),
    publishPreparedImageOperation: async () => ({ kind: 'already_published' }),
    beginProviderAttempt: async () => false,
    recordProviderFinished: async () => {},
    recordGenerated: async () => {},
    recordStoredImage: async () => {},
    recordDelivered: async () => {},
    resolveOperationFailure: async () => 'final',
  }
}

module.exports = { inertHttp, inertOperations }
