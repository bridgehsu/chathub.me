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

const newRuleId = () =>
  globalThis.crypto?.randomUUID?.() ?? `rule-${Date.now().toString(36)}-${Math.random().toString(16).slice(2)}`;
const emptyRule = (): MonitorAppControlRule => ({
  id: newRuleId(),
  action: "block",
  rule_type: "exe",
  publisher: "",
  product_name: "*",
  file_name: "*",
  path: "",
});
const formatDate = (value: string) => new Date(value).toLocaleString();
const ruleTypeLabel: Record<MonitorAppControlRule["rule_type"], string> = {
  exe: "可执行文件",
  msi: "安装包",
  script: "脚本",
};

export function AppControlPoliciesPage() {
  const { user, matrix } = useAuth();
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
  const [rule, setRule] = useState<MonitorAppControlRule>(emptyRule);
  function reset() {
    setName("");
    setDescription("");
    setRule(emptyRule());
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
    const existingRule = policy.rules[0] ?? emptyRule();
    setRule({ ...emptyRule(), ...existingRule });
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
        throw new Error("请填写规则名称，并提供发布者或文件路径。");
      const normalized: MonitorAppControlRule = {
        id: rule.id,
        action: "block",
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
      setError(e instanceof Error ? e.message : "策略保存失败，请稍后重试。");
    }
  }
  async function toggle(policy: MonitorAppControlPolicy) {
    try {
      await updateMonitorAppControlPolicy(policy.id, { enabled: !policy.enabled });
      policies.reload();
    } catch {
      setError("策略状态更新失败。");
    }
  }
  async function removePolicy() {
    if (!deletingPolicy) return;
    try {
      await deleteMonitorAppControlPolicy(deletingPolicy.id);
      policies.reload();
    } catch {
      setError("策略删除失败，请稍后重试。");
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
      header: "序号",
      render: (_policy, index) => index + 1,
    },
    {
      key: "name",
      header: "规则名称",
      render: (p) => <strong>{p.name}</strong>,
    },
    {
      key: "rule_type",
      header: "类型",
      render: (p) => ruleTypeLabel[p.rules[0]?.rule_type ?? "exe"],
    },
    {
      key: "target",
      header: "拦截目标",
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
      header: "创建时间",
      render: (p) => formatDate(p.created_at),
    },
    {
      key: "enabled",
      header: "状态",
      render: (p) => (
        <Badge tone={p.enabled ? "success" : "neutral"}>{p.enabled ? "已启用" : "已停用"}</Badge>
      ),
    },
    {
      key: "updated",
      header: "修改时间",
      render: (p) => formatDate(p.updated_at),
    },
    {
      key: "ops",
      header: "操作",
      render: (p) =>
        writable ? (
          <span className="hx-row" style={{ justifyContent: "center", gap: 6 }}>
            <Button variant="ghost" onClick={() => openEdit(p)}>
              编辑
            </Button>
            <Button variant="ghost" onClick={() => void toggle(p)}>
              {p.enabled ? "停用" : "启用"}
            </Button>
            <Button variant="ghost" onClick={() => setDeletingPolicy(p)}>
              删除
            </Button>
          </span>
        ) : (
          "—"
        ),
    },
  ];
  return (
    <MonitorThemeProvider>
      <div>
        <div className="hx-page-title">应用拦截</div>
        {error && <Alert tone="danger">{error}</Alert>}
        <MonitorFilterPanel
          actions={
            writable ? (
              <Button variant="secondary" onClick={openCreate}>
                新建策略
              </Button>
            ) : null
          }
        >
          <Input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder="按策略名称查询"
          />
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value as "" | "enabled" | "disabled")}
            options={[
              { value: "", label: "全部状态" },
              { value: "enabled", label: "已启用" },
              { value: "disabled", label: "已停用" },
            ]}
          />
          <Button variant="secondary" onClick={applyQuery}>
            查询
          </Button>
          <Button variant="secondary" onClick={resetQuery}>
            重置
          </Button>
        </MonitorFilterPanel>
        <MonitorTablePanel>
          <AsyncView
            loading={policies.loading}
            error={policies.error}
            data={policies.data}
            onRetry={policies.reload}
            isEmpty={() => filteredPolicies.length === 0}
            emptyTitle="尚未配置应用拦截"
            emptyDescription={
              query.keyword || query.status
                ? "请调整策略名称或状态查询条件。"
                : "新建一条拦截规则后，Windows Agent 会禁止用户启动匹配的软件。家庭版请填写 exe 完整路径。"
            }
          >
            {() => <Table columns={columns} rows={filteredPolicies} rowKey={(p) => p.id} />}
          </AsyncView>
        </MonitorTablePanel>
        <Modal
          open={open}
          title={editingPolicy ? "编辑应用拦截" : "新建应用拦截"}
          onClose={() => {
            setOpen(false);
            setEditingPolicy(null);
          }}
          onOk={() => void save()}
          okText="保存并下发"
          cancelText="取消"
          okButtonProps={{ type: "default" }}
          style={{ width: "min(780px, calc(100vw - 32px))" }}
        >
          <div className="hx-app-control-form">
            <Input label="规则名称" value={name} onChange={(e) => setName(e.target.value)} />
            <TextArea
              label="说明（可选）"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <div>
              <label className="hx-field-label">规则类型</label>
              <Select
                value={rule.rule_type}
                onChange={(e) =>
                  setRule((value) => ({
                    ...value,
                    rule_type: e.target.value as MonitorAppControlRule["rule_type"],
                  }))
                }
                options={[
                  { value: "exe", label: "可执行文件（EXE）" },
                  { value: "msi", label: "安装包（MSI）" },
                  { value: "script", label: "脚本" },
                ]}
              />
            </div>
            <Input
              label="发布者（家庭版不支持，请改填路径）"
              value={rule.publisher ?? ""}
              placeholder="例如 O=Acme Corp, L=Shanghai, S=Shanghai, C=CN"
              onChange={(e) => setRule((value) => ({ ...value, publisher: e.target.value }))}
            />
            <Input
              label="产品名称"
              value={rule.product_name ?? "*"}
              placeholder="默认 *"
              onChange={(e) => setRule((value) => ({ ...value, product_name: e.target.value }))}
            />
            <Input
              label="文件名"
              value={rule.file_name ?? "*"}
              placeholder="默认 *"
              onChange={(e) => setRule((value) => ({ ...value, file_name: e.target.value }))}
            />
            <Input
              label="文件路径"
              value={rule.path ?? ""}
              placeholder="家庭版必填完整路径，例如 C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
              onChange={(e) => setRule((value) => ({ ...value, path: e.target.value }))}
            />
            <div className="hx-page-sub">
              仅拦截软件启动，不拦截网页。专业版用 AppLocker（发布者优先）；家庭版只能填本地完整路径，不支持发布者和通配符。
            </div>
          </div>
        </Modal>
        <Modal
          open={deletingPolicy !== null}
          title="删除应用拦截"
          onClose={() => setDeletingPolicy(null)}
          onOk={() => void removePolicy()}
          okText="删除"
          cancelText="取消"
          okButtonProps={{ type: "default", danger: true }}
        >
          确认删除策略「{deletingPolicy?.name}」？删除后无法恢复。
        </Modal>
      </div>
    </MonitorThemeProvider>
  );
}
