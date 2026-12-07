import type { SVGProps } from "react";

const PATHS: Record<string, string> = {
  minus: "M5 11h14v2H5z",
  monitor: "M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-7v2h3v2H7v-2h3v-2H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v9h16V6H4z",
  zoomOut: "M10.5 3a7.5 7.5 0 1 0 4.55 13.46l4.24 4.24 1.42-1.42-4.24-4.24A7.5 7.5 0 0 0 10.5 3zm0 2a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11zM7.5 9.75h6v1.5h-6z",
  fit: "M3 3h6v2H5v4H3V3zm12 0h6v6h-2V5h-4V3zM3 15h2v4h4v2H3v-6zm16 0h2v6h-6v-2h4v-4zM8 11h8v2H8z",
  realtime: "M5.6 5L12.6 12l-7 7L4.2 17.6 9.8 12 4.2 6.4 5.6 5zm6 0l7 7-7 7-1.4-1.4 5.6-5.6-5.6-5.6L11.6 5z",
  vline: "M11 2h2v20h-2z",
  more: "M5 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z",
  autoScale: "M11 2l4 4h-3v4h-2V6H7l4-4zm0 20l-4-4h3v-4h2v4h3l-4 4zM3 11h18v2H3z",
  reset: "M12 4a8 8 0 0 1 7.75 6h-2.1A6 6 0 1 0 18 13h2a8 8 0 1 1-8-9zm5-1l4 4-4 4V3z",
  power: "M11 2h2v10h-2zM6.3 5.3l1.4 1.4A7 7 0 1 0 16.3 6.7l1.4-1.4A9 9 0 1 1 6.3 5.3z",
  sliders: "M4 6h9v2H4zm13 0h3v2h-3zm-3-2h2v6h-2zM4 16h3v2H4zm7 0h9v2h-9zm-3-2h2v6H8z",
  palette: "M12 3a9 9 0 0 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A4.6 4.6 0 0 0 22 9.8C22 6 17.5 3 12 3zM6.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z",
  panelRight: "M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v12h9V6H5zm11 0v12h3V6h-3z",
  search: "M10.5 3a7.5 7.5 0 1 0 4.55 13.46l4.24 4.24 1.42-1.42-4.24-4.24A7.5 7.5 0 0 0 10.5 3zm0 2a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z",
  plus: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6V5z",
  x: "M6.4 5L12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4 6.4 5z",
  layers: "M12 3l9 4.5-9 4.5-9-4.5L12 3zm0 7.9l7.6-3.8L21 8l-9 4.5L3 8l1.4-1zM3 12l9 4.5 9-4.5 1.5 1L12 18 1.5 13 3 12z",
  pencil: "M4 16.9L15.3 5.6l2.1 2.1L6.1 19H4v-2.1zM17.4 3.5l1.5-1.5 2.1 2.1-1.5 1.5-2.1-2.1z",
  trash: "M6 7h12v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V7zm3-4h6l1 2h4v2H4V5h4l1-2z",
  lock: "M12 2a4 4 0 0 1 4 4v2h1a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h1V6a4 4 0 0 1 4-4zm0 2a2 2 0 0 0-2 2v2h4V6a2 2 0 0 0-2-2zm0 9a2 2 0 0 0-1 3.73V19h2v-2.27A2 2 0 0 0 12 13z",
  eye: "M12 5c5 0 9 4.5 10 7-1 2.5-5 7-10 7S3 14.5 2 12c1-2.5 5-7 10-7zm0 2c-3.3 0-6.3 2.6-7.6 5 1.3 2.4 4.3 5 7.6 5s6.3-2.6 7.6-5C18.3 9.6 15.3 7 12 7zm0 1.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z",
  copy: "M8 3h9a3 3 0 0 1 3 3v9h-2V6a1 1 0 0 0-1-1H8V3zM5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z",
  camera: "M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zm8 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8z",
  maximize: "M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4V4zM4 14h2v4h4v2H4v-6zm16 0v6h-6v-2h4v-4h2z",
  refresh: "M12 5V2L7 6l5 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7z",
  trend: "M3 19.6L19.6 3 21 4.4 4.4 21 3 19.6zM2 20a2 2 0 1 0 4 0 2 2 0 0 0-4 0zm16-16a2 2 0 1 0 4 0 2 2 0 0 0-4 0z",
  hline: "M2 11h20v2H2z",
  shapes: "M4 4h16v16H4V4zm2 2v12h12V6H6z",
  channelTool: "M3 14.6L14.6 3 16 4.4 4.4 16 3 14.6zM8 19.6L19.6 8 21 9.4 9.4 21 8 19.6z",
  fib: "M3 4h18v2H3V4zm0 5h18v1.5H3V9zm0 4.5h18V15H3v-1.5zM3 18h18v2H3v-2z",
  gann: "M4 4h16v16H4V4zm2 2v12h12V6H6zm.3 10.3l9.9-9.9 1.4 1.4-9.9 9.9-1.4-1.4z",
  pattern: "M2 17l5-8 4 5 4-9 5 7-1.6 1.2L15 9.4 11 18l-4-5-3.4 5.2L2 17z",
  text: "M5 4h14v4h-2V6h-4v12h2v2H9v-2h2V6H7v2H5V4z",
  ruler: "M2.5 15.5L15.5 2.5 21.5 8.5 8.5 21.5 2.5 15.5zm3.6-.1l1.1 1.1 1.4-1.4-1.1-1.1-1.4 1.4zm3-3l1.1 1.1 1.4-1.4-1.1-1.1-1.4 1.4zm3-3l1.1 1.1 1.4-1.4-1.1-1.1-1.4 1.4z",
  position: "M4 4h16v7H4V4zm0 9h16v7H4v-7zm2-7v3h12V6H6z",
  tree: "M4 4h6v4H4V4zm0 12h6v4H4v-4zm10-6h6v4h-6v-4zM7 8h2v8H7V8zm2 3h5v2H9v-2z",
  undo: "M8 5L3 10l5 5v-4h6a4 4 0 0 1 0 8h-3v2h3a6 6 0 0 0 0-12H8V5z",
  redo: "M16 5l5 5-5 5v-4h-6a4 4 0 0 0 0 8h3v2h-3a6 6 0 0 1 0-12h6V5z",
  magnet: "M6 3h4v8a2 2 0 0 0 4 0V3h4v8a6 6 0 0 1-12 0V3zm0 0v3h4V3H6zm8 0v3h4V3h-4z",
  bell: "M12 2a6 6 0 0 1 6 6v4l2 3v1H4v-1l2-3V8a6 6 0 0 1 6-6zm0 18a3 3 0 0 1-3-3h6a3 3 0 0 1-3 3z",
  wallet: "M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1h2v10H5a2 2 0 0 1-2-2V7zm14 4a2 2 0 1 0 0 4 2 2 0 0 0 0-4z",
  flask: "M9 3h6v2h-1v5l5 8a2 2 0 0 1-1.7 3H6.7A2 2 0 0 1 5 18l5-8V5H9V3z",
  book: "M5 3h13a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v13h12V5H5z",
  calendar: "M7 2h2v2h6V2h2v2h3v18H4V4h3V2zM6 9v11h12V9H6z",
  activity: "M3 12h4l3-7 4 14 3-7h4v2h-2.6l-4.2 9.8-4-14L8.6 14H3v-2z",
  gauge: "M12 3a9 9 0 0 1 9 9 8.9 8.9 0 0 1-2 5.7l-1.6-1.3A7 7 0 1 0 6.6 16.4L5 17.7A8.9 8.9 0 0 1 3 12a9 9 0 0 1 9-9zm4.3 4.3l-5 5a2 2 0 1 0 1.4 1.4l5-5-1.4-1.4z",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm9 4l-2.1-.6a7 7 0 0 0-.7-1.7l1.1-1.9-1.4-1.4-1.9 1.1a7 7 0 0 0-1.7-.7L14 5h-2l-.6 2.1a7 7 0 0 0-1.7.7L7.8 6.7 6.4 8.1l1.1 1.9a7 7 0 0 0-.7 1.7L5 12v2l2.1.6a7 7 0 0 0 .7 1.7l-1.1 1.9 1.4 1.4 1.9-1.1a7 7 0 0 0 1.7.7L10 19h2l.6-2.1a7 7 0 0 0 1.7-.7l1.9 1.1 1.4-1.4-1.1-1.9a7 7 0 0 0 .7-1.7L21 14v-2z",
  sun: "M12 17a5 5 0 1 1 0-10 5 5 0 0 1 0 10zM11 1h2v3h-2V1zm0 19h2v3h-2v-3zM1 11h3v2H1v-2zm19 0h3v2h-3v-2zM4.2 5.6l1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1zm12.1 12.1l1.4-1.4 2.1 2.1-1.4 1.4-2.1-2.1zM18.4 4.2l1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1zM6.3 16.3l1.4 1.4-2.1 2.1-1.4-1.4 2.1-2.1z",
  moon: "M12 3a9 9 0 1 0 9 9c0-.4 0-.8-.1-1.2A7 7 0 0 1 12 3z",
  download: "M11 3h2v10.2l3.6-3.6 1.4 1.4-6 6-6-6 1.4-1.4L11 13.2V3zM5 19h14v2H5v-2z",
  star: "M12 2l3 6.6 7 .9-5.2 4.9 1.4 7-6.2-3.5L5.8 21.4l1.4-7L2 9.5l7-.9L12 2z",
  chevronDown: "M6.4 8.6L12 14.2l5.6-5.6L19 10l-7 7-7-7 1.4-1.4z",
  chart: "M3 3h2v16h16v2H3V3zm5 12V9h2v6H8zm4 0V5h2v10h-2zm4 0v-3h2v3h-2z",
  grid: "M3 3h8v8H3V3zm10 0h8v8h-8V3zM3 13h8v8H3v-8zm10 0h8v8h-8v-8z",
  crosshair: "M11 2h2v6h-2V2zm0 14h2v6h-2v-6zM2 11h6v2H2v-2zm14 0h6v2h-6v-2zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  arrowUp: "M12 4l7 8h-4v8h-6v-8H5l7-8z",
  arrowDown: "M12 20l-7-8h4V4h6v8h4l-7 8z",
  check: "M9.5 16.2L5.3 12l-1.4 1.4 5.6 5.6L20.1 8.4 18.7 7z",
  menu: "M3 6h18v2H3V6zm0 5h18v2H3v-2zm0 5h18v2H3v-2z",
  external: "M14 3h7v7h-2V6.4l-8.3 8.3-1.4-1.4L17.6 5H14V3zM5 5h5v2H6v12h12v-4h2v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  play: "M8 5l12 7-12 7V5z",
  stop: "M6 6h12v12H6z",
  zoomIn: "M10.5 3a7.5 7.5 0 1 0 4.55 13.46l4.24 4.24 1.42-1.42-4.24-4.24A7.5 7.5 0 0 0 10.5 3zm-1 3h2v3.5H15v2h-3.5V15h-2v-3.5H6v-2h3.5V6z",
};

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: keyof typeof PATHS | string;
  size?: number;
}

export function Icon({ name, size = 16, className, ...rest }: IconProps) {
  const d = PATHS[name] ?? PATHS.chart;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
      {...rest}
    >
      <path d={d} />
    </svg>
  );
}