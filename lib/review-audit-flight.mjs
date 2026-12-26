// Share only requests admitted before a verification starts. A reader arriving
// during the run may be observing filesystem changes that it did not read yet.
// Queue one new cohort for those readers; never cache a finished result.
export function auditReadFlight(verify) {
  let pending;
  let active;
  let closed = false;

  function schedule() {
    if (closed || active || !pending) return;
    active = new AbortController();
    const { signal } = active;
    setImmediate(async () => {
      if (signal.aborted) return;
      const { resolve, reject } = pending;
      pending = null;
      try {
        resolve(await verify(signal));
      } catch (error) {
        reject(error);
      } finally {
        active = null;
        schedule();
      }
    });
  }

  return {
    read() {
      if (closed) return Promise.reject(new Error('Audit verifier closed'));
      if (!pending) pending = Promise.withResolvers();
      const { promise } = pending;
      schedule();
      return promise;
    },
    close() {
      closed = true;
      const error = new Error('Audit verifier closed');
      pending?.reject(error);
      pending = null;
      active?.abort(error);
    },
  };
}
