import { useState } from "react";
import { Input, PasswordInput, Switch, Button, Alert } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import {
  applyRememberPasswordAfterLogin,
  readInitialLoginForm
} from "../auth/loginCredentialStore";

/** 客户端登录页：M4.8 接入真实 backend auth。 */
export function LoginScreen() {
  const auth = useAuth();
  const initial = readInitialLoginForm();
  const [account, setAccount] = useState(initial.account);
  const [password, setPassword] = useState(initial.password);
  const [autoLogin, setAutoLogin] = useState(initial.autoLogin);
  const [rememberPassword, setRememberPassword] = useState(initial.rememberPassword);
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
    const trimmedAccount = account.trim();
    const ok = await auth.login(trimmedAccount, password, autoLogin);
    if (ok) {
      applyRememberPasswordAfterLogin(trimmedAccount, password, rememberPassword);
    } else {
      setError(auth.error ?? "用户名或密码错误。");
    }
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
          <div className="hx-login__row" style={{ justifyContent: "flex-start", gap: "var(--hx-space-8)", margin: "var(--hx-space-2) 0" }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--hx-space-2)" }}>
              <Switch checked={autoLogin} onChange={setAutoLogin} label="自动登录" />
              <span style={{ fontSize: "var(--hx-fs-13)", color: "var(--hx-text-secondary)" }}>自动登录</span>
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: "var(--hx-space-2)" }}>
              <Switch checked={rememberPassword} onChange={setRememberPassword} label="记住密码" />
              <span style={{ fontSize: "var(--hx-fs-13)", color: "var(--hx-text-secondary)" }}>记住密码</span>
            </span>
          </div>
          <Button variant="primary" loading={loading} onClick={submit} style={{ width: "100%" }}>
            登录
          </Button>
        </div>

        <div className="hx-login__hint">
          子账号由后台创建。无法登录请联系管理员。
          <br />
          版本 dev · 登录态与记住密码均为本机临时存储，后续迁移系统安全存储。
        </div>
      </div>
    </div>
  );
}
