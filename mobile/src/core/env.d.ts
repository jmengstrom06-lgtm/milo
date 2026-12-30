declare module "react-dom/server.browser" {
  export function renderToStaticMarkup(el: import("react").ReactNode): string;
}
// The Mac's files are written for Node's timers, which can be let go of. Here a timer is a number.
interface Number { unref(): void }
