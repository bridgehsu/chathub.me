import type { SVGProps } from "react";

/** 单色内联 SVG 图标集（继承 currentColor）。避免彩色 emoji，统一星空高级风。 */
type IconProps = SVGProps<SVGSVGElement> & { size?: number };

const base = (size: number): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true
});

export function IconInfo({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5" /><path d="M12 8h.01" /></svg>);
}

export function IconCheck({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M8.5 12.5l2.5 2.5 4.5-5" /></svg>);
}
export function IconWarning({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M12 3l9 16H3z" /><path d="M12 10v4" /><path d="M12 17h.01" /></svg>);
}
export function IconDanger({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M15 9l-6 6" /><path d="M9 9l6 6" /></svg>);
}
export function IconShield({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" /><path d="M9 12l2 2 4-4" /></svg>);
}
export function IconSparkle({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M12 4l1.6 4.4L18 10l-4.4 1.6L12 16l-1.6-4.4L6 10l4.4-1.6z" /></svg>);
}
export function IconEye({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" /><circle cx="12" cy="12" r="3" /></svg>);
}
export function IconEyeOff({ size = 16, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M3 3l18 18" /><path d="M10.6 6.2A9.8 9.8 0 0112 6c6.5 0 10 7 10 7a17 17 0 01-3.2 4M6.2 6.2A17 17 0 002 13s3.5 7 10 7a9.6 9.6 0 004.2-1" /></svg>);
}
export function IconSparkleEmpty({ size = 20, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /><circle cx="12" cy="12" r="3" /></svg>);
}

/* 工具栏图标 */
export function IconExpand({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5" /></svg>);
}
export function IconProxy({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><rect x="3" y="14" width="18" height="6" rx="1.5" /><path d="M7 14V8a5 5 0 0110 0v6" /><path d="M7 17h.01M11 17h.01" /></svg>);
}
export function IconTranslate({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M4 5h7M7.5 5v2c0 3-1.8 5.5-4 6.5M5 9c.5 2 2.4 3.7 4.5 4.3" /><path d="M12 20l3.5-9 3.5 9M13.2 17h4.6" /></svg>);
}
export function IconMic({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="9" y="3" width="6" height="10" rx="3" />
      <path d="M6 10a6 6 0 0012 0" />
      <path d="M12 16v4M9 20h6" />
    </svg>
  );
}
export function IconProfile({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><circle cx="12" cy="8" r="3.4" /><path d="M5.5 20a6.5 6.5 0 0113 0" /></svg>);
}
export function IconSession({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M4 6h16M4 12h16M4 18h10" /></svg>);
}
export function IconBroadcast({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M4 10v4l8 4V6z" /><path d="M16 9a4 4 0 010 6" /></svg>);
}
export function IconMaterial({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z" /></svg>);
}
export function IconDesktop({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><rect x="3" y="4" width="18" height="13" rx="1.5" /><path d="M8 21h8M12 17v4" /></svg>);
}
export function IconCalendar({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 10h18" /></svg>);
}
export function IconAi({ size = 18, ...p }: IconProps) {
  return (<svg {...base(size)} {...p}><path d="M12 3l1.8 4.7L18.5 9l-4.7 1.3L12 15l-1.8-4.7L5.5 9l4.7-1.3z" /><path d="M18 16l.7 1.8L20.5 18.5 18.7 19l-.7 1.8-.7-1.8L15.5 18.5l1.8-.7z" /></svg>);
}
