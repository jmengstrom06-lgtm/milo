import { defaultSeed } from "../fakeD2L/seed";
import { PASSWORD, SERVICE } from "./seed";
import { startFakeMoodle } from "./server";

const moodle = await startFakeMoodle({ port: Number(process.env.FAKE_MOODLE_PORT || 4324) });
console.log(`Fake Moodle is running: ${moodle.url}/webservice/rest/server.php`);
console.log(`Token endpoint: ${moodle.url}/login/token.php. Test login: ${defaultSeed.user.username} / ${PASSWORD}; service: ${SERVICE}.`);
const stop = async () => {
  const writes = moodle.events();
  if (writes.length) console.log(`Writes recorded: ${writes.map(e => `${e.type} ${e.path}`).join(", ")}`);
  await moodle.close();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
