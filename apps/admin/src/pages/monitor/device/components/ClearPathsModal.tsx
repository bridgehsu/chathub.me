import { Button, Input, Modal } from "../../components/AntdUi";
import { t, useLocale } from "../../../../i18n";

export interface ClearPath {
  id: string;
  value: string;
}

export interface ClearPathsForm {
  macos_paths: ClearPath[];
  windows_paths: ClearPath[];
}

let nextPathId = 0;

export function createClearPath(value = ""): ClearPath {
  nextPathId += 1;
  return { id: `clear-path-${nextPathId}`, value };
}

interface ClearPathsModalProps {
  open: boolean;
  value: ClearPathsForm;
  onChange: (value: ClearPathsForm) => void;
  onClose: () => void;
  onSave: () => void;
}

export function ClearPathsModal({ open, value, onChange, onClose, onSave }: ClearPathsModalProps) {
  useLocale();
  function updatePaths(platform: keyof ClearPathsForm, id: string, path: string) {
    const paths = [...value[platform]];
    const index = paths.findIndex((item) => item.id === id);
    paths[index] = { ...paths[index], value: path };
    onChange({ ...value, [platform]: paths });
  }

  function addPath(platform: keyof ClearPathsForm) {
    onChange({ ...value, [platform]: [...value[platform], createClearPath()] });
  }

  function removePath(platform: keyof ClearPathsForm, id: string) {
    onChange({ ...value, [platform]: value[platform].filter((path) => path.id !== id) });
  }

  function renderPathInputs(platform: keyof ClearPathsForm, label: string, placeholder: string) {
    return (
      <section className="hx-scan-config__group" aria-label={label}>
        <div className="hx-scan-config__label">
          <span>{label}</span>
          <span className="hx-scan-config__hint">{t("仅允许绝对路径，不可指向系统目录")}</span>
        </div>
        {value[platform].map((path, index) => (
          <div className="hx-scan-config__row" key={path.id}>
            <Input
              value={path.value}
              placeholder={placeholder}
              aria-label={`${label} ${index + 1}`}
              onChange={(event) => updatePaths(platform, path.id, event.target.value)}
            />
            <Button
              variant="secondary"
              aria-label={t("新增{label}", { label })}
              onClick={() => addPath(platform)}
            >
              +
            </Button>
            {index > 0 && (
              <Button
                className="hx-scan-config__remove"
                variant="secondary"
                aria-label={t("删除{label} {index}", { label, index: index + 1 })}
                onClick={() => removePath(platform, path.id)}
              >
                −
              </Button>
            )}
          </div>
        ))}
      </section>
    );
  }

  return (
    <Modal
      open={open}
      title={t("清理路径配置")}
      onClose={onClose}
      onOk={onSave}
      okText={t("保存")}
      cancelText={t("取消")}
      okButtonProps={{ type: "default" }}
      style={{ width: "min(720px, calc(100vw - 32px))" }}
    >
      <div className="hx-scan-config">
        <div className="hx-page-sub">
          {t("历史租户路径配置（可选）。设备列表「清除」已改为全盘清除，不再使用此处路径。")}
        </div>
        {renderPathInputs("macos_paths", t("Mac 目录"), t("例如：/Users/Shared/CompanyData"))}
        {renderPathInputs("windows_paths", t("Win 目录"), t("例如：C:\\CompanyData"))}
      </div>
    </Modal>
  );
}
