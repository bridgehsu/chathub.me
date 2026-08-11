import { useState } from "react";
import { Alert, Badge, Button, Input, Modal, Table } from "@hx/ui";
import type { TableColumn } from "@hx/ui";
import { useAuth } from "../auth/AuthContext";
import { can } from "../auth/rbac";
import { createMonitorNetworkPolicy, listMonitorNetworkPolicies, updateMonitorNetworkPolicy } from "../api/monitorApi";
import type { MonitorNetworkPolicy, MonitorNetworkRule } from "../api/types";
import { AsyncView } from "../components/AsyncView";
import { useAsync } from "../hooks/useAsync";

const emptyRule = (): MonitorNetworkRule => ({ id: crypto.randomUUID(), action: "block", application_exe_name: "", domains: [], ports: [], block_all_network: false });
const formatDate = (value: string) => new Date(value).toLocaleString();

export function NetworkPoliciesPage() {
  const { user, matrix } = useAuth();
  const policies = useAsync(() => listMonitorNetworkPolicies(), []);
  const writable = can(matrix, user?.role ?? null, "MONITOR_NETWORK_POLICY_WRITE");
  const [open, setOpen] = useState(false); const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState(""); const [description, setDescription] = useState(""); const [rules, setRules] = useState<MonitorNetworkRule[]>([emptyRule()]);
  function reset() { setName(""); setDescription(""); setRules([emptyRule()]); setError(null); }
  async function save() {
    try {
      const normalized = rules.map((r) => ({ ...r, application_exe_name: r.application_exe_name?.trim() || undefined, application_path: r.application_path?.trim() || undefined, domains: r.domains.map((d) => d.trim()).filter(Boolean) }));
      if (!name.trim() || normalized.some((r) => !r.application_exe_name && !r.application_path)) throw new Error("请填写策略名称及每条规则对应的应用程序。");
      await createMonitorNetworkPolicy({ name: name.trim(), description: description.trim() || undefined, enabled: true, rules: normalized }); setOpen(false); reset(); policies.reload();
    } catch (e) { setError(e instanceof Error ? e.message : "策略保存失败，请稍后重试。"); }
  }
  async function toggle(policy: MonitorNetworkPolicy) { try { await updateMonitorNetworkPolicy(policy.id, { enabled: !policy.enabled }); policies.reload(); } catch { setError("策略状态更新失败。"); } }
  const columns: TableColumn<MonitorNetworkPolicy>[] = [
    { key: "name", header: "策略", render: (p) => <div><strong>{p.name}</strong><div className="hx-page-sub">{p.description || "—"}</div></div> },
    { key: "rules", header: "规则", render: (p) => <span>{p.rules.length} 条</span> },
    { key: "enabled", header: "状态", render: (p) => <Badge tone={p.enabled ? "success" : "neutral"}>{p.enabled ? "已启用" : "已停用"}</Badge> },
    { key: "updated", header: "更新时间", render: (p) => formatDate(p.updated_at) },
    { key: "ops", header: "操作", render: (p) => writable ? <Button variant="ghost" onClick={() => void toggle(p)}>{p.enabled ? "停用" : "启用"}</Button> : "—" }
  ];
  return <div>
    <div className="hx-row" style={{ justifyContent: "space-between", marginBottom: 16 }}><div><div className="hx-page-title">网络访问策略</div><div className="hx-page-sub">按应用配置域名访问控制；终端 Agent 会解析域名并下发 WFP。</div></div>{writable && <Button onClick={() => { reset(); setOpen(true); }}>新建策略</Button>}</div>
    {error && <Alert tone="danger">{error}</Alert>}
    <AsyncView loading={policies.loading} error={policies.error} data={policies.data} onRetry={policies.reload} isEmpty={(data) => data.length === 0} emptyTitle="尚未配置网络策略" emptyDescription="新建一条策略后，Windows Agent 会在下一次拉取时自动生效。">{(data) => <Table columns={columns} rows={data} rowKey={(p) => p.id} />}</AsyncView>
    <Modal open={open} title="新建网络访问策略" onClose={() => setOpen(false)}><div className="hx-stack"><Input label="策略名称" value={name} onChange={(e) => setName(e.target.value)} /><Input label="说明（可选）" value={description} onChange={(e) => setDescription(e.target.value)} />{rules.map((rule, index) => <div className="hx-stack" key={rule.id} style={{ borderTop: "1px solid var(--hx-border, #ddd)", paddingTop: 12 }}><strong>规则 {index + 1}</strong><Input label="应用 EXE 名称或完整路径" value={rule.application_exe_name ?? rule.application_path ?? ""} placeholder="例如 chrome.exe" onChange={(e) => setRules((all) => all.map((v, i) => i === index ? { ...v, application_exe_name: e.target.value, application_path: undefined } : v))} /><Input label="域名（逗号分隔）" value={rule.domains.join(", ")} disabled={rule.block_all_network} placeholder="例如 example.com, api.example.com" onChange={(e) => setRules((all) => all.map((v, i) => i === index ? { ...v, domains: e.target.value.split(",") } : v))} /><label><input type="checkbox" checked={rule.block_all_network} onChange={(e) => setRules((all) => all.map((v, i) => i === index ? { ...v, block_all_network: e.target.checked, domains: e.target.checked ? [] : v.domains } : v))} /> 禁止该应用全部联网</label>{rules.length > 1 && <Button variant="ghost" onClick={() => setRules((all) => all.filter((_, i) => i !== index))}>删除此规则</Button>}</div>)}<Button variant="secondary" onClick={() => setRules((all) => [...all, emptyRule()])}>添加规则</Button><div className="hx-row" style={{ justifyContent: "flex-end", gap: 8 }}><Button variant="secondary" onClick={() => setOpen(false)}>取消</Button><Button onClick={() => void save()}>保存并下发</Button></div></div></Modal>
  </div>;
}
