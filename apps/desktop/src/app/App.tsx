import { Gallery } from "@hx/ui";
import { LoginScreen } from "../screens/LoginScreen";
import { ClientShell } from "../workspace/ClientShell";
import { AuthProvider, useAuth } from "../auth/AuthContext";
import { UpdateProvider } from "./UpdateProvider";

/** ?gallery 仍可访问 T1 组件总览页（设计参照，不删除）。 */
const params = new URLSearchParams(window.location.search);
const showGallery = params.has("gallery");

export function App() {
  if (showGallery) {
    return <Gallery appName="HX Translator 客户端（Electron）" appTag="HX 客户端" />;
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
          <div className="hx-login__hint">正在恢复 HX 登录态…</div>
        </div>
      </div>
    );
  }
  if (auth.status !== "authenticated" || !auth.user) {
    return <LoginScreen />;
  }
  return <ClientShell user={auth.user} backendOnline={auth.backendOnline} auditStatus={auth.auditStatus} onLogout={auth.logout} onPermissionDenied={auth.reportPermissionDenied} />;
}
