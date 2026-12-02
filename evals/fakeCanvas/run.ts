import { startFakeCanvas } from "./server";
import { TOKEN } from "./seed";

const canvas = await startFakeCanvas({ port: Number(process.env.FAKE_CANVAS_PORT || 4322) });
console.log(`Fake Canvas: ${canvas.url}/api/v1/courses\nAuthorization: Bearer ${TOKEN}\nCtrl+C to stop.`);
const stop = async () => {
  const events = canvas.events();
  if (events.length) console.log("Writes recorded:", events.map(e => `${e.type} ${e.path}`).join(", "));
  await canvas.close();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
