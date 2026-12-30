// The way in for Apple's reviewer, who gets no email and has no Mac: this address on the sign-in page, with any 6 numbers, shows the made-up
// student (demo.ts) on this phone until they leave. Nothing is asked of a server and nothing goes to the AI: the real engine isn't even
// started. What was on the phone before stays as it is, unseen, and is there again after.
import { disk } from "../mac/disk";
const FLAG = "/data/.demo";
export const REVIEW = "review@aevos.app";
export const isReview = (email: string) => email.trim().toLowerCase() === REVIEW;
/** Ask after disk.ready(). */
export const reviewing = () => disk.what(FLAG) === "file";
export function setReview(on: boolean): void {
  if (on) disk.mkdir("/data"), disk.write(FLAG, "1");
  else if (reviewing()) disk.remove(FLAG);
}
