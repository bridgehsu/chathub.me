import js from "@eslint/js";
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import prettierConfig from "eslint-config-prettier";

export default tseslint.config(
  // 忽略构建产物
  { ignores: ["dist/**", "node_modules/**"] },

  // JS 基础推荐规则
  js.configs.recommended,

  // TypeScript 推荐规则
  ...tseslint.configs.recommended,

  // React + React Hooks + 阿里前端规范增强
  {
    plugins: {
      react,
      "react-hooks": reactHooks,
    },
    settings: {
      react: { version: "detect" },
    },
    rules: {
      // ─── React Hooks（必须） ────────────────────────────────────────────
      ...reactHooks.configs.recommended.rules,

      // ─── 代码质量（阿里规范核心） ────────────────────────────────────────
      "no-var": "error", // 禁止 var，统一用 const/let
      "prefer-const": "error", // 优先 const，不可变量不用 let
      eqeqeq: ["error", "always", { null: "ignore" }], // 强制 ===（null 比较除外）
      "no-debugger": "error", // 禁止 debugger 上线
      "no-alert": "warn", // 警告 alert/confirm/prompt
      "no-console": ["warn", { allow: ["warn", "error"] }], // 仅允许 console.warn/error
      "no-param-reassign": ["warn", { props: false }], // 警告修改函数参数
      "no-nested-ternary": "warn", // 禁止嵌套三元表达式
      "no-else-return": ["warn", { allowElseIf: false }], // if 有 return 无需 else
      "no-lonely-if": "warn", // else 中只有 if 时合并
      "prefer-template": "warn", // 字符串拼接改用模板字符串
      "object-shorthand": ["warn", "always"], // 对象方法简写 { fn: fn } → { fn }
      "no-useless-rename": "warn", // 禁止无意义的解构重命名

      // ─── TypeScript（阿里规范） ──────────────────────────────────────────
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      "@typescript-eslint/no-explicit-any": "warn", // 警告 any（渐进迁移）
      "@typescript-eslint/no-non-null-assertion": "warn", // 警告 ! 非空断言
      "@typescript-eslint/consistent-type-imports": [
        // import type 分离
        "warn",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-import-type-side-effects": "warn", // 避免类型导入副作用
      "@typescript-eslint/no-empty-object-type": "warn", // 禁止空接口 {}
      "@typescript-eslint/no-restricted-types": [
        "warn",
        {
          // 禁止 String/Number 包装类型
          types: {
            String: { message: "Use string instead", fixWith: "string" },
            Number: { message: "Use number instead", fixWith: "number" },
            Boolean: { message: "Use boolean instead", fixWith: "boolean" },
          },
        },
      ],

      // ─── React（阿里规范） ───────────────────────────────────────────────
      "react/jsx-curly-brace-presence": ["warn", { props: "never", children: "never" }], // 去掉多余花括号
      "react/self-closing-comp": ["warn", { component: true, html: false }], // 自闭合标签
      "react/jsx-no-useless-fragment": ["warn", { allowExpressions: true }], // 去掉无用 Fragment
      "react/jsx-boolean-value": ["warn", "never"], // <Foo disabled={true}> → <Foo disabled>
      "react/no-array-index-key": "warn", // 警告用数组 index 作为 key
      "react/no-danger": "warn", // 警告 dangerouslySetInnerHTML
      "react/jsx-no-target-blank": ["error", { allowReferrer: false }], // target="_blank" 需加 rel
    },
  },

  // Prettier 先关闭与格式化器冲突的规则。
  prettierConfig,

  // ─── 页面可读性 ────────────────────────────────────────────────────────
  // 缩进、对象/数组换行和 JSX 属性布局由 Prettier 统一处理。
  // ESLint 仅保留无法由格式化器自动判断的结构性可读性约束。
  {
    files: ["src/pages/**/*.tsx"],
    rules: {
      "max-len": [
        "warn",
        {
          code: 120,
          ignoreComments: true,
          ignoreStrings: true,
          ignoreTemplateLiterals: true,
          ignoreRegExpLiterals: true,
        },
      ],
      "max-statements-per-line": ["warn", { max: 1 }],
    },
  }
);
