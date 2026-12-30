// The Mac serves a small page for its email link; the phone waits for the link through milo-auth (account.ts), so there is nothing to serve.
export const createServer = (): never => { throw new Error("no server on a phone"); };
export default { createServer };
