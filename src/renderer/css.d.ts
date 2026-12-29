// Lets main.tsx load stylesheets lazily (overlay vs Home base).
declare module "*.css";
// Milo's character art (Vite turns each import into a URL).
declare module "*.webp" {
  const url: string;
  export default url;
}

declare module "*.webp?inline" {
  /** the picture itself, as a data: address */
  const src: string;
  export default src;
}
