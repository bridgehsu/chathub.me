import { Alert, Button, Input, Modal } from "../../components/AntdUi";
import { t, useLocale } from "../../../../i18n";

export interface WhitelistPath {
  id: string;
  value: string;
}

let nextPathId = 0;

export function createWhitelistPath(value = ""): WhitelistPath {
  nextPathId += 1;
  return { id: `whitelist-path-${nextPathId}`, value };
}

interface WhitelistConfigModalProps {
  open: boolean;
  enabled: boolean;
  paths: WhitelistPath[];
  onEnabledChange: (enabled: boolean) => void;
  onChange: (paths: WhitelistPath[]) => void;
  onClose: () => void;
  onSave: (push: boolean) => void;
  saving?: boolean;
}

export function WhitelistConfigModal({
  open,
  enabled,
  paths,
  onEnabledChange,
  onChange,
  onClose,
  onSave,
  saving = false,
}: WhitelistConfigModalProps) {
  useLocale();
  function updatePath(id: string, value: string) {
    onChange(paths.map((path) => (path.id === id ? { ...path, value } : path)));
  }

  function addPath() {
    onChange([...paths, createWhitelistPath()]);
  }

  function removePath(id: string) {
    const next = paths.filter((path) => path.id !== id);
    onChange(next.length > 0 ? next : [createWhitelistPath()]);
  }

  return (
    <Modal
      open={open}
      title={t("全局白名单配置")}
      onClose={onClose}
      style={{ width: "min(720px, calc(100vw - 32px))" }}
    >
      <div className="hx-scan-config">
        <Alert tone="warning">
          {t(
            "启用后：各设备生效名单 = 全局路径 ∪ 该设备勾选软件。点「保存并下发」会立刻通知全部设备。默认拦截电脑上所有位置的应用程序（含管理员账号），仅放行 Windows、Agent 与白名单路径。"
          )}
        </Alert>
        <label className="hx-row" style={{ gap: 8, alignItems: "center" }}>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(event) => onEnabledChange(event.target.checked)}
          />
          <span>{t("启用全局白名单（默认拒绝名单外软件）")}</span>
        </label>
        <section className="hx-scan-config__group" aria-label={t("白名单路径")}>
          <div className="hx-scan-config__label">
            <span>{t("全局允许路径")}</span>
            <span className="hx-scan-config__hint">
              {t("可添加多个；系统目录与 Agent 始终放行")}
            </span>
          </div>
          {paths.map((path, index) => (
            <div className="hx-scan-config__row" key={path.id}>
              <Input
                value={path.value}
                placeholder={t("例如：C:\\Program Files\\Company\\App\\app.exe")}
                aria-label={t("白名单路径 {index}", { index: index + 1 })}
                onChange={(event) => updatePath(path.id, event.target.value)}
              />
              <Button variant="secondary" aria-label={t("新增白名单路径")} onClick={addPath}>
                +
              </Button>
              {paths.length > 1 && (
                <Button
                  className="hx-scan-config__remove"
                  variant="secondary"
                  aria-label={t("删除白名单路径 {index}", { index: index + 1 })}
                  onClick={() => removePath(path.id)}
                >
                  −
                </Button>
              )}
            </div>
          ))}
        </section>
        <div className="hx-row" style={{ justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t("取消")}
          </Button>
          <Button variant="secondary" disabled={saving} onClick={() => onSave(false)}>
            {t("仅保存")}
          </Button>
          <Button variant="primary" disabled={saving} onClick={() => onSave(true)}>
            {saving ? t("下发中…") : t("保存并下发")}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
