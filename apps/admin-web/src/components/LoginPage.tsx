/*
 * 后台登录页。调用 AuthContext.login → POST /auth/login。
 * 红线：不 console.log 用户名/密码；失败只展示 friendly 错误文案。
 */
import { useState, type FormEvent } from "react";
import { Button, Input, PasswordInput, Alert, Card, SafetyNotice } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { ApiError } from "../api/errors";

export function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(username, password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "登录失败，请稍后重试。");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="hx-root hx-starfield hx-admin" style={{ display: "grid", placeItems: "center", minHeight: "100vh" }}>
      <Card title="HX 后台 · 登录">
        <form className="hx-stack" style={{ minWidth: 320 }} onSubmit={onSubmit}>
          <Input
            label="用户名"
            value={username}
            autoComplete="username"
            onChange={(e) => setUsername(e.target.value)}
            disabled={submitting}
          />
          <PasswordInput
            label="密码"
            value={password}
            autoComplete="current-password"
            onChange={(e) => setPassword(e.target.value)}
            disabled={submitting}
          />
          {error && <Alert tone="danger">{error}</Alert>}
          <Button type="submit" variant="primary" loading={submitting} disabled={!username || !password}>
            登录
          </Button>
          <SafetyNotice>登录态为 MVP 临时方案（token 暂存浏览器本地），后续将迁移更安全存储。</SafetyNotice>
        </form>
      </Card>
    </div>
  );
}
