import { t } from "../i18n/t";
import { Alert, Button } from "@hx/ui";
import type { UpdateCheckResult } from "../api/types.js";

export interface ForceUpdateScreenProps {
  currentVersion: string;
  update: UpdateCheckResult;
  checking?: boolean;
  onDownload: () => void;
  onRecheck: () => void;
}

export function ForceUpdateScreen({ currentVersion, update, checking, onDownload, onRecheck }: ForceUpdateScreenProps) {
  return (
    <div className="hx-root hx-starfield hx-login hx-force-update">
      <div className="hx-login__card hx-force-update__card">
        <div className="hx-login__brand">
          <div className="hx-login__logo" aria-hidden>HX</div>
          <div>
            <div className="hx-login__title">{t("需要更新客户端")}</div>
            <div className="hx-login__subtitle">{t("当前版本过低，请安装最新版本后继续使用")}</div>
          </div>
        </div>

        <Alert tone="warning">
          {t("当前版本")} <b>{currentVersion}</b>
          {update.latest_version ? (
            <>{t("，请更新至")} <b>{update.latest_version}</b> {t("后继续使用。")}</>
          ) : (
            <>{t("，请安装最新版本后继续使用。")}</>
          )}
          {" "}点击下方按钮将打开下载并自动退出本程序，以便 Windows 覆盖安装。
        </Alert>

        {update.release_notes && (
          <div className="hx-force-update__notes">
            <div className="hx-page-sub">{t("更新说明")}</div>
            <pre>{update.release_notes}</pre>
          </div>
        )}

        <div className="hx-stack">
          <Button onClick={onDownload} disabled={!update.download_url || checking}>
            {t("退出并下载最新版本")}
          </Button>
          <Button variant="ghost" onClick={onRecheck} disabled={checking}>
            {checking ? t("检查中…") : t("重新检查")}
          </Button>
        </div>

        {update.file_size != null && update.file_size > 0 && (
          <div className="hx-login__hint">
            安装包大小约 {(update.file_size / (1024 * 1024)).toFixed(1)} MB
          </div>
        )}
      </div>
    </div>
  );
}
