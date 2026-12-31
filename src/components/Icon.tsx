import type { ReactNode } from "react";

export type IconName =
  | "menu"
  | "sidebar-right"
  | "play"
  | "stop"
  | "record"
  | "settings"
  | "assistant"
  | "plus"
  | "refresh"
  | "folder"
  | "close"
  | "chevron-right"
  | "chevron-down"
  | "chevron-up"
  | "pattern"
  | "history"
  | "selection";

const SHAPES: Record<IconName, ReactNode> = {
  menu: <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />,
  "sidebar-right": (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M10 3v10" />
    </>
  ),
  play: <path d="M4.5 2.8v10.4L13 8z" fill="currentColor" stroke="none" />,
  stop: <rect x="3.5" y="3.5" width="9" height="9" rx="1" fill="currentColor" stroke="none" />,
  record: <circle cx="8" cy="8" r="4.5" fill="currentColor" stroke="none" />,
  settings: (
    <>
      <path d="M2 4.5h7.5M12.5 4.5H14M2 11.5h1.5M6.5 11.5H14" />
      <circle cx="11" cy="4.5" r="1.5" />
      <circle cx="5" cy="11.5" r="1.5" />
    </>
  ),
  assistant: <path d="M8 2l1.5 4.5L14 8l-4.5 1.5L8 14l-1.5-4.5L2 8l4.5-1.5z" />,
  plus: <path d="M8 3v10M3 8h10" />,
  refresh: (
    <>
      <path d="M13 8a5 5 0 1 1-1.5-3.5" />
      <path d="M13 2.5v3h-3" />
    </>
  ),
  folder: <path d="M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  "chevron-right": <path d="M6 3.5L10.5 8 6 12.5" />,
  "chevron-down": <path d="M3.5 6L8 10.5 12.5 6" />,
  "chevron-up": <path d="M3.5 10L8 5.5 12.5 10" />,
  history: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 5v3.2l2 1.3" />
    </>
  ),
  selection: <path d="M5.5 3H3v10h2.5M10.5 3H13v10h-2.5M6.5 6.5h3M6.5 9.5h3" />,
  pattern: (
    <>
      <path d="M6 11.5V3.5l6-1v8" />
      <circle cx="4.5" cy="11.5" r="1.5" />
      <circle cx="10.5" cy="10.5" r="1.5" />
    </>
  ),
};

// The app's icons, drawn on a 16px grid so they stay sharp at their one size
export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {SHAPES[name]}
    </svg>
  );
}
