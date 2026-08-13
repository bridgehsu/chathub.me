import { useState } from "react";
import { Checkbox } from "antd";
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
  createMonitorNetworkPolicy,
  deleteMonitorNetworkPolicy,
  listMonitorNetworkPolicies,
  updateMonitorNetworkPolicy,
} from "../../../api/monitorApi";
import type { MonitorNetworkPolicy, MonitorNetworkRule } from "../../../api/types";
import { AsyncView } from "../../../components/AsyncView";
import { MonitorFilterPanel } from "../../../components/MonitorFilterPanel";
import { MonitorTablePanel } from "../../../components/MonitorTablePanel";
import { useAsync } from "../../../hooks/useAsync";

const emptyRule = (): MonitorNetworkRule => ({
  id: crypto.randomUUID(),
  action: "block",
  application_exe_name: "",
  domains: [],
  ports: [],
  block_all_network: false,
});
const formatDate = (value: string) => new Date(value).toLocaleString();

export function NetworkPoliciesPage() {
  const { user, matrix } = useAuth();
  const policies = useAsync(() => listMonitorNetworkPolicies(), []);
  const writable = can(matrix, user?.role ?? null, "MONITOR_NETWORK_POLICY_WRITE");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState<"" | "enabled" | "disabled">("");
  const [query, setQuery] = useState({ keyword: "", status: "" as "" | "enabled" | "disabled" });
  const [open, setOpen] = useState(false);
  const [editingPolicy, setEditingPolicy] = useState<MonitorNetworkPolicy | null>(null);
  const [deletingPolicy, setDeletingPolicy] = useState<MonitorNetworkPolicy | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [rule, setRule] = useState<MonitorNetworkRule>(emptyRule());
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
  function openEdit(policy: MonitorNetworkPolicy) {
    setEditingPolicy(policy);
    setName(policy.name);
    setDescription(policy.description ?? "");
    const existingRule = policy.rules[0] ?? emptyRule();
    setRule({
      ...existingRule,
      domains: [...existingRule.domains],
      ports: [...existingRule.ports],
    });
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
      const normalized = {
        ...rule,
        application_exe_name: rule.application_exe_name?.trim() || undefined,
        application_path: rule.application_path?.trim() || undefined,
        domains: rule.domains.map((domain) => domain.trim()).filter(Boolean),
      };
      if (!name.trim() || (!normalized.application_exe_name && !normalized.application_path))
        throw new Error("请填写规则名称及应用软件名称或路径。");
      if (editingPolicy) {
        await updateMonitorNetworkPolicy(editingPolicy.id, {
          name: name.trim(),
          description: description.trim(),
          rules: [normalized],
        });
      } else {
        await createMonitorNetworkPolicy({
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
  async function toggle(policy: MonitorNetworkPolicy) {
    try {
      await updateMonitorNetworkPolicy(policy.id, { enabled: !policy.enabled });
      policies.reload();
    } catch {
      setError("策略状态更新失败。");
    }
  }
  async function removePolicy() {
    if (!deletingPolicy) return;
    try {
      await deleteMonitorNetworkPolicy(deletingPolicy.id);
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
  const columns: TableColumn<MonitorNetworkPolicy>[] = [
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
      key: "application_exe_name",
      header: "应用软件名称",
      render: (p) => p.rules[0]?.application_exe_name ?? "—",
    },
    {
      key: "application_path",
      header: "应用软件路径",
      render: (p) => p.rules[0]?.application_path ?? "—",
    },
    {
      key: "domains",
      header: "域名",
      render: (p) => {
        const domains = p.rules[0]?.domains.join(", ") || "—";
        return (
          <span className="hx-network-policy-description" title={domains}>
            {domains.length > 30 ? `${domains.slice(0, 30)}…` : domains}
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
        <div className="hx-page-title">网络监控</div>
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
            emptyTitle="尚未配置网络策略"
            emptyDescription={
              query.keyword || query.status
                ? "请调整策略名称或状态查询条件。"
                : "新建一条策略后，Windows Agent 会在下一次拉取时自动生效。"
            }
          >
            {() => <Table columns={columns} rows={filteredPolicies} rowKey={(p) => p.id} />}
          </AsyncView>
        </MonitorTablePanel>
        <Modal
          open={open}
          title={editingPolicy ? "编辑网络访问策略" : "新建网络访问策略"}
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
          <div className="hx-network-policy-form">
            <Input label="规则名称" value={name} onChange={(e) => setName(e.target.value)} />
            <TextArea
              label="说明（可选）"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <Input
              label="应用软件名称"
              value={rule.application_exe_name ?? ""}
              placeholder="例如 chrome.exe"
              onChange={(e) =>
                setRule((value) => ({ ...value, application_exe_name: e.target.value }))
              }
            />
            <Input
              label="应用软件路径"
              value={rule.application_path ?? ""}
              placeholder="例如 C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
              onChange={(e) => setRule((value) => ({ ...value, application_path: e.target.value }))}
            />
            <TextArea
              label="域名（逗号分隔）"
              value={rule.domains.join(", ")}
              disabled={rule.block_all_network}
              placeholder="例如 example.com, api.example.com"
              onChange={(e) =>
                setRule((value) => ({ ...value, domains: e.target.value.split(",") }))
              }
            />
            <Checkbox
              checked={rule.block_all_network}
              onChange={(e) =>
                setRule((value) => ({
                  ...value,
                  block_all_network: e.target.checked,
                  domains: e.target.checked ? [] : value.domains,
                }))
              }
            >
              禁止该应用全部联网
            </Checkbox>
          </div>
        </Modal>
        <Modal
          open={deletingPolicy !== null}
          title="删除网络访问策略"
          onClose={() => setDeletingPolicy(null)}
          onOk={() => void removePolicy()}
          okText="删除"
          cancelText="取消"
          okButtonProps={{ type: "default", danger: true }}
        >
          确认删除网络策略「{deletingPolicy?.name}」？删除后无法恢复。
        </Modal>
      </div>
    </MonitorThemeProvider>
  );
}
