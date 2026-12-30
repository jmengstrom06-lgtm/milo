// No threads of our own on a phone. What needs one says so (mathcheck.ts: "sandbox unavailable"); PDFs are read in pdfText.ts here.
export class Worker { constructor() { throw new Error("no worker threads on a phone"); } }
export const parentPort = null, workerData = null;
export default { Worker, parentPort, workerData };
