// The live picture of the screen that the box follows (see feedFollow.ts). Only this file touches the browser's
// screen-capture API. The frames never leave this function's canvas: read, compared, dropped.
import type { Gray } from "../main/pageFollow";
import type { Grabber } from "./feedFollow";

export type ScreenFeed = Grabber & { stop(): void; ok(): boolean };

/** Start the feed of the main display. Resolves null when it can't be had (no permission, an older system):
 *  the caller keeps using screenshots. */
export async function startScreenFeed(src: { id: string; width: number; height: number }): Promise<ScreenFeed | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        // (Electron's screen source, at the display's own pixel size: the follower compares pixel for pixel)
        mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: src.id, minWidth: src.width, maxWidth: src.width, minHeight: src.height, maxHeight: src.height, maxFrameRate: 15 },
      } as unknown as MediaTrackConstraints,
    });
  } catch {
    return null;
  }
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  // One copy of each new frame (the whole screen, full size) is kept in `snap`; every patch a look needs is read
  // out of that copy. Reading the video itself for every patch cost a whole-frame copy each time.
  const snap = document.createElement("canvas");
  const sctx = snap.getContext("2d", { willReadFrequently: true, alpha: false });
  const small = document.createElement("canvas");
  const mctx = small.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!sctx || !mctx) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  let live = true;
  stream.getVideoTracks()[0]?.addEventListener("ended", () => (live = false));
  // a counter of frames the screen has produced (the browser calls back once per new frame)
  let frameNo = 1;
  let seenNo = 0;
  let snapNo = 0;
  type RVFC = { requestVideoFrameCallback?: (cb: () => void) => number };
  const hasRvfc = typeof (video as unknown as RVFC).requestVideoFrameCallback === "function";
  const onFrame = () => {
    frameNo++;
    if (live) (video as unknown as RVFC).requestVideoFrameCallback?.(onFrame);
  };
  if (hasRvfc) (video as unknown as RVFC).requestVideoFrameCallback?.(onFrame);
  const size = () => (live && video.videoWidth > 0 && video.readyState >= 2 ? { w: video.videoWidth, h: video.videoHeight } : null);
  /** The newest frame, copied once. */
  const snapshot = (): boolean => {
    const z = size();
    if (!z) return false;
    if (!hasRvfc) frameNo++; // (no frame counter on this system: every look takes a fresh copy)
    if (snapNo === frameNo && snap.width === z.w && snap.height === z.h) return true;
    try {
      if (snap.width !== z.w || snap.height !== z.h) (snap.width = z.w), (snap.height = z.h);
      sctx.drawImage(video, 0, 0);
      snapNo = frameNo;
      return true;
    } catch {
      return false;
    }
  };
  const toGray = (px: Uint8ClampedArray, w: number, h: number): Gray => {
    const d = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
    return { w, h, d };
  };
  return {
    size,
    ok: () => !!size(),
    changed() {
      if (!hasRvfc) return true;
      const c = frameNo !== seenNo;
      seenNo = frameNo;
      return c;
    },
    gray(rect, outW, outH): Gray | null {
      if (outW < 1 || outH < 1 || !snapshot()) return null;
      try {
        const x = Math.round(rect.x), y = Math.round(rect.y), w = Math.round(rect.w), h = Math.round(rect.h);
        // the same size: its pixels straight out of the copy
        if (outW === w && outH === h) return toGray(sctx.getImageData(x, y, w, h).data, w, h);
        if (small.width !== outW || small.height !== outH) (small.width = outW), (small.height = outH);
        mctx.imageSmoothingEnabled = true;
        mctx.imageSmoothingQuality = "medium";
        mctx.drawImage(snap, x, y, w, h, 0, 0, outW, outH);
        return toGray(mctx.getImageData(0, 0, outW, outH).data, outW, outH);
      } catch {
        return null;
      }
    },
    stop() {
      live = false;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
