import { Button, Input, Modal } from "../../components/AntdUi";
import { t, useLocale } from "../../../../i18n";

export interface ScanPath {
  id: string;
  value: string;
}

export interface ScanConfigForm {
  macos_paths: ScanPath[];
  windows_paths: ScanPath[];
}

let nextPathId = 0;

export function createScanPath(value = ""): ScanPath {
  nextPathId += 1;
  return { id: `scan-path-${nextPathId}`, value };
}

interface ScanConfigModalProps {
  open: boolean;
  value: ScanConfigForm;
  onChange: (value: ScanConfigForm) => void;
  onClose: () => void;
  onSave: () => void;
}

export function ScanConfigModal({ open, value, onChange, onClose, onSave }: ScanConfigModalProps) {
  useLocale();
  function updatePaths(platform: keyof ScanConfigForm, id: string, path: string) {
    const paths = [...value[platform]];
    const index = paths.findIndex((item) => item.id === id);
    paths[index] = { ...paths[index], value: path };
    onChange({ ...value, [platform]: paths });
  }

  function addPath(platform: keyof ScanConfigForm) {
    onChange({ ...value, [platform]: [...value[platform], createScanPath()] });
  }

  function removePath(platform: keyof ScanConfigForm, id: string) {
    onChange({ ...value, [platform]: value[platform].filter((path) => path.id !== id) });
  }

  function renderPathInputs(platform: keyof ScanConfigForm, label: string, placeholder: string) {
    return (
      <section className="hx-scan-config__group" aria-label={label}>
        <div className="hx-scan-config__label">
          <span>{label}</span>
          <span className="hx-scan-config__hint">{t("可添加多个扫描目录")}</span>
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
      title={t("软件默认扫描路径")}
      onClose={onClose}
      onOk={onSave}
      okText={t("保存")}
      cancelText={t("取消")}
      okButtonProps={{ type: "default" }}
      style={{ width: "min(720px, calc(100vw - 32px))" }}
    >
      <div className="hx-scan-config">
        {renderPathInputs("macos_paths", t("Mac 目录"), t("例如：/Applications"))}
        {renderPathInputs("windows_paths", t("Win 目录"), t("例如：C:\\Program Files"))}
      </div>
    </Modal>
  );
}
