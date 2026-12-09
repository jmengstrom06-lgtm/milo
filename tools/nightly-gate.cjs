// The nightly gate's look-back: a scheduled start skips if an earlier nightly on main already ran since
// this time. Plain Node, no install. Usage: node tools/nightly-gate.cjs since   (prints YYYY-MM-DDTHH:MM:SSZ)
//
// Why not just "5 hours ago": GitHub's cron is best-effort and has fired the 08:13 UTC start about 9 hours late
// (Dec 3-5 2026, ~17:00 UTC), after a nightly started by hand at ~09:50 UTC. A 5-hour window missed that run, so a
// second nightly ran the same day. Now: the earlier of 5 hours ago and midnight today in Chicago (the day the
// nightly's budget and plan use). A day with no nightly yet still runs when the late start comes.
const TZ = "America/Chicago";

// Chicago wall clock at instant t, as if it were UTC (ms)
function wallMs(t) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(new Date(t))
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
}

// the instant today's Chicago date began
function chicagoMidnight(now) {
  const w = new Date(wallMs(now));
  const t0 = Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate());
  let t = t0 - (wallMs(t0 + 6 * 3600e3) - (t0 + 6 * 3600e3)); // first guess: the offset in the early morning
  t = t0 - (wallMs(t) - t); // then the offset at midnight itself (DST changes at 2am, never at midnight)
  return t;
}

function since(now = Date.now()) {
  const t = Math.min(now - 5 * 3600e3, chicagoMidnight(now));
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");
}

module.exports = { since, chicagoMidnight };

if (require.main === module) {
  if (process.argv[2] !== "since") {
    console.error("usage: node tools/nightly-gate.cjs since");
    process.exit(2);
  }
  process.stdout.write(since() + "\n");
}
