// The iPhone, for the tests: what src/mac/native.ts gives, from the test's own hands (globalThis.__phone, test/phone.ts).
const p = () => (globalThis as any).__phone;
export const native = {
  web: false,
  files: null,
  get secure() { const m = p().keychain as Map<string, string>; return { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 1, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { if (v.length > 2048) throw new Error("too long for the Keychain"); m.set(k, v); }, deleteItemAsync: async (k: string) => void m.delete(k) }; },
  get random() { return { getRandomValues: (a: Uint8Array) => p().random(a) }; },
  get pictures() { return p().pictures ?? null; },
  get print() { return p().print ?? null; },
  get sharing() { return p().sharing ?? null; },
  get reminders() { return p().reminders ?? null; },
  get speech() { return p().speech ?? null; },
  get hearing() { return p().hearing ?? null; },
  get network() { return { addNetworkStateListener: (f: unknown) => (p().onNet.push(f), { remove() {} }) }; },
  get device() { return { deviceName: p().name }; },
  reload: async () => { p().reloads++; },
  onFront: (f: unknown) => void p().onFront.push(f),
  onLink: (f: unknown) => void p().onLink.push(f),
};
