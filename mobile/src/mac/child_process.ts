// The Mac asks its own tools (textutil, sips) for help with old kinds of files. A phone has none: the caller hears that it failed.
export const execFile = (_c: string, _a: string[], _o: unknown, done: (e: Error | null, out: string) => void) => void setTimeout(() => done(new Error("not on a phone"), ""), 0);
export const spawn = (): never => { throw new Error("not on a phone"); };
export default { execFile, spawn };
