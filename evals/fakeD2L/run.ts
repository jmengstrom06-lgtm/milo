// `npm run fake-d2l`: start the fake D2L on port 4321 so you can click around it in a browser.
// Any username and password work. Ctrl+C stops it.
import { startFakeD2L } from "./server";

const port = Number(process.env.FAKE_D2L_PORT || 4321);
const d2l = await startFakeD2L({ port });
console.log(`Fake D2L is running: ${d2l.url}/d2l/home`);
console.log("Sign in with any username and password. Ctrl+C to stop.");
const stop = async () => {
  const ev = d2l.events();
  if (ev.length) console.log(`Writes recorded this run: ${ev.map((e) => `${e.type} ${e.path}`).join(", ")}`);
  await d2l.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
