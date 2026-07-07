import { EmptyState, Alert } from "@hx/ui";

export function ProtocolLoginTab() {
  return (
    <div className="hx-modal-scroll">
      <EmptyState title="协议号登录" description="第一版占位入口，不接真实协议。" />
      <Alert tone="info">协议号登录将在后续版本实现；MVP 1 仅占位。</Alert>
    </div>
  );
}
