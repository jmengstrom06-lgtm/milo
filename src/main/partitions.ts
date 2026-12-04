// Where web pages inside Milo keep their cookies and storage. Two separate jars that never share anything.
// Pure constants (no Electron), so the React UI can use them too.

/** The student's school sign-in (D2L and the school login). Kept on disk so the sign-in survives restarts.
 *  The name is from before the split; it stays the same so students who already signed in stay signed in. */
export const SCHOOL_PARTITION = "persist:milo-research";

/** Web pages Milo shows from research. Memory only (no "persist:"), so nothing is kept after Milo quits,
 *  and it never sees the school sign-in. */
export const WEB_PARTITION = "milo-web";

/** The only partitions a <webview> may use. */
export const WEBVIEW_PARTITIONS: readonly string[] = [SCHOOL_PARTITION, WEB_PARTITION];

/** Hosts that belong to the school sign-in (D2L and the login services schools use). Their cookies are the
 *  sign-in: kept for 14 days and never cleared by Milo's tidy-up. */
export const SCHOOL_HOSTS = /brightspace|d2l|desire2learn|okta|microsoftonline|login\.live|duosecurity/i;
