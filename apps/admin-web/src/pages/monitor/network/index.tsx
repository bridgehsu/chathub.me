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
  const [rules, setRules] = useState<MonitorNetworkRule[]>([emptyRule()]);
  function reset() {
    setName("");
    setDescription("");
    setRules([emptyRule()]);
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
    setRules(
      policy.rules.map((rule) => ({ ...rule, domains: [...rule.domains], ports: [...rule.ports] }))
    );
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
      const normalized = rules.map((r) => ({
        ...r,
        application_exe_name: r.application_exe_name?.trim() || undefined,
        application_path: r.application_path?.trim() || undefined,
        domains: r.domains.map((d) => d.trim()).filter(Boolean),
      }));
      if (!name.trim() || normalized.some((r) => !r.application_exe_name && !r.application_path))
        throw new Error("请填写策略名称及每条规则对应的应用程序。");
      if (editingPolicy) {
        await updateMonitorNetworkPolicy(editingPolicy.id, {
          name: name.trim(),
          description: description.trim(),
          rules: normalized,
        });
      } else {
        await createMonitorNetworkPolicy({
          name: name.trim(),
          description: description.trim() || undefined,
          enabled: true,
          rules: normalized,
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
      header: "策略",
      render: (p) => <strong>{p.name}</strong>,
    },
    {
      key: "description",
      header: "备注",
      render: (p) => {
        const description = p.description || "—";
        return (
          <span className="hx-network-policy-description" title={description}>
            {description.length > 30 ? `${description.slice(0, 30)}…` : description}
          </span>
        );
      },
    },
    {
      key: "rules",
      header: "规则",
      render: (p) => <span>{p.rules.length} 条</span>,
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
      header: "更新时间",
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
            <section className="hx-network-policy-form__section">
              <div className="hx-network-policy-form__section-title">基础信息</div>
              <div className="hx-network-policy-form__fields">
                <Input label="策略名称" value={name} onChange={(e) => setName(e.target.value)} />
                <TextArea
                  label="说明（可选）"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
            </section>
            <section className="hx-network-policy-form__section">
              <div className="hx-network-policy-form__section-title">访问规则</div>
              {rules.map((rule, index) => (
                <div className="hx-network-policy-rule" key={rule.id}>
                  <div className="hx-network-policy-rule__header">
                    <strong>规则 {index + 1}</strong>
                    {rules.length > 1 && (
                      <Button
                        variant="ghost"
                        onClick={() => setRules((all) => all.filter((_, i) => i !== index))}
                      >
                        删除规则
                      </Button>
                    )}
                  </div>
                  <div className="hx-network-policy-rule__fields">
                    <Input
                      label="应用 EXE 名称或完整路径"
                      value={rule.application_exe_name ?? rule.application_path ?? ""}
                      placeholder="例如 chrome.exe"
                      onChange={(e) =>
                        setRules((all) =>
                          all.map((v, i) =>
                            i === index
                              ? {
                                  ...v,
                                  application_exe_name: e.target.value,
                                  application_path: undefined,
                                }
                              : v
                          )
                        )
                      }
                    />
                    <TextArea
                      label="域名（逗号分隔）"
                      value={rule.domains.join(", ")}
                      disabled={rule.block_all_network}
                      placeholder="例如 example.com, api.example.com"
                      onChange={(e) =>
                        setRules((all) =>
                          all.map((v, i) =>
                            i === index ? { ...v, domains: e.target.value.split(",") } : v
                          )
                        )
                      }
                    />
                  </div>
                  <Checkbox
                    checked={rule.block_all_network}
                    onChange={(e) =>
                      setRules((all) =>
                        all.map((v, i) =>
                          i === index
                            ? {
                                ...v,
                                block_all_network: e.target.checked,
                                domains: e.target.checked ? [] : v.domains,
                              }
                            : v
                        )
                      )
                    }
                  >
                    禁止该应用全部联网
                  </Checkbox>
                </div>
              ))}
            </section>
            <Button
              className="hx-network-policy-form__add-rule"
              variant="secondary"
              onClick={() => setRules((all) => [...all, emptyRule()])}
            >
              + 添加规则
            </Button>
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
