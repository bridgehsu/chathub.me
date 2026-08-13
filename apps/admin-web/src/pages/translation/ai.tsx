import { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, PasswordInput, Select, Switch } from "@hx/ui";
import { useAsync } from "../../hooks/useAsync";
import { AsyncView } from "../../components/AsyncView";
import { useAuth } from "../../auth/AuthContext";
import { can } from "../../auth/rbac";
import { ApiError } from "../../api/errors";
import {
  getIntegrationSettings,
  updateIntegrationSettings,
  type IntegrationSettingsPatch,
} from "../../api/settingsApi";
import type {
  AiProvider,
  IntegrationSettings,
  MultiAgentConfig,
  MultiAgentStrategy,
} from "../../api/types";

const PROVIDERS: Array<{ value: AiProvider; label: string }> = [
  { value: "openai", label: "OpenAI" },
  { value: "claude_code", label: "Claude Code" },
  { value: "anthropic", label: "Anthropic" },
  { value: "custom", label: "Custom" },
];
const STRATEGIES: Array<{ value: MultiAgentStrategy; label: string }> = [
  { value: "supervisor", label: "Supervisor" },
  { value: "sequential", label: "Sequential" },
  { value: "parallel", label: "Parallel" },
];

type ProviderForm = Record<
  AiProvider,
  { model: string; key: string; clear: boolean; base_url: string; command: string }
>;

function emptyProviderForm(settings: IntegrationSettings): ProviderForm {
  return Object.fromEntries(
    PROVIDERS.map(({ value }) => {
      const provider = settings.ai.providers[value];
      return [
        value,
        {
          model: provider.model,
          key: "",
          clear: false,
          base_url: provider.base_url ?? "",
          command: provider.command ?? "",
        },
      ];
    })
  ) as ProviderForm;
}

function configuredBadge(configured: boolean) {
  return (
    <Badge tone={configured ? "success" : "neutral"}>{configured ? "已配置" : "未配置"}</Badge>
  );
}

function buildProviderPatch(
  providerForm: ProviderForm
): NonNullable<NonNullable<IntegrationSettingsPatch["ai"]>["providers"]> {
  const providers: NonNullable<NonNullable<IntegrationSettingsPatch["ai"]>["providers"]> = {};
  for (const { value } of PROVIDERS) {
    const form = providerForm[value];
    providers[value] = {
      model: form.model,
      ...(form.key.trim() ? { api_key: form.key.trim() } : {}),
      ...(form.clear ? { clear_api_key: true } : {}),
      ...(value === "custom" || value === "openai"
        ? { base_url: form.base_url.trim() || null }
        : {}),
      ...(value === "claude_code" ? { command: form.command.trim() || null } : {}),
    };
  }
  return providers;
}

export function AiSettingsPage() {
  const { user, matrix } = useAuth();
  const canUpdate = can(matrix, user?.role ?? null, "SETTINGS_UPDATE");
  const { data, loading, error, reload } = useAsync(() => getIntegrationSettings(), []);
  const [activeProvider, setActiveProvider] = useState<AiProvider>("openai");
  const [providerForm, setProviderForm] = useState<ProviderForm | null>(null);
  const [multiAgent, setMultiAgent] = useState<MultiAgentConfig | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!data) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setActiveProvider(data.ai.active_provider);

    setProviderForm(emptyProviderForm(data));

    setMultiAgent({
      ...data.ai.multi_agent,
      agents: data.ai.multi_agent.agents.map((agent) => ({ ...agent })),
    });
  }, [data]);

  function updateProvider(provider: AiProvider, patch: Partial<ProviderForm[AiProvider]>) {
    setProviderForm((current) =>
      current ? { ...current, [provider]: { ...current[provider], ...patch } } : current
    );
  }

  function updateAgent(index: number, patch: Partial<MultiAgentConfig["agents"][number]>) {
    setMultiAgent((current) => {
      if (!current) return current;
      const agents = current.agents.map((agent, i) =>
        i === index ? { ...agent, ...patch } : agent
      );
      return { ...current, agents };
    });
  }

  function addAgent() {
    setMultiAgent((current) => {
      if (!current) return current;
      const nextIndex = current.agents.length + 1;
      return {
        ...current,
        agents: [
          ...current.agents,
          {
            id: `agent-${nextIndex}`,
            name: `Agent ${nextIndex}`,
            provider: activeProvider,
            model: providerForm?.[activeProvider]?.model || "default",
            role: "worker",
            enabled: true,
          },
        ],
      };
    });
  }

  function removeAgent(index: number) {
    setMultiAgent((current) =>
      current ? { ...current, agents: current.agents.filter((_, i) => i !== index) } : current
    );
  }

  async function save() {
    if (!providerForm || !multiAgent) return;
    setSaving(true);
    setSaveError(null);
    setSaved(false);
    try {
      const next = await updateIntegrationSettings({
        ai: {
          active_provider: activeProvider,
          providers: buildProviderPatch(providerForm),
          multi_agent: multiAgent,
        },
      });
      setActiveProvider(next.ai.active_provider);
      setProviderForm(emptyProviderForm(next));
      setMultiAgent({
        ...next.ai.multi_agent,
        agents: next.ai.multi_agent.agents.map((agent) => ({ ...agent })),
      });
      setSaved(true);
      reload();
    } catch (e) {
      setSaveError(e instanceof ApiError ? e.message : "保存失败。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="hx-page-title">AI 设置</div>
      <AsyncView loading={loading} error={error} data={data} onRetry={reload} isEmpty={() => false}>
        {(settings) => {
          if (!providerForm || !multiAgent) return null;
          return (
            <div className="hx-stack" style={{ maxWidth: 980 }}>
              <Alert tone="info">
                配置通用 AI Provider 与 multi-agent。密钥加密保存且不会回显。
                {canUpdate ? "" : " 当前角色只读。"}
              </Alert>
              {saved && <Alert tone="success">AI 设置已保存。</Alert>}
              {saveError && <Alert tone="danger">{saveError}</Alert>}

              <Card title="AI Provider">
                <div className="hx-stack">
                  <Select
                    label="默认 Provider"
                    options={PROVIDERS}
                    value={activeProvider}
                    disabled={!canUpdate}
                    onChange={(e) => setActiveProvider(e.target.value as AiProvider)}
                  />
                  {PROVIDERS.map(({ value, label }) => {
                    const provider = settings.ai.providers[value];
                    const form = providerForm[value];
                    return (
                      <div
                        key={value}
                        style={{
                          border: "1px solid var(--hx-border)",
                          borderRadius: "var(--hx-radius-md)",
                          padding: "var(--hx-space-3)",
                        }}
                      >
                        <div
                          className="hx-row"
                          style={{
                            justifyContent: "space-between",
                            gap: "var(--hx-space-2)",
                            alignItems: "center",
                            marginBottom: "var(--hx-space-2)",
                          }}
                        >
                          <b>{label}</b>
                          {configuredBadge(provider.configured)}
                        </div>
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-3)", flexWrap: "wrap" }}
                        >
                          <Input
                            label="默认模型"
                            value={form.model}
                            disabled={!canUpdate}
                            onChange={(e) => updateProvider(value, { model: e.target.value })}
                          />
                          <PasswordInput
                            label="API Key"
                            placeholder={
                              provider.configured ? "已配置，留空不修改" : "粘贴新的 API key"
                            }
                            value={form.key}
                            disabled={!canUpdate || form.clear}
                            onChange={(e) => updateProvider(value, { key: e.target.value })}
                            autoComplete="off"
                          />
                          {(value === "custom" || value === "openai") && (
                            <Input
                              label="Base URL"
                              value={form.base_url}
                              disabled={!canUpdate}
                              onChange={(e) => updateProvider(value, { base_url: e.target.value })}
                            />
                          )}
                          {value === "claude_code" && (
                            <Input
                              label="命令"
                              value={form.command}
                              disabled={!canUpdate}
                              onChange={(e) => updateProvider(value, { command: e.target.value })}
                            />
                          )}
                        </div>
                        <div className="hx-panel-row" style={{ marginTop: "var(--hx-space-2)" }}>
                          <span>清除已保存 key</span>
                          <Switch
                            checked={form.clear}
                            disabled={!canUpdate}
                            onChange={(checked) => updateProvider(value, { clear: checked })}
                            label={`清除 ${label} key`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>

              <Card title="Multi-agent">
                <div className="hx-stack">
                  <div className="hx-panel-row">
                    <span>启用 Multi-agent</span>
                    <Switch
                      checked={multiAgent.enabled}
                      disabled={!canUpdate}
                      onChange={(checked) => setMultiAgent({ ...multiAgent, enabled: checked })}
                      label="启用 Multi-agent"
                    />
                  </div>
                  <Select
                    label="策略"
                    options={STRATEGIES}
                    value={multiAgent.strategy}
                    disabled={!canUpdate}
                    onChange={(e) =>
                      setMultiAgent({
                        ...multiAgent,
                        strategy: e.target.value as MultiAgentStrategy,
                      })
                    }
                  />
                  {multiAgent.agents.map((agent, index) => (
                    <div
                      key={agent.id || index}
                      style={{
                        border: "1px solid var(--hx-border)",
                        borderRadius: "var(--hx-radius-md)",
                        padding: "var(--hx-space-3)",
                      }}
                    >
                      <div
                        className="hx-row"
                        style={{
                          gap: "var(--hx-space-3)",
                          flexWrap: "wrap",
                          alignItems: "flex-end",
                        }}
                      >
                        <Input
                          label="ID"
                          value={agent.id}
                          disabled={!canUpdate}
                          onChange={(e) => updateAgent(index, { id: e.target.value })}
                        />
                        <Input
                          label="名称"
                          value={agent.name}
                          disabled={!canUpdate}
                          onChange={(e) => updateAgent(index, { name: e.target.value })}
                        />
                        <Select
                          label="Provider"
                          options={PROVIDERS}
                          value={agent.provider}
                          disabled={!canUpdate}
                          onChange={(e) =>
                            updateAgent(index, { provider: e.target.value as AiProvider })
                          }
                        />
                        <Input
                          label="模型"
                          value={agent.model}
                          disabled={!canUpdate}
                          onChange={(e) => updateAgent(index, { model: e.target.value })}
                        />
                        <Input
                          label="角色"
                          value={agent.role}
                          disabled={!canUpdate}
                          onChange={(e) => updateAgent(index, { role: e.target.value })}
                        />
                        <div
                          className="hx-row"
                          style={{ gap: "var(--hx-space-2)", alignItems: "center" }}
                        >
                          <Switch
                            checked={agent.enabled}
                            disabled={!canUpdate}
                            onChange={(checked) => updateAgent(index, { enabled: checked })}
                            label="启用 agent"
                          />
                          {canUpdate && (
                            <Button variant="ghost" onClick={() => removeAgent(index)}>
                              删除
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  {canUpdate && (
                    <Button variant="secondary" onClick={addAgent}>
                      添加 Agent
                    </Button>
                  )}
                </div>
              </Card>

              <Card title="安全">
                <div className="hx-stack">
                  <div className="hx-panel-row">
                    <span>密钥明文返回</span>
                    <Badge tone={settings.safety.no_key_plaintext_returned ? "success" : "danger"}>
                      {settings.safety.no_key_plaintext_returned ? "否" : "是"}
                    </Badge>
                  </div>
                  <div className="hx-panel-row">
                    <span>AI 自动发送</span>
                    <Badge tone="success">禁用</Badge>
                  </div>
                </div>
              </Card>

              {canUpdate && (
                <div className="hx-row" style={{ justifyContent: "flex-end" }}>
                  <Button variant="primary" loading={saving} onClick={() => void save()}>
                    保存 AI 设置
                  </Button>
                </div>
              )}
            </div>
          );
        }}
      </AsyncView>
    </div>
  );
}
