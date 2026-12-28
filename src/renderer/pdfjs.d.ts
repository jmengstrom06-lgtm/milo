declare module "pdfjs-dist/build/pdf.min.mjs" {
  type Viewport = { width: number; height: number };
  type Page = { getViewport(o: { scale: number }): Viewport; render(o: { canvasContext: CanvasRenderingContext2D; viewport: Viewport }): { promise: Promise<void> }; cleanup(): void };
  export function getDocument(o: Record<string, unknown>): { promise: Promise<{ numPages: number; getPage(n: number): Promise<Page>; destroy(): Promise<void> }> };
}
declare module "pdfjs-dist/build/pdf.worker.min.mjs";
