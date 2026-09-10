import { useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Input,
  MonitorThemeProvider,
  Modal,
  Select,
  Table,
  TextArea,
  type TableColumn,
} from "../components/AntdUi";
import { useAuth } from "../../../auth/AuthContext";
import { can } from "../../../auth/rbac";
import {
  createMonitorAppControlPolicy,
  deleteMonitorAppControlPolicy,
  listMonitorAppControlPolicies,
  updateMonitorAppControlPolicy,
} from "../../../api/monitorApi";
import type { MonitorAppControlPolicy, MonitorAppControlRule } from "../../../api/types";
import { AsyncView } from "../../../components/AsyncView";
import { MonitorFilterPanel } from "../../../components/MonitorFilterPanel";
import { MonitorTablePanel } from "../../../components/MonitorTablePanel";
import { useAsync } from "../../../hooks/useAsync";
import { t, useLocale } from "../../../i18n";

const newRuleId = () =>
  globalThis.crypto?.randomUUID?.() ?? `rule-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`;
const emptyRule = (action: MonitorAppControlRule["action"] = "block"): MonitorAppControlRule => ({
  id: newRuleId(),
  action,
  rule_type: "exe",
  publisher: "",
  product_name: "*",
  file_name: "*",
  path: "",
});
const formatDate = (value: string) => new Date(value).toLocaleString();
const modeOf = (policy: MonitorAppControlPolicy) =>
  policy.rules.some((rule) => rule.action === "allow") ? "whitelist" : "blacklist";

export function AppControlPoliciesPage() {
  useLocale();
  const { user, matrix } = useAuth();
  const ruleTypeLabel: Record<MonitorAppControlRule["rule_type"], string> = {
    exe: t("可执行文件"),
    msi: t("安装包"),
    script: t("脚本"),
  };
  const policies = useAsync(() => listMonitorAppControlPolicies(), []);
  const writable = can(matrix, user?.role ?? null, "MONITOR_APP_CONTROL_WRITE");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "enabled" | "disabled">("");
  const [query, setQuery] = useState({ keyword: "", status: "" as "" | "enabled" | "disabled" });
  const [open, setOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<MonitorAppControlPolicy | null>(null);
  const [deletingPolicy, setDeletingPolicy] = useState<MonitorAppControlPolicy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<"blacklist" | "whitelist">("blacklist");
  const [rule, setRule] = useState<MonitorAppControlRule>(emptyRule());
  function reset() {
    setName("");
    setDescription("");
    setMode("blacklist");
    setRule(emptyRule("block"));
    setError(null);
  }
  function openCreate() {
    reset();
    setEditingPolicy(null);
    setOpen(true);
  }
  function openEdit(policy: MonitorAppControlPolicy) {
    setEditingPolicy(policy);
    setName(policy.name);
    setDescription(policy.description ?? "");
    const nextMode = modeOf(policy);
    setMode(nextMode);
    const existingRule = policy.rules[0] ?? emptyRule(nextMode === "whitelist" ? "allow" : "block");
    setRule({ ...emptyRule(existingRule.action), ...existingRule });
    setError(null);
    setOpen(true);
  }
  function applyQuery() {
    const next = { keyword: keyword.trim(), status };
    setQuery(next);
    if (query.keyword === next.keyword && query.status === next.status) policies.reload();
  }
  function resetQuery() {
    setKeyword("");
    setStatus("");
    setQuery({ keyword: "", status: "" });
  }
  async function save() {
    try {
      const publisher = rule.publisher?.trim() || undefined;
      const path = rule.path?.trim() || undefined;
      if (!name.trim() || (!publisher && !path))
        throw new Error(t("请填写规则名称，并提供发布者或文件路径。"));
      const normalized: MonitorAppControlRule = {
        id: rule.id,
        action: mode === "whitelist" ? "allow" : "block",
        rule_type: rule.rule_type,
        publisher,
        product_name: rule.product_name?.trim() || "*",
        file_name: rule.file_name?.trim() || "*",
        path,
      };
      if (editingPolicy) {
        await updateMonitorAppControlPolicy(editingPolicy.id, {
          name: name.trim(),
          description: description.trim(),
          rules: [normalized],
        });
      } else {
        await createMonitorAppControlPolicy({
          name: name.trim(),
          description: description.trim() || undefined,
          enabled: true,
          rules: [normalized],
        });
      }
      setOpen(false);
      reset();
      setEditingPolicy(null);
      policies.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("策略保存失败，请稍后重试。"));
    }
  }
  async function toggle(policy: MonitorAppControlPolicy) {
    try {
      await updateMonitorAppControlPolicy(policy.id, { enabled: !policy.enabled });
      policies.reload();
    } catch {
      setError(t("策略状态更新失败。"));
    }
  }
  async function removePolicy() {
    if (!deletingPolicy) return;
    try {
      await deleteMonitorAppControlPolicy(deletingPolicy.id);
      policies.reload();
    } catch {
      setError(t("策略删除失败，请稍后重试。"));
    } finally {
      setDeletingPolicy(null);
    }
  }
  const filteredPolicies = (policies.data ?? []).filter((policy) => {
    const matchesKeyword =
      !query.keyword ||
      `${policy.name} ${policy.description ?? ""}`
        .toLocaleLowerCase()
        .includes(query.keyword.toLocaleLowerCase());
    const matchesStatus =
      !query.status || (query.status === "enabled" ? policy.enabled : !policy.enabled);
    return matchesKeyword && matchesStatus;
  });
  const columns: TableColumn<MonitorAppControlPolicy>[] = [
    {
      key: "sequence",
      header: t("序号"),
      render: (_policy, index) => index + 1,
    },
    {
      key: "name",
      header: t("规则名称"),
      render: (p) => <strong>{p.name}</strong>,
    },
    {
      key: "mode",
      header: t("模式"),
      render: (p) => (modeOf(p) === "whitelist" ? t("白名单") : t("路径拦截")),
    },
    {
      key: "rule_type",
      header: t("类型"),
      render: (p) => ruleTypeLabel[p.rules[0]?.rule_type ?? "exe"],
    },
    {
      key: "target",
      header: t("目标"),
      render: (p) => {
        const rule = p.rules[0];
        const target = rule?.publisher || rule?.path || "—";
        return (
          <span className="hx-app-control-description" title={target}>
            {target.length > 36 ? `${target.slice(0, 36)}…` : target}
          </span>
        );
      },
    },
    {
      key: "created",
      header: t("创建时间"),
      render: (p) => formatDate(p.created_at),
    },
    {
      key: "enabled",
      header: t("状态"),
      render: (p) => (
        <Badge tone={p.enabled ? "success" : "neutral"}>
          {p.enabled ? t("已启用") : t("已停用")}
        </Badge>
      ),
    },
    {
      key: "updated",
      header: t("修改时间"),
      render: (p) => formatDate(p.updated_at),
    },
    {
      key: "ops",
      header: t("操作"),
      render: (p) =>
        writable ? (
          <span className="hx-row" style={{ justifyContent: "center", gap: 12 }}>
            <button type="button" className="hx-monitor-op" onClick={() => openEdit(p)}>
              {t("编辑")}
            </button>
            <button type="button" className="hx-monitor-op" onClick={() => void toggle(p)}>
              {p.enabled ? t("停用") : t("启用")}
            </button>
            <button
              type="button"
              className="hx-monitor-op hx-monitor-op--danger"
              onClick={() => setDeletingPolicy(p)}
            >
              {t("删除")}
            </button>
          </span>
        ) : (
          "—"
        ),
    },
  ];
  return (
    <MonitorThemeProvider>
      <div>
        <div className="hx-page-title">{t("应用拦截")}</div>
        {error && <Alert tone="danger">{error}</Alert>}
        <Alert tone="warning">
          {t(
            "推荐在「设备管理 → 全局白名单配置」启用默认拒绝。启用后默认拦截电脑上所有位置的应用（含管理员），仅放行 Windows、Agent 与白名单。全 Windows 版本统一用 NTFS 拒绝执行。本页旧策略在全局白名单启用后不会再生效。"
          )}
        </Alert>
        <MonitorFilterPanel
          actions={
            writable ? (
              <Button variant="secondary" onClick={openCreate}>
                {t("新建策略")}
              </Button>
            ) : null
          }
        >
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={t("按策略名称查询")}
          />
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value as "" | "enabled" | "disabled")}
            options={[
              { value: "", label: t("全部状态") },
              { value: "enabled", label: t("已启用") },
              { value: "disabled", label: t("已停用") },
            ]}
          />
          <Button variant="secondary" onClick={applyQuery}>
            {t("查询")}
          </Button>
          <Button variant="secondary" onClick={resetQuery}>
            {t("重置")}
          </Button>
        </MonitorFilterPanel>
        <MonitorTablePanel>
          <AsyncView
            loading={policies.loading}
            error={policies.error}
            data={policies.data}
            onRetry={policies.reload}
            isEmpty={() => filteredPolicies.length === 0}
            emptyTitle={t("尚未配置应用拦截")}
            emptyDescription={
              query.keyword || query.status
                ? t("请调整策略名称或状态查询条件。")
                : t("可新建路径拦截，或从软件表勾选加入白名单（全版本统一 NTFS 默认拒绝）。")
            }
          >
            {() => <Table columns={columns} rows={filteredPolicies} rowKey={(p) => p.id} />}
          </AsyncView>
        </MonitorTablePanel>
        <Modal
          open={open}
          title={editingPolicy ? t("编辑应用策略") : t("新建应用策略")}
          onClose={() => {
            setOpen(false);
            setEditingPolicy(null);
          }}
          onOk={() => void save()}
          okText={t("保存并下发")}
          cancelText={t("取消")}
          okButtonProps={{ type: "default" }}
          style={{ width: "min(780px, calc(100vw - 32px))" }}
        >
          <div className="hx-app-control-form">
            <Input label={t("规则名称")} value={name} onChange={(e) => setName(e.target.value)} />
            <TextArea
              label={t("说明（可选）")}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div>
              <label className="hx-field-label">{t("策略模式")}</label>
              <Select
                value={mode}
                onChange={(e) => {
                  const next = e.target.value as "blacklist" | "whitelist";
                  setMode(next);
                  setRule((value) => ({
                    ...value,
                    action: next === "whitelist" ? "allow" : "block",
                  }));
                }}
                options={[
                  { value: "blacklist", label: t("路径拦截（指定禁止）") },
                  { value: "whitelist", label: t("白名单（默认拒绝，仅名单可运行）") },
                ]}
              />
            </div>
            {mode === "whitelist" && (
              <Alert tone="warning">
                {t(
                  "白名单按 NTFS 全盘拒绝执行（含管理员）；请优先使用设备页「全局白名单」下发。不支持发布者规则，请填完整路径。"
                )}
              </Alert>
            )}
            <div>
              <label className="hx-field-label">{t("规则类型")}</label>
              <Select
                value={rule.rule_type}
                onChange={(e) =>
                  setRule((value) => ({
                    ...value,
                    rule_type: e.target.value as MonitorAppControlRule["rule_type"],
                  }))
                }
                options={[
                  { value: "exe", label: t("可执行文件（EXE）") },
                  { value: "msi", label: t("安装包（MSI）") },
                  { value: "script", label: t("脚本") },
                ]}
              />
            </div>
            <Input
              label={t("发布者（当前 NTFS 拦截不支持）")}
              value={rule.publisher ?? ""}
              placeholder={t("例如 O=Acme Corp, L=Shanghai, S=Shanghai, C=CN")}
              onChange={(e) => setRule((value) => ({ ...value, publisher: e.target.value }))}
            />
            <Input
              label={t("产品名称")}
              value={rule.product_name ?? "*"}
              placeholder={t("默认 *")}
              onChange={(e) => setRule((value) => ({ ...value, product_name: e.target.value }))}
            />
            <Input
              label={t("文件名")}
              value={rule.file_name ?? "*"}
              placeholder={t("默认 *")}
              onChange={(e) => setRule((value) => ({ ...value, file_name: e.target.value }))}
            />
            <Input
              label={t("文件路径")}
              value={rule.path ?? ""}
              placeholder={
                mode === "whitelist"
                  ? t("例如 C:\\Program Files\\App\\app.exe 或安装目录")
                  : t(
                      "必填完整路径，例如 C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
                    )
              }
              onChange={(e) => setRule((value) => ({ ...value, path: e.target.value }))}
            />
            <div className="hx-page-sub">
              {mode === "whitelist"
                ? t(
                    "白名单默认拒绝未列出软件；系统始终放行 C:\\Windows 与 Monitor Agent。勿与路径拦截策略同时启用。"
                  )
                : t("路径拦截仅禁止名单内目标；请填本地完整路径（全版本统一 NTFS）。")}
            </div>
          </div>
        </Modal>
        <Modal
          open={deletingPolicy !== null}
          title={t("删除应用策略")}
          onClose={() => setDeletingPolicy(null)}
          onOk={() => void removePolicy()}
          okText={t("删除")}
          cancelText={t("取消")}
          okButtonProps={{ type: "default", danger: true }}
        >
          {t("确认删除策略「{name}」？删除后无法恢复。", { name: deletingPolicy?.name ?? "" })}
        </Modal>
      </div>
    </MonitorThemeProvider>
  );
}
