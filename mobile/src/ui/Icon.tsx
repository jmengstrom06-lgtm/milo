// The Mac's line icons (home/base/Shell.tsx), for the phone.
import Svg, { Path } from "react-native-svg";
import { C } from "./look";
const circle = (x: number, y: number, r: number) => `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const P = {
  plus: "M12 5v14M5 12h14",
  find: `${circle(11, 11, 6.5)}M16 16l4 4`,
  home: "M4 11.5 12 5l8 6.5M6 10v9h12v-9",
  week: "M4 6h16v13.5H4zM4 10.5h16M8.5 3.5V7M15.5 3.5V7",
  box: "M4 8.5l8-4 8 4v7.5l-8 4-8-4zM4 8.5l8 4 8-4M12 12.5V20",
  down: "M7 10l5 5 5-5",
  pen: "M5 19l1-4L16.5 4.5l3 3L9 18z",
  solve: "M5 7h6M8 4v6M14 7h5.5M5.5 14.5l5 5M10.5 14.5l-5 5M14 15.5h5.5M14 18.5h5.5",
  study: "M12 6.5C10 5 7.5 4.5 4 4.5v13c3.5 0 6 .5 8 2 2-1.5 4.5-2 8-2v-13c-3.5 0-6 .5-8 2zM12 6.5v13",
  globe: `${circle(12, 12, 8)}M4 12h16M12 4c5 5 5 11 0 16M12 4c-5 5-5 11 0 16`,
  lib: "M5 4.5v15M10 4.5v15M14 5l4.6 14.2",
  clock: `${circle(12, 12, 8)}M12 7.5V12l3 2`,
  gear: `${circle(12, 12, 2.8)}M12 3.5v2.5M12 18v2.5M3.5 12H6M18 12h2.5M6 6l1.8 1.8M16.2 16.2 18 18M6 18l1.8-1.8M16.2 7.8 18 6`,
  menu: "M4 8h16M4 16h11",
  mac: "M3.5 5h17v11.5h-17zM9 20h6M12 16.5V20",
  mic: "M9 6.5a3 3 0 0 1 6 0v4.500a3 3 0 0 1-6 0zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5",
  up: "M12 19V5M6 11l6-6 6 6",
  toEnd: "M12 5v14M6 13l6 6 6-6",
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  x: "M6 6l12 12M18 6 6 18",
  check: "M5 12.5l4.5 4.5L19 7.5",
  file: "M19 11.5l-7.3 7.3a4.6 4.6 0 0 1-6.5-6.5l8-8a3.1 3.1 0 0 1 4.4 4.4l-8 8a1.5 1.5 0 0 1-2.200-2.200l7.300-7.300",
  dots: `${circle(6, 12, 1)}${circle(12, 12, 1)}${circle(18, 12, 1)}`,
  voice: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
  talk: "M4.5 5.500h15v11H10l-3.500 3.300v-3.300h-2z",
  page: "M7 4h7l4 4v12H7zM14 4v4h4M10 12h5M10 15.5h5",
  cards: "M4.5 8h11v11h-11zM8 8V5h11v11h-3.5",
  done: "M5 4.5h14v15H5zM9 12l2.2 2.2L15.5 10",
  image: "M4 5h16v14H4zM4 16l4.500-4.500 4 4 2.500-2.500 5 4.500",
  grid: "M4.5 5.5h15v13h-15zM4.5 10h15M10 5.5v13",
  slides: "M3.5 5h17v11h-17zM12 16v4M8.5 20h7M7.5 12.5l3-3 2.5 2 3.5-3.5",
  camera: `M4 8h3.500l1.500-2.500h6L16.500 8H20v11H4z${circle(12, 13.2, 3.2)}`,
  copy: "M8.5 8.500h11v11h-11zM5.500 15.500h-1v-11h11v1",
  share: "M12 15V4M8 7.500 12 4l4 3.500M7 11H5v9h14v-9h-2",
  speak: "M4 9.500v5h3.500L12 18.500v-13L7.500 9.500zM15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11",
  flag: "M6 20.500V4.500h12l-2.500 4 2.500 4H6",
  again: "M19 12a7 7 0 1 1-2.300-5.200M19.500 4v4h-4",
  trash: "M5 7h14M9.500 7V4.500h5V7M7 7l.8 12.500h8.400L17 7M10.500 10.500v5.500M13.500 10.500v5.500",
  folder: "M4 6h5.500l2 2.500H20v10H4z",
  bell: "M12 4.500a5 5 0 0 0-5 5v4L5.500 16.500h13L17 13.500v-4a5 5 0 0 0-5-5zM10 19.500h4",
  bolt: "M13 4 6 13.500h5L10.500 20 18 10.500h-5.500z",
  lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3",
  person: `${circle(12, 8.5, 3.5)}M5 19.500c.8-4 3.300-6 7-6s6.200 2 7 6`,
  out: "M10 5H5v14h5M14 8l4 4-4 4M18 12H9.500",
  link: "M10 14a3.500 3.500 0 0 0 5 0l3-3a3.500 3.500 0 0 0-5-5l-1 1M14 10a3.500 3.500 0 0 0-5 0l-3 3a3.500 3.500 0 0 0 5 5l1-1",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  note: "M6 4.500h12v15H6zM9 9h6M9 12.500h6M9 16h3.500",
  eye: `M3.500 12c2.500-4 5.300-6 8.500-6s6 2 8.500 6c-2.500 4-5.300 6-8.500 6s-6-2-8.500-6z${circle(12, 12, 2.6)}`,
} as const;
export type IconName = keyof typeof P;
export const Icon = ({ k, size = 22, c = C.text, w = 1.7 }: { k: IconName; size?: number; c?: string; w?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path d={P[k]} stroke={c} strokeWidth={w} strokeLinecap="square" strokeLinejoin="miter" />
  </Svg>
);
/** Aevos's own small mark, as in the Mac's sidebar. */
export const Mark = ({ size = 26 }: { size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 32 32">
    <Path d="M5 4H19V11.500H27V28H5Z" fill="#8f6bff" />
    <Path d="M10 14.500L13.400 15V21H10ZM18.300 16.800L21.700 16.300V21H18.300Z" fill="#0b0910" />
    <Path d="M21.500 4.500V9H26" fill="none" stroke="#e4d9ff" strokeWidth="2.2" />
  </Svg>
);
