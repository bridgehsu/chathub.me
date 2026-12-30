import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  House,
  Minus,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  UserRound,
  X,
  ZoomIn,
  type LucideIcon,
} from 'lucide-react';
import { PROXY_LABELS, type Account } from '@/lib/chathub';
import { readPref, writePref } from '@/lib/storage';
import type { WebviewController } from '@/lib/use-webview';
import { cn } from '@/lib/utils';
import { AccountAvatar, PlatformLogo } from '@/components/platform-icon';
import { Button } from '@/components/ui/button';

type PanelKey = 'account' | 'zoom';

const PANEL_TITLES: Record<PanelKey, string> = { account: '账号信息', zoom: '页面缩放' };
const ZOOM_PRESETS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

const percent = (zoom: number) => `${Math.round(zoom * 100)}%`;

// SQLite datetime('now') 为 UTC
function formatDate(value: string) {
  const date = new Date(`${value.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
}

function hostOf(url: string) {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

function ToolButton({
  icon: Icon,
  label,
  title,
  active,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  title?: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title ?? label}
      aria-pressed={active}
      className={cn(
        'group flex w-full flex-col items-center gap-1 rounded-lg py-1 text-[11px] leading-none outline-none transition-colors',
        'disabled:pointer-events-none disabled:opacity-35',
        active ? 'text-primary-soft-foreground' : 'text-muted-foreground hover:text-foreground',
      )}
    >
      <span
        className={cn(
          'flex h-8 w-11 items-center justify-center rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-sidebar-ring',
          active ? 'bg-primary-soft' : 'group-hover:bg-rail-accent',
        )}
      >
        <Icon className="size-[18px]" />
      </span>
      <span className="tabular-nums">{label}</span>
    </button>
  );
}

function InfoRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}

interface SideToolbarProps {
  account: Account | null;
  webview: WebviewController;
  onRename: (account: Account) => void;
  onDelete: (account: Account) => void;
}

export function SideToolbar({ account, webview, onRename, onDelete }: SideToolbarProps) {
  const [panel, setPanelState] = useState<PanelKey | null>(() => {
    const saved = readPref<PanelKey | null>('side-panel', null);
    return saved && saved in PANEL_TITLES ? saved : null;
  });

  const setPanel = (next: PanelKey | null) => {
    setPanelState(next);
    writePref('side-panel', next);
  };
  const toggle = (key: PanelKey) => setPanel(panel === key ? null : key);
  const open = account ? panel : null;

  return (
    <>
      {account && open && (
        <aside
          aria-label={PANEL_TITLES[open]}
          className="absolute inset-y-0 right-16 z-10 flex w-72 shrink-0 flex-col border-l border-sidebar-border bg-sidebar shadow-2xl shadow-black/50 xl:static xl:shadow-none"
        >
          <div className="flex h-14 shrink-0 items-center justify-between pr-3 pl-5">
            <h2 className="text-[15px] font-semibold">{PANEL_TITLES[open]}</h2>
            <Button
              variant="ghost"
              size="icon"
              className="size-8 text-muted-foreground"
              aria-label="收起面板"
              title="收起面板"
              onClick={() => setPanel(null)}
            >
              <X className="size-[18px]" />
            </Button>
          </div>

          {open === 'account' ? (
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 pb-5">
              <div className="flex flex-col items-center gap-3 py-4 text-center">
                <AccountAvatar account={account} />
                <p className="max-w-full text-lg leading-snug font-medium break-words">
                  {account.label}
                </p>
              </div>
              <dl className="mt-2 divide-y divide-sidebar-border border-y border-sidebar-border">
                <InfoRow label="平台">
                  <span className="inline-flex items-center gap-1.5">
                    <PlatformLogo
                      platformKey={account.platform_key}
                      color={account.platform_color}
                      className="size-[18px]"
                    />
                    {account.platform_name}
                  </span>
                </InfoRow>
                <InfoRow label="分组">
                  {account.group_name || <span className="text-muted-foreground">未分组</span>}
                </InfoRow>
                <InfoRow label="备注">
                  {account.note || <span className="text-muted-foreground">未填写</span>}
                </InfoRow>
                <InfoRow label="VPN 代理">
                  {account.proxy ? (
                    <span className="break-all">
                      <span className="text-primary-soft-foreground">{PROXY_LABELS[account.proxy.type]}</span>{' '}
                      {account.proxy.host}:{account.proxy.port}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">未启用</span>
                  )}
                </InfoRow>
                <InfoRow label="网址">{hostOf(account.platform_url)}</InfoRow>
                <InfoRow label="添加时间">{formatDate(account.created_at)}</InfoRow>
              </dl>
              <div className="mt-5 grid gap-2">
                <Button variant="soft" onClick={() => onRename(account)}>
                  <Pencil />
                  编辑账号
                </Button>
                <Button
                  variant="ghost"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => onDelete(account)}
                >
                  <Trash2 />
                  删除账号
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pt-2 pb-5">
              <div className="flex items-center justify-between rounded-full bg-secondary p-1.5">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="缩小"
                  disabled={!webview.ready || !webview.canZoomOut}
                  onClick={webview.zoomOut}
                >
                  <Minus className="size-[18px]" />
                </Button>
                <output aria-live="polite" className="text-xl font-medium tabular-nums">
                  {percent(webview.zoom)}
                </output>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="放大"
                  disabled={!webview.ready || !webview.canZoomIn}
                  onClick={webview.zoomIn}
                >
                  <Plus className="size-[18px]" />
                </Button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {ZOOM_PRESETS.map((z) => (
                  <Button
                    key={z}
                    size="sm"
                    variant={webview.zoom === z ? 'soft' : 'outline'}
                    className="px-0 tabular-nums"
                    aria-pressed={webview.zoom === z}
                    disabled={!webview.ready}
                    onClick={() => webview.setZoom(z)}
                  >
                    {percent(z)}
                  </Button>
                ))}
              </div>
              <p className="text-[13px] leading-relaxed text-muted-foreground">
                缩放比例只对当前账号生效，下次打开时会保留。
              </p>
              <Button
                variant="outline"
                disabled={!webview.ready || webview.zoom === 1}
                onClick={webview.resetZoom}
              >
                恢复默认大小
              </Button>
            </div>
          )}
        </aside>
      )}

      <div
        role="toolbar"
        aria-label="工具栏"
        aria-orientation="vertical"
        className="flex w-16 shrink-0 flex-col items-center gap-2 overflow-y-auto border-l border-sidebar-border bg-rail px-1 py-3 select-none"
      >
        <ToolButton
          icon={UserRound}
          label="账号"
          title="账号信息"
          active={open === 'account'}
          disabled={!account}
          onClick={() => toggle('account')}
        />
        <ToolButton
          icon={ZoomIn}
          label={account && webview.zoom !== 1 ? percent(webview.zoom) : '缩放'}
          title="页面缩放"
          active={open === 'zoom'}
          disabled={!account}
          onClick={() => toggle('zoom')}
        />
        <span aria-hidden className="my-1 h-px w-8 shrink-0 bg-rail-accent" />
        <ToolButton
          icon={webview.loading && webview.ready ? X : RotateCw}
          label={webview.loading && webview.ready ? '停止' : '刷新'}
          disabled={!webview.ready}
          onClick={webview.loading ? webview.stop : webview.reload}
        />
        <ToolButton icon={ArrowLeft} label="后退" disabled={!webview.canGoBack} onClick={webview.goBack} />
        <ToolButton
          icon={ArrowRight}
          label="前进"
          disabled={!webview.canGoForward}
          onClick={webview.goForward}
        />
        <ToolButton
          icon={House}
          label="首页"
          title="回到平台首页"
          disabled={!webview.ready}
          onClick={webview.goHome}
        />
      </div>
    </>
  );
}
