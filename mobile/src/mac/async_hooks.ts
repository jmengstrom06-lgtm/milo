// The iPhone's JavaScript can't carry something along through a wait by itself. bigJob.ts, the only one who asks, then goes by the kind of
// each call (jobsByLabel): here nothing is ever carried.
export class AsyncLocalStorage<T> { run<R>(_with: T, f: () => R): R { return f(); } getStore(): T | undefined { return undefined; } }
export default { AsyncLocalStorage };
