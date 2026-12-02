import { CLIENT_ID, CLIENT_PASSWORD } from "./seed";
import { startFakeBlackboard } from "./server";

const blackboard = await startFakeBlackboard({ port: Number(process.env.FAKE_BLACKBOARD_PORT || 4323) });
console.log(`Fake Blackboard Learn is running: ${blackboard.url}/learn/api/public/v1`);
console.log(`OAuth test client: ${CLIENT_ID} / ${CLIENT_PASSWORD}. Ctrl+C to stop.`);
const stop = async () => {
  const writes = blackboard.events();
  if (writes.length) console.log(`Writes recorded: ${writes.map(e => `${e.type} ${e.path}`).join(", ")}`);
  await blackboard.close();
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
