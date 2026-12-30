// Where a link that opens the app goes. The core reads the sign-in link and what was shared by itself; here they only get a page.
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  try {
    if (/expo-sharing/.test(path)) return "/shared";
    if (/^(?:[a-z.]+:)?\/*auth\b/i.test(path) || /[?#&](?:access_token|token_hash|code)=/.test(path)) return "/";
    return path;
  } catch {
    return "/";
  }
}
