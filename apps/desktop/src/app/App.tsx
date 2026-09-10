import { t } from "../i18n/t";
import { useLocale } from "../i18n/I18nContext";
import { Gallery } from "@hx/ui";
import { LoginScreen } from "../screens/LoginScreen";
import { ClientShell } from "../workspace/ClientShell";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { UpdateProvider } from "./UpdateProvider";

/** ?gallery 仍可访问 T1 组件总览页（设计参照，不删除）。 */
const params = new URLSearchParams(window.location.search);
const showGallery = params.has("gallery");

export function App() {
  // 订阅语言：locale 变化时重渲染整棵壳层，t() 取到新文案；不 remount 以保留主题与会话。
  useLocale();
  if (showGallery) {
    return <Gallery appName={t("HX Translator 客户端（Electron）")} appTag={t("HX 客户端")} />;
  }
  return (
    <UpdateProvider>
      <AuthProvider>
        <AuthedApp />
      </AuthProvider>
    </UpdateProvider>
  );
}

function AuthedApp() {
  const auth = useAuth();
  if (auth.status === "booting") {
    return (
      <div className="hx-root hx-starfield hx-login">
        <div className="hx-login__card">
          <div className="hx-login__title">HX Translator</div>
          <div className="hx-login__hint">{t("正在恢复 HX 登录态…")}</div>
        </div>
      </div>
    );
  }
  if (auth.status !== "authenticated" || !auth.user) {
    return <LoginScreen />;
  }
  return <ClientShell user={auth.user} backendOnline={auth.backendOnline} auditStatus={auth.auditStatus} onLogout={auth.logout} onPermissionDenied={auth.reportPermissionDenied} />;
}
