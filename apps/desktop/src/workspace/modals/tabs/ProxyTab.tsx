import { useState } from "react";
import { Switch, Select, Input, PasswordInput, Button, Badge, Alert } from "@hx/ui";

export function ProxyTab() {
  const [on, setOn] = useState(true);
  const [result, setResult] = useState("未测试");
  return (
    <div className="hx-modal-scroll">
      <div className="hx-panel-row" style={{ marginBottom: "var(--hx-space-3)" }}>
        <span>代理开关</span>
        <Switch checked={on} onChange={setOn} label="代理开关" />
      </div>
      {!on && <div style={{ marginBottom: "var(--hx-space-3)" }}><Alert tone="info">代理未启用（mock）。开启后填写主机/端口等信息。</Alert></div>}
      <div className="hx-form-grid" style={{ opacity: on ? 1 : 0.5 }}>
        <Select label="代理类型" options={[{ value: "http", label: "HTTP" }, { value: "https", label: "HTTPS" }, { value: "socks5", label: "SOCKS5" }]} />
        <Input label="主机" placeholder="127.0.0.1" />
        <Input label="端口" placeholder="1080" />
        <Input label="账号" placeholder="可选" />
        <PasswordInput label="密码" placeholder="可选" />
        <div>
          <div className="hx-field-label">连通性测试</div>
          <div className="hx-row">
            <Button variant="secondary" onClick={() => setResult("成功 · 128ms（mock）")}>测试</Button>
            <Badge tone={result.startsWith("成功") ? "success" : "neutral"}>{result}</Badge>
          </div>
        </div>
      </div>
      <div style={{ marginTop: "var(--hx-space-3)" }}>
        <Alert tone="info">代理仅用于企业多账号隔离与隐私保护。T2 为静态 UI，不做真实代理连接。</Alert>
      </div>
    </div>
  );
}
