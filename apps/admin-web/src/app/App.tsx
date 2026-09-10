import { Gallery } from "@hx/ui";
import { BrowserRouter } from "react-router-dom";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { DlpAlertNotifyProvider, DlpAlertToastHost } from "../state/DlpAlertNotifyContext";
import { AdminShell } from "../shell/AdminShell";
import { LoginPage } from "../components/LoginPage";
import { AdminThemeSwitcher } from "../components/AdminThemeSwitcher";
import { t, useLocale } from "../i18n";

const showGallery = new URLSearchParams(window.location.search).has("gallery");

function Gate() {
  useLocale();
  const { status } = useAuth();
  if (status === "loading") {
    return (
      <div className="hx-root hx-starfield hx-admin-login">
        <span className="hx-page-sub">{t("正在恢复登录态…")}</span>
      </div>
    );
  }
  if (status === "anon") return <LoginPage />;
  return <AdminShell />;
}

export function App() {
  useLocale();
  if (showGallery) {
    return <Gallery appName={t("HX 后台（Admin Web）")} appTag={t("HX 后台")} />;
  }
  return (
    <BrowserRouter>
      <AuthProvider>
        <DlpAlertNotifyProvider>
          <Gate />
          <DlpAlertToastHost />
          <AdminThemeSwitcher />
        </DlpAlertNotifyProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
