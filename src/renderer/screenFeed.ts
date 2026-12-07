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
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true, alpha: false });
  if (!ctx) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  let live = true;
  stream.getVideoTracks()[0]?.addEventListener("ended", () => (live = false));
  const size = () => (live && video.videoWidth > 0 && video.readyState >= 2 ? { w: video.videoWidth, h: video.videoHeight } : null);
  return {
    size,
    ok: () => !!size(),
    gray(rect, outW, outH): Gray | null {
      if (!size() || outW < 1 || outH < 1) return null;
      try {
        if (canvas.width !== outW || canvas.height !== outH) (canvas.width = outW), (canvas.height = outH);
        ctx.imageSmoothingEnabled = outW !== Math.round(rect.w) || outH !== Math.round(rect.h);
        ctx.imageSmoothingQuality = "medium";
        ctx.drawImage(video, rect.x, rect.y, rect.w, rect.h, 0, 0, outW, outH);
        const px = ctx.getImageData(0, 0, outW, outH).data;
        const d = new Uint8Array(outW * outH);
        for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = (px[j] * 77 + px[j + 1] * 150 + px[j + 2] * 29) >> 8;
        return { w: outW, h: outH, d };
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
