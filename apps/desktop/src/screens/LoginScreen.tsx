import { useState } from "react";
import { Input, PasswordInput, Switch, Button, Alert } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";

/** 客户端登录页：M4.8 接入真实 backend auth。 */
export function LoginScreen() {
  const auth = useAuth();
  const [account, setAccount] = useState("admin");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    auth.clearError();
    if (!account.trim() || !password.trim()) {
      setError("请输入账号和密码。");
      return;
    }
    setLoading(true);
    const ok = await auth.login(account.trim(), password, remember);
    if (!ok) setError(auth.error ?? "用户名或密码错误。");
    setLoading(false);
  };

  return (
    <div className="hx-root hx-starfield hx-login">
      <div className="hx-login__card">
        <div className="hx-login__brand">
          <div className="hx-login__logo" aria-hidden>HX</div>
          <div>
            <div className="hx-login__title">HX Translator</div>
            <div className="hx-login__subtitle">多平台翻译客服工作台</div>
          </div>
        </div>

        <div className="hx-stack">
          <div className="hx-login__status">
            <span>Backend</span>
            <b>{auth.backendOnline ? "online" : "offline"}</b>
            <span>dev</span>
          </div>
          {error && <Alert tone="danger">{error}</Alert>}
          {!auth.backendOnline && <Alert tone="warning">后台不可用。WhatsApp 本地隐私保护、Send Guard 与 DLP 不会因此关闭。</Alert>}
          <Input
            label="账号"
            placeholder="请输入账号"
            value={account}
            onChange={(e) => setAccount(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          <PasswordInput
            label="密码"
            placeholder="请输入密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
          <div className="hx-login__row">
            <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
              <Switch checked={remember} onChange={setRemember} label="记住登录" />
              <span style={{ fontSize: "var(--hx-fs-13)", color: "var(--hx-text-secondary)" }}>记住登录</span>
            </span>
          </div>
          <Button variant="primary" loading={loading} onClick={submit} style={{ width: "100%" }}>
            登录
          </Button>
        </div>

        <div className="hx-login__hint">
          子账号由后台创建。无法登录请联系管理员。
          <br />
          版本 dev · token 存储为 MVP 临时方案，后续迁移系统安全存储。
        </div>
      </div>
    </div>
  );
}
