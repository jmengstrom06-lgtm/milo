// The live picture of the screen that the box follows (see feedFollow.ts). Only this file touches the browser's
// screen-capture API. The frames never leave this function's canvas: read, compared, dropped.
import type { Gray } from "../main/pageFollow";
import type { Grabber } from "./feedFollow";

export type ScreenFeed = Grabber & { stop(): void; ok(): boolean };

/** Start the feed of the main display. Resolves null when it can't be had (no permission, an older system):
 *  the caller keeps using screenshots. */
/** One screen stream at a given size, playing in a video element. */
async function openStream(id: string, width: number, height: number, fps: number): Promise<{ stream: MediaStream; video: HTMLVideoElement } | null> {
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { mandatory: { chromeMediaSource: "desktop", chromeMediaSourceId: id, minWidth: width, maxWidth: width, minHeight: height, maxHeight: height, maxFrameRate: fps } } as unknown as MediaTrackConstraints,
    });
    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    return { stream, video };
  } catch {
    stream?.getTracks().forEach((t) => t.stop()); // (opened but it can't play: never left capturing)
    return null;
  }
}
/** The small copy of the screen is this fraction of its size (the quick looks read a quarter-size patch). */
const SMALL = 0.25;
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
  // A second, quarter-size stream of the same screen for the quick looks. Dec 7, Jake's Mac: every quick look
  // copied a whole full-size frame (24 ms each, 18% of a core) just to read a small patch out of it. A quarter-size
  // frame is a sixteenth of the pixels. If it can't be had, the quick looks use the full-size one as before.
  const low = await openStream(src.id, Math.round(src.width * SMALL), Math.round(src.height * SMALL), 15);
  // (every way out below that gives up stops BOTH streams: a capture nothing can stop keeps the Mac's recording
  // indicator on. Dec 8 review.)
  const stopLow = () => {
    low?.stream.getTracks().forEach((t) => t.stop());
    if (low) low.video.srcObject = null;
  };
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  try {
    await video.play();
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    stopLow();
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
    stopLow();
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
    ...(low
      ? {
          peek(rect: { x: number; y: number; w: number; h: number }, outW: number, outH: number): Gray | null {
            const z = size();
            const lv = low.video;
            if (!z || outW < 1 || outH < 1 || lv.videoWidth < 8 || lv.readyState < 2) return null;
            try {
              // only the patch asked for, straight from the small stream at the size asked for: no whole-frame copy
              const kx = lv.videoWidth / z.w, ky = lv.videoHeight / z.h;
              const x = Math.round(rect.x * kx), y = Math.round(rect.y * ky), w = Math.max(1, Math.round(rect.w * kx)), h = Math.max(1, Math.round(rect.h * ky));
              if (small.width !== outW || small.height !== outH) (small.width = outW), (small.height = outH);
              mctx.imageSmoothingEnabled = true;
              mctx.drawImage(lv, x, y, w, h, 0, 0, outW, outH);
              return toGray(mctx.getImageData(0, 0, outW, outH).data, outW, outH);
            } catch {
              return null;
            }
          },
        }
      : {}),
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
      low?.stream.getTracks().forEach((t) => t.stop());
      if (low) low.video.srcObject = null;
      video.srcObject = null;
    },
  };
}
