/*
 * 后台登录页。调用 AuthContext.login → POST /auth/login。
 * 红线：不 console.log 用户名/密码；失败只展示 friendly 错误文案。
 */
import { useState, type FormEvent } from "react";
import { Button, Input, PasswordInput, Alert, Card } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { ApiError } from "../api/errors";
import { t, useLocale } from "../i18n";
import { AdminLocaleSwitcher } from "./AdminLocaleSwitcher";

export function LoginPage() {
  useLocale();
  const { login, sessionNotice, clearSessionNotice } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    clearSessionNotice();
    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("登录失败，请稍后重试。"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="hx-root hx-starfield hx-admin-login">
      <div className="hx-admin-login__locale">
        <AdminLocaleSwitcher />
      </div>
      <Card title={t("HX 后台 · 登录")}>
        <form className="hx-stack" style={{ minWidth: 320 }} onSubmit={onSubmit}>
          <Input
            label={t("用户名")}
            value={username}
            autoComplete="username"
            onChange={(e) => setUsername(e.target.value)}
            disabled={submitting}
          />
          <PasswordInput
            label={t("密码")}
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
          />
          {sessionNotice && <Alert tone="warning">{t(sessionNotice)}</Alert>}
          {error && <Alert tone="danger">{t(error)}</Alert>}
          <Button
            type="submit"
            variant="primary"
            loading={submitting}
            disabled={!username || !password}
          >
            {t("登录")}
          </Button>
        </form>
      </Card>
    </div>
  );
}
