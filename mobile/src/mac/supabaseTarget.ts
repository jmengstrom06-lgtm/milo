// Which server the phone talks to: Milo's TEST copy unless the build says another one. The live one is refused here until Jake
// says so (docs/phone.md). The anon key is public by design: it can only do what row-level security allows a signed-in student.
const TEST = "https://vtzzoadknvgwgqbnwxkm.supabase.co";
const TEST_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZ0enpvYWRrbnZnd2dxYm53eGttIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwODc2MTAsImV4cCI6MjExMTY2MzYxMH0.y8kleIy6bhUg25Ydg5RwYSLCspbat8oBffPrrAA2bvE";
const LIVE = "ptfvptkhzxnpvdhgnfcp";
export function target(url: string, anon: string) {
  const claims = (() => { try { return atob((anon.split(".")[1] ?? "").replace(/-/g, "+").replace(/_/g, "/")); } catch { return ""; } })();
  if (`${url} ${anon} ${claims}`.toLowerCase().includes(LIVE)) throw new Error("This build points at the live server. The phone app uses the test server only.");
  return { mode: "production" as const, url: url.replace(/\/+$/, ""), anon, ref: null, offline: false };
}
export const resolveSupabaseTarget = () => target(process.env.EXPO_PUBLIC_AEVOS_SERVER || TEST, process.env.EXPO_PUBLIC_AEVOS_ANON || TEST_ANON);
