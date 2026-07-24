import { useState } from "react";
import { Switch, Select, Input, PasswordInput, Button, Badge, Alert } from "@hx/ui";
import type { SelectOption } from "@hx/ui";

export type ProxyConfig = {
  enabled: boolean;
  type: "http" | "https" | "socks5";
  host: string;
  port: string;
  username: string;
  password: string;
};

export const createProxyConfig = (): ProxyConfig => ({
  enabled: false,
  type: "http",
  host: "",
  port: "",
  username: "",
  password: ""
});

const typeOptions: SelectOption[] = [
  { value: "http", label: "HTTP" },
  { value: "https", label: "HTTPS" },
  { value: "socks5", label: "SOCKS5" }
];

export function ProxyTab({
  value,
  onChange,
  onTest
}: {
  value: ProxyConfig;
  onChange: (value: ProxyConfig) => void;
  onTest?: (value: ProxyConfig) => Promise<{ ok: boolean; ms?: number; error?: string }>;
}) {
  const update = <K extends keyof ProxyConfig>(key: K, next: ProxyConfig[K]) =>
    onChange({ ...value, [key]: next });
  const [result, setResult] = useState("未测试");
  const [testing, setTesting] = useState(false);

  return (
    <div className="hx-modal-scroll">
      <div className="hx-panel-row" style={{ marginBottom: "var(--hx-space-3)" }}>
        <span>代理开关</span>
        <Switch checked={value.enabled} onChange={(enabled) => update("enabled", enabled)} label="代理开关" />
      </div>
      {!value.enabled && (
        <div style={{ marginBottom: "var(--hx-space-3)" }}>
          <Alert tone="info">代理未启用。开启后将按环境隔离出口 IP（企业多账号隔离）。</Alert>
        </div>
      )}
      <div className="hx-form-grid" style={{ opacity: value.enabled ? 1 : 0.5 }}>
        <Select
          label="代理类型"
          value={value.type}
          options={typeOptions}
          onChange={(e) => update("type", e.currentTarget.value as ProxyConfig["type"])}
        />
        <Input
          label="主机"
          value={value.host}
          placeholder="127.0.0.1"
          maxLength={253}
          onChange={(e) => update("host", e.currentTarget.value)}
        />
        <Input
          label="端口"
          value={value.port}
          placeholder="7890"
          maxLength={5}
          onChange={(e) => update("port", e.currentTarget.value.replace(/\D/g, "").slice(0, 5))}
        />
        <Input
          label="账号"
          value={value.username}
          placeholder="可选"
          maxLength={128}
          onChange={(e) => update("username", e.currentTarget.value)}
        />
        <PasswordInput
          label="密码"
          value={value.password}
          placeholder="可选"
          maxLength={128}
          onChange={(e) => update("password", e.currentTarget.value)}
        />
        <div>
          <div className="hx-field-label">连通性测试</div>
          <div className="hx-row">
            <Button
              variant="secondary"
              disabled={!value.enabled || testing || !value.host || !value.port}
              onClick={() => {
                if (!onTest) {
                  setResult("当前环境不支持测试");
                  return;
                }
                setTesting(true);
                void onTest(value)
                  .then((r) => {
                    setResult(r.ok ? `成功 · ${r.ms ?? 0}ms` : `失败 · ${r.error || "unreachable"}`);
                  })
                  .finally(() => setTesting(false));
              }}
            >
              {testing ? "测试中…" : "测试"}
            </Button>
            <Badge tone={result.startsWith("成功") ? "success" : result.startsWith("失败") ? "danger" : "neutral"}>
              {result}
            </Badge>
          </div>
        </div>
      </div>
      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <Alert tone="info">优先使用本环境代理；未启用时回退进程环境变量 HX_WA_PROXY / HTTPS_PROXY。</Alert>
      </div>
    </div>
  );
}
