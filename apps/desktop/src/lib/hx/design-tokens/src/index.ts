/**
 * 星空系列 token 的 TypeScript 视图。
 * 真正的「值」单一来源是 tokens.css（CSS 变量）；这里只导出变量名引用，
 * 便于在 TS 中以类型安全方式引用 token，并供组件总览页枚举展示。
 */

export const cssVar = (name: TokenName): string => `var(${name})`;

export type TokenName = `--hx-${string}`;

export interface TokenSwatch {
  name: TokenName;
  label: string;
}

export const colorTokens: TokenSwatch[] = [
  { name: "--hx-bg-space-900", label: "背景 / space-900" },
  { name: "--hx-bg-space-800", label: "面板 / space-800" },
  { name: "--hx-bg-space-700", label: "卡片 / space-700" },
  { name: "--hx-bg-space-600", label: "悬浮 / space-600" },
  { name: "--hx-border-subtle", label: "分隔线 / border-subtle" },
  { name: "--hx-border-strong", label: "强边框 / border-strong" },
  { name: "--hx-text-primary", label: "文本主色" },
  { name: "--hx-text-secondary", label: "文本次色" },
  { name: "--hx-text-muted", label: "文本弱色" },
  { name: "--hx-accent-green-500", label: "主操作绿 500" },
  { name: "--hx-accent-green-600", label: "主操作绿 600 / hover" },
  { name: "--hx-success", label: "success" },
  { name: "--hx-info", label: "info" },
  { name: "--hx-warning", label: "warning" },
  { name: "--hx-danger", label: "danger" }
];

export const typographyTokens: { name: TokenName; sample: string }[] = [
  { name: "--hx-fs-24", sample: "标题 24 / Heading" },
  { name: "--hx-fs-20", sample: "副标题 20 / Subhead" },
  { name: "--hx-fs-16", sample: "正文强调 16 / Body strong" },
  { name: "--hx-fs-14", sample: "正文 14 / Body" },
  { name: "--hx-fs-13", sample: "次要 13 / Secondary" },
  { name: "--hx-fs-12", sample: "辅助 12 / Caption" }
];

export const spaceTokens: TokenName[] = [
  "--hx-space-1",
  "--hx-space-2",
  "--hx-space-3",
  "--hx-space-4",
  "--hx-space-6",
  "--hx-space-8"
];

export const radiusTokens: TokenName[] = [
  "--hx-radius-sm",
  "--hx-radius-md",
  "--hx-radius-lg",
  "--hx-radius-pill"
];
