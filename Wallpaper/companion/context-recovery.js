const RECOVERY_WAIT_MS = 8000;

// Count only uninterrupted visible, awake time; a sleeping GPU needs no recovery work.
export function createContextRecovery({ fallback, restore, reload, claimReload, report, wait = RECOVERY_WAIT_MS }) {
  let lost = false;
  let since = null;
  let attemptedRestore = false;
  let exhausted = false;

  return {
    lose() {
      if (lost) return;
      lost = true;
      since = null;
      attemptedRestore = false;
      exhausted = false;
      fallback();
      report('contextLost');
    },
    restored() {
      if (!lost) return false;
      lost = false;
      since = null;
      report('contextRestored');
      return true;
    },
    check(now, active) {
      if (!lost || !active) {
        since = null;
        return;
      }
      if (exhausted) return;
      if (since === null) since = now;
      if (now - since < wait) return;
      since = now;
      if (!attemptedRestore) {
        attemptedRestore = true;
        report('contextRestoreRequested');
        try { restore(); } catch { report('contextRestoreFailed'); }
      } else {
        exhausted = true;
        if (claimReload()) {
          report('contextReload');
          reload();
        } else report('contextRecoveryExhausted');
      }
    }
  };
}

// The same origin survives reload. If storage is unavailable, retain the visible fallback.
export function claimContextReload(storage, key, now = Date.now()) {
  try {
    const previous = storage.getItem(key);
    if (previous !== null && now - Number(previous) < 5 * 60 * 1000) return false;
    storage.setItem(key, String(now));
    return storage.getItem(key) === String(now);
  } catch { return false; }
}
