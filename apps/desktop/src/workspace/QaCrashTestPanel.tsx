import { t } from "../i18n/t";
import { useEffect, useState } from "react";

type MainTest = "main_exception" | "main_rejection" | "renderer_crashed" | "child_process_gone" | "previous_run_crashed";

const MAIN_TESTS: Array<{ type: MainTest; label: string; exits?: boolean }> = [
  { type: "main_exception", label: "主进程未捕获异常", exits: true },
  { type: "main_rejection", label: "主进程未处理 Promise" },
  { type: "renderer_crashed", label: "触发渲染进程崩溃", exits: true },
  { type: "child_process_gone", label: "辅助进程退出（模拟）" },
  { type: "previous_run_crashed", label: "上次异常终止（模拟）", exits: true }
];
const testButtonStyle = { padding: "5px 7px", minHeight: 30, fontSize: 12, lineHeight: 1.2, whiteSpace: "nowrap" as const };

/** Only rendered after the main process confirms this is a QA-stamped package. */
export function QaCrashTestPanel() {
  const [enabled, setEnabled] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    void window.hx?.qaCrash?.isEnabled().then((result) => setEnabled(result?.enabled === true));
  }, []);

  if (!enabled) return null;

  const triggerRendererException = (type: "renderer_exception" | "renderer_rejection") => {
    setStatus(`已触发：${type}`);
    if (type === "renderer_exception") {
      setTimeout(() => { throw new Error("QaRendererException"); }, 0);
    } else {
      void Promise.reject(new Error("QaRendererRejection"));
    }
  };

  const triggerMain = async (type: MainTest, exits?: boolean) => {
    setStatus(exits ? t("已触发，客户端将退出；请重新打开并登录后查看后台。") : `已触发：${type}`);
    const result = await window.hx?.qaCrash?.trigger(type);
    if (!result?.ok) setStatus(`触发失败：${result?.error || "unknown"}`);
  };

  return (
    <details style={{ marginLeft: 8, position: "relative" }}>
      <summary style={{ cursor: "pointer", color: "#f59e0b", fontWeight: 700 }}>{t("QA 崩溃测试")}</summary>
      <div style={{ position: "absolute", right: 0, top: 24, zIndex: 30, width: 620, padding: 12, borderRadius: 8, background: "#1f2937", boxShadow: "0 8px 24px rgba(0,0,0,.35)" }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>{t("仅 QA 包可见，正式包不包含此入口")}</div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 8 }}>
          <button type="button" style={testButtonStyle} onClick={() => triggerRendererException("renderer_exception")}>{t("页面未捕获异常")}</button>
          <button type="button" style={testButtonStyle} onClick={() => triggerRendererException("renderer_rejection")}>{t("页面未处理 Promise")}</button>
          {MAIN_TESTS.map((test) => <button key={test.type} type="button" style={testButtonStyle} onClick={() => void triggerMain(test.type, test.exits)}>{t(test.label)}</button>)}
        </div>
        <div style={{ marginTop: 8, color: "#d1d5db", fontSize: 12 }}>{status || t("执行后等待 5～10 秒并刷新后台崩溃日志。")}</div>
      </div>
    </details>
  );
}
