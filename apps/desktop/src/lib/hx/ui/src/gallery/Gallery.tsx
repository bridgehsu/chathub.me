import { useState } from "react";
import {
  colorTokens,
  typographyTokens,
  spaceTokens,
  radiusTokens,
  cssVar
} from "@hx/design-tokens";
import {
  platforms,
  adminNav,
  subAccounts,
  auditLogs,
  homeMetrics,
  aiSuggestions,
  bubbles
} from "@hx/mock-data";
import type { MockSubAccount, MockAuditLog } from "@hx/shared-types";
import { Button } from "../components/Button";
import { IconButton } from "../components/IconButton";
import { Input } from "../components/Input";
import { PasswordInput } from "../components/PasswordInput";
import { Textarea } from "../components/Textarea";
import { Switch } from "../components/Switch";
import { Select } from "../components/Select";
import { Tabs } from "../components/Tabs";
import { StatusDot } from "../components/StatusDot";
import { Badge } from "../components/Badge";
import { Card } from "../components/Card";
import { SidebarItem } from "../components/SidebarItem";
import { PlatformIconButton } from "../components/PlatformIconButton";
import { Alert, SafetyNotice } from "../components/Alert";
import { EmptyState } from "../components/EmptyState";
import { Skeleton } from "../components/Skeleton";
import { Tooltip } from "../components/Tooltip";
import { Modal } from "../components/Modal";
import { Drawer } from "../components/Drawer";
import { Table, type TableColumn } from "../components/Table";

const PLATFORM_GLYPH: Record<string, string> = {
  whatsapp: "WA",
  telegram: "TG",
  line: "LN",
  messenger: "MS",
  instagram: "IG",
  facebook: "FB",
  zalo: "ZL",
  chrome: "CR"
};

const ACCENTS = [
  { label: "星空绿（默认）", value: "#1fd18e" },
  { label: "极光青", value: "#22d3ee" },
  { label: "钴蓝", value: "#5b8cff" },
  { label: "琥珀", value: "#f5a623" }
];

export interface GalleryProps {
  /** 端标识，证明同一 Gallery 在客户端与后台复用。 */
  appName: string;
  appTag: string;
}

export function Gallery({ appName, appTag }: GalleryProps) {
  const [tab, setTab] = useState("fingerprint");
  const [switchOn, setSwitchOn] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [accent, setAccent] = useState("#1fd18e");

  const applyAccent = (value: string) => {
    setAccent(value);
    document.documentElement.style.setProperty("--hx-accent-green-500", value);
  };

  const accountCols: TableColumn<MockSubAccount>[] = [
    { key: "name", header: "用户名" },
    { key: "role", header: "角色", render: (r) => <Badge tone="info">{r.role}</Badge> },
    { key: "team", header: "团队" },
    {
      key: "status",
      header: "状态",
      render: (r) => (
        <span className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
          <StatusDot status={r.status === "online" ? "online" : r.status === "disabled" ? "error" : "offline"} />
          {r.status}
        </span>
      )
    },
    { key: "boundAccounts", header: "绑定账号" }
  ];

  const auditCols: TableColumn<MockAuditLog>[] = [
    { key: "time", header: "时间" },
    { key: "actor", header: "操作人" },
    { key: "role", header: "角色" },
    { key: "action", header: "动作" },
    { key: "target", header: "目标" },
    {
      key: "result",
      header: "结果",
      render: (r) => <Badge tone={r.result === "allow" ? "success" : "danger"}>{r.result}</Badge>
    },
    { key: "reasonCode", header: "reason code", render: (r) => r.reasonCode ?? "—" }
  ];

  return (
    <div className="hx-root hx-starfield" style={{ minHeight: "100vh" }}>
      <header
        style={{
          position: "sticky",
          top: 0,
          zIndex: "var(--hx-z-sticky)" as unknown as number,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "var(--hx-space-3) var(--hx-space-6)",
          background: "rgba(10,14,26,0.8)",
          backdropFilter: "blur(8px)",
          borderBottom: "1px solid var(--hx-border-subtle)"
        }}
      >
        <div className="hx-row" style={{ gap: "var(--hx-space-3)" }}>
          <span style={{ fontSize: "var(--hx-fs-20)", fontWeight: 600 }}>HX Translator</span>
          <Badge tone="success">{appTag}</Badge>
          <span style={{ color: "var(--hx-text-secondary)", fontSize: "var(--hx-fs-13)" }}>
            {appName} · 组件总览（MVP 1 / T1）
          </span>
        </div>
        <div className="hx-row">
          <Tooltip content="共享 token 单一来源：改一处主色，两端同步">
            <Badge tone="neutral">Starfield Tokens</Badge>
          </Tooltip>
        </div>
      </header>

      <main className="hx-stack" style={{ padding: "var(--hx-space-6)", gap: "var(--hx-space-6)", maxWidth: 1200, margin: "0 auto" }}>
        <Card title="① 单一来源证明（Single Source of Truth）">
          <div className="hx-stack">
            <Alert tone="info">
              下方所有组件颜色均来自 <code>@hx/design-tokens/tokens.css</code> 的 CSS 变量。点击切换主色，
              页面内全部组件（按钮 / 开关 / Tab / 选中态 / glow）实时联动；客户端与后台引用同一文件，故两端同步。
            </Alert>
            <div className="hx-row">
              {ACCENTS.map((a) => (
                <Button
                  key={a.value}
                  variant={accent === a.value ? "primary" : "secondary"}
                  onClick={() => applyAccent(a.value)}
                >
                  {a.label}
                </Button>
              ))}
            </div>
            <div className="hx-row">
              <Switch checked={switchOn} onChange={setSwitchOn} label="联动示例开关" />
              <Badge tone="success">success</Badge>
              <span style={{ color: "var(--hx-accent-green-400)" }}>
                当前 --hx-accent-green-500 = {accent}
              </span>
            </div>
          </div>
        </Card>

        <Card title="② 颜色 token">
          <div className="hx-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))" }}>
            {colorTokens.map((t) => (
              <div key={t.name} className="hx-row" style={{ gap: "var(--hx-space-2)" }}>
                <span
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: "var(--hx-radius-sm)",
                    background: cssVar(t.name),
                    border: "1px solid var(--hx-border-strong)"
                  }}
                />
                <span style={{ fontSize: "var(--hx-fs-12)" }}>
                  <div>{t.label}</div>
                  <code style={{ color: "var(--hx-text-muted)" }}>{t.name}</code>
                </span>
              </div>
            ))}
          </div>
        </Card>

        <Card title="③ 字体 / 间距 / 圆角 token">
          <div className="hx-stack">
            {typographyTokens.map((t) => (
              <div key={t.name} style={{ fontSize: cssVar(t.name) }}>
                {t.sample} <code style={{ color: "var(--hx-text-muted)", fontSize: "var(--hx-fs-12)" }}>{t.name}</code>
              </div>
            ))}
            <div className="hx-row">
              {spaceTokens.map((s) => (
                <div key={s} style={{ textAlign: "center" }}>
                  <div style={{ width: cssVar(s), height: cssVar(s), background: "var(--hx-accent-green-500)", borderRadius: 2 }} />
                  <code style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>{s.replace("--hx-", "")}</code>
                </div>
              ))}
            </div>
            <div className="hx-row">
              {radiusTokens.map((r) => (
                <div key={r} style={{ textAlign: "center" }}>
                  <div style={{ width: 40, height: 40, background: "var(--hx-bg-space-600)", border: "1px solid var(--hx-border-strong)", borderRadius: cssVar(r) }} />
                  <code style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)" }}>{r.replace("--hx-radius-", "")}</code>
                </div>
              ))}
            </div>
          </div>
        </Card>

        <Card title="④ Button（primary / secondary / danger / ghost / disabled / loading）">
          <div className="hx-row">
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="danger">Danger</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="primary" disabled>Disabled</Button>
            <Button variant="primary" loading>Loading</Button>
            <IconButton label="设置">⚙</IconButton>
          </div>
          <p style={{ color: "var(--hx-text-muted)", fontSize: "var(--hx-fs-12)", marginTop: "var(--hx-space-2)" }}>
            hover / active / focus 态请用鼠标悬停或键盘 Tab 聚焦查看（focus ring）。
          </p>
        </Card>

        <Card title="⑤ 输入类（Input / Password / Textarea / Select / Switch）含 error / disabled / focus">
          <div className="hx-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
            <Input label="账号" placeholder="请输入账号" defaultValue="agent-001" />
            <Input label="错误态" placeholder="error" error="账号或密码错误" defaultValue="bad" />
            <Input label="禁用态" placeholder="disabled" disabled />
            <PasswordInput label="密码" placeholder="请输入密码" defaultValue="secret" />
            <Select label="接收语言" defaultValue="zh" options={[{ value: "zh", label: "简体中文" }, { value: "en", label: "英语" }]} />
            <div>
              <label className="hx-field-label">自动检测语言</label>
              <Switch checked={switchOn} onChange={setSwitchOn} label="自动检测语言" />
            </div>
          </div>
          <div style={{ marginTop: "var(--hx-space-3)" }}>
            <Textarea label="备注" placeholder="客服备注（mock）" />
          </div>
        </Card>

        <Card title="⑥ Tabs（模拟「会话配置」三 Tab）">
          <Tabs
            value={tab}
            onChange={setTab}
            items={[
              { key: "fingerprint", label: "指纹配置" },
              { key: "proxy", label: "代理配置" },
              { key: "protocol", label: "协议号登录" }
            ]}
          >
            <div style={{ padding: "var(--hx-space-3) 0", color: "var(--hx-text-secondary)" }}>
              当前 Tab：<b style={{ color: "var(--hx-text-primary)" }}>{tab}</b>（T1 仅演示 Tab 交互，无真实表单逻辑）
            </div>
          </Tabs>
        </Card>

        <Card title="⑦ 左侧平台栏 / 后台导航（active vs 占位/规划）">
          <div className="hx-row" style={{ alignItems: "flex-start", gap: "var(--hx-space-8)" }}>
            <div className="hx-row" style={{ gap: "var(--hx-space-1)" }}>
              {platforms.map((p) => (
                <PlatformIconButton
                  key={p.key}
                  label={p.label}
                  glyph={PLATFORM_GLYPH[p.key]}
                  active={p.status === "active"}
                  placeholder={p.status === "placeholder"}
                />
              ))}
            </div>
            <div className="hx-stack" style={{ minWidth: 200, gap: "var(--hx-space-1)" }}>
              {adminNav.map((n, i) => (
                <SidebarItem
                  key={n.key}
                  label={n.label}
                  selected={i === 0}
                  planned={n.status === "planned"}
                />
              ))}
            </div>
          </div>
        </Card>

        <Card title="⑧ Badge / StatusDot / 安全提示条">
          <div className="hx-row">
            <Badge tone="neutral">neutral</Badge>
            <Badge tone="success">success</Badge>
            <Badge tone="info">info</Badge>
            <Badge tone="warning">warning</Badge>
            <Badge tone="danger">danger</Badge>
            <span className="hx-row"><StatusDot status="online" /> online</span>
            <span className="hx-row"><StatusDot status="offline" /> offline</span>
            <span className="hx-row"><StatusDot status="busy" /> busy</span>
            <span className="hx-row"><StatusDot status="error" /> error</span>
          </div>
          <div className="hx-stack" style={{ marginTop: "var(--hx-space-3)" }}>
            <SafetyNotice>AI 助手只生成建议，<b>不会自动发送</b>；插入输入框后仍需用户确认。</SafetyNotice>
            <SafetyNotice>按 Enter 弹出翻译确认，<b>确认前不会发送</b>；Esc 取消。</SafetyNotice>
            <Alert tone="warning">敏感信息默认对 Agent 脱敏展示（就地脱敏，非遮罩）。</Alert>
            <Alert tone="danger">越权操作将被拒绝并写入审计日志（reason code 必填）。</Alert>
          </div>
        </Card>

        <Card title="⑨ Table（子账号 / 操作日志 mock）">
          <div className="hx-stack" style={{ gap: "var(--hx-space-6)" }}>
            <Table columns={accountCols} rows={subAccounts} rowKey={(r) => r.id} />
            <Table columns={auditCols} rows={auditLogs} rowKey={(r) => r.id} />
          </div>
        </Card>

        <Card title="⑩ 聊天气泡展示样式（UI §8：原文 / 分隔线 / 译文，非 overlay）">
          <div className="hx-stack" style={{ maxWidth: 480 }}>
            {bubbles.map((b) => (
              <div
                key={b.id}
                style={{
                  alignSelf: b.direction === "outgoing" ? "flex-end" : "flex-start",
                  maxWidth: "85%",
                  background: b.direction === "outgoing" ? "var(--hx-accent-green-700)" : "var(--hx-bg-space-700)",
                  color: "var(--hx-text-primary)",
                  border: "1px solid var(--hx-border-subtle)",
                  borderRadius: "var(--hx-radius-md)",
                  padding: "var(--hx-space-2) var(--hx-space-3)"
                }}
              >
                <div>{b.rawMasked}</div>
                <div style={{ borderTop: "1px dashed var(--hx-border-strong)", margin: "var(--hx-space-2) 0" }} />
                <div style={{ color: "var(--hx-accent-green-400)" }}>{b.translated}</div>
                <div style={{ fontSize: "var(--hx-fs-12)", color: "var(--hx-text-muted)", textAlign: "right", marginTop: 2 }}>
                  {b.time} {b.readState === "read" ? "✓✓" : ""} {b.redacted ? "· 已脱敏" : ""}
                </div>
              </div>
            ))}
            <p style={{ color: "var(--hx-text-muted)", fontSize: "var(--hx-fs-12)" }}>
              这是<b>静态样式演示</b>：T1 不接 WebView、不做真实 DOM 注入、无 overlay/遮罩。
            </p>
          </div>
        </Card>

        <Card title="⑪ 后台首页指标（全部 mock）">
          <div className="hx-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
            {homeMetrics.map((m) => (
              <div key={m.key} style={{ background: "var(--hx-bg-space-700)", border: "1px solid var(--hx-border-subtle)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-3)" }}>
                <div style={{ color: "var(--hx-text-secondary)", fontSize: "var(--hx-fs-12)" }}>{m.label}</div>
                <div style={{ fontSize: "var(--hx-fs-24)", fontFamily: "var(--hx-font-num)", fontWeight: 600 }}>{m.value}</div>
                <Badge tone="neutral">mock</Badge>
              </div>
            ))}
          </div>
        </Card>

        <Card title="⑫ AI 助手建议（mock，含安全提示与插入按钮）">
          <div className="hx-stack">
            <SafetyNotice>以下为 AI 建议，<b>不会自动发送</b>；点击「插入输入框」仅进入 inserted 态。</SafetyNotice>
            {aiSuggestions.map((s) => (
              <div key={s.id} className="hx-row" style={{ justifyContent: "space-between", background: "var(--hx-bg-space-700)", border: "1px solid var(--hx-border-subtle)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-3)" }}>
                <span style={{ flex: 1 }}>{s.text}</span>
                <Button variant="secondary" onClick={() => undefined}>插入输入框</Button>
              </div>
            ))}
            <div className="hx-row">
              <Button variant="ghost">重新生成</Button>
            </div>
          </div>
        </Card>

        <Card title="⑬ 空态 / 加载态 / 错误态">
          <div className="hx-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
            <div style={{ border: "1px solid var(--hx-border-subtle)", borderRadius: "var(--hx-radius-md)" }}>
              <EmptyState title="暂无会话" description="点击「新增会话」开始" action={<Button variant="primary">新增会话</Button>} />
            </div>
            <div style={{ border: "1px solid var(--hx-border-subtle)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-4)" }}>
              <div className="hx-stack">
                <Skeleton width="60%" />
                <Skeleton />
                <Skeleton width="80%" />
                <Skeleton height={40} radius="var(--hx-radius-md)" />
              </div>
            </div>
            <div style={{ border: "1px solid var(--hx-border-subtle)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-4)" }}>
              <Alert tone="danger">加载失败：网络异常（mock）。<br />翻译失败时气泡保留原文 + 失败标记，可重译。</Alert>
            </div>
          </div>
        </Card>

        <Card title="⑭ Modal / Drawer">
          <div className="hx-row">
            <Button variant="primary" onClick={() => setModalOpen(true)}>打开弹窗（翻译确认样式）</Button>
            <Button variant="secondary" onClick={() => setDrawerOpen(true)}>打开抽屉（工具栏面板样式）</Button>
          </div>
        </Card>
      </main>

      <Modal
        open={modalOpen}
        title="确认发送翻译内容"
        onClose={() => setModalOpen(false)}
        footer={
          <>
            <Button variant="ghost" onClick={() => setModalOpen(false)}>取消（Esc）</Button>
            <Button variant="primary" onClick={() => setModalOpen(false)}>确认发送</Button>
          </>
        }
      >
        <div className="hx-stack">
          <div>
            <div className="hx-field-label">原文（中文）</div>
            <div style={{ background: "var(--hx-bg-space-700)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-2) var(--hx-space-3)" }}>你好，最近怎么样？</div>
          </div>
          <div>
            <div className="hx-field-label">译文（英语）</div>
            <div style={{ background: "var(--hx-bg-space-700)", borderRadius: "var(--hx-radius-md)", padding: "var(--hx-space-2) var(--hx-space-3)" }}>Hi, how are you?</div>
          </div>
          <SafetyNotice>确认前不会发送（T1 为静态演示，按钮不触发真实发送）。</SafetyNotice>
        </div>
      </Modal>

      <Drawer open={drawerOpen} title="AI 助手" onClose={() => setDrawerOpen(false)}>
        <div className="hx-stack">
          <SafetyNotice>AI 建议不会自动发送。</SafetyNotice>
          {aiSuggestions.map((s) => (
            <Card key={s.id}>
              <div className="hx-stack">
                <span>{s.text}</span>
                <Button variant="secondary">插入输入框</Button>
              </div>
            </Card>
          ))}
        </div>
      </Drawer>
    </div>
  );
}
