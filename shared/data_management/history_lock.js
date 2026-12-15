// Hold the origin-wide lock only across the storage read, merge and write.
// Each extension page and the service worker have separate JS module instances.
let pendingWrite = null;

export async function withHistoryWriteLock(operation) {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request === 'function') {
        return locks.request('gemini-nexus-history', () => operation());
    }

    // Keep same-context writes ordered on runtimes without Web Locks.
    const run = pendingWrite
        ? pendingWrite.then(operation, operation)
        : Promise.resolve(operation());
    pendingWrite = run;
    try {
        return await run;
    } finally {
        if (pendingWrite === run) pendingWrite = null;
    }
}
