import { useEffect, useRef } from 'react';
import { PanelLeftOpen, Plus, RotateCw, ShieldCheck, TriangleAlert, WifiOff } from 'lucide-react';
import type { Account, Platform } from '@/lib/chathub';
import { accountPartition } from '@/lib/chathub';
import type { WebviewController, WebviewManager } from '@/lib/use-webview';
import { cn } from '@/lib/utils';
import { BrandLogo, BrandName } from '@/components/brand-logo';
import { Button } from '@/components/ui/button';

interface ChatWebviewProps {
  account: Account | null;
  openAccounts: Account[];
  loaded: boolean;
  platform: Platform | null;
  hasAccounts: boolean;
  webviews: WebviewManager;
  onAdd: () => void;
  // 仅在账号列表收起时传入
  onExpandPanel?: () => void;
  onEdit: (account: Account) => void;
}

interface WebviewPaneProps {
  account: Account;
  active: boolean;
  webview: WebviewController;
  attach: WebviewManager['attach'];
  onEdit: (account: Account) => void;
}

function WebviewPane({ account, active, webview, attach, onEdit }: WebviewPaneProps) {
  const ref = useRef<HTMLElement | null>(null);
  const partition = accountPartition(account);
  const url = account.platform_url;
  const instance = webview.instance;

  // 只在挂载时加载一次，切换标签或重命名都不会刷新页面
  useEffect(() => {
    if (!ref.current || !instance) return;
    return attach(instance, ref.current, partition, url);
  }, [attach, instance, partition, url]);

  // 切到后台时交出键盘焦点，避免输入落到看不见的页面
  useEffect(() => {
    if (!active && ref.current && document.activeElement === ref.current) ref.current.blur();
  }, [active]);

  return (
    // 用 visibility 隐藏以保留页面尺寸，聊天列表的滚动位置不会丢失
    <div
      data-active={active}
      inert={!active}
      aria-hidden={!active}
      className={cn('absolute inset-0', active ? 'z-[1]' : 'pointer-events-none invisible')}
    >
      <webview className="chat-webview" ref={ref as never} allowpopups />
      {webview.error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-background px-8 text-center">
          <div className="mb-5 flex size-16 items-center justify-center rounded-full bg-secondary text-muted-foreground">
            {webview.crashed ? <TriangleAlert className="size-7" /> : <WifiOff className="size-7" />}
          </div>
          <h2 className="text-lg font-medium">
            {webview.crashed ? `${account.platform_name} 页面已停止运行` : `无法打开 ${account.platform_name}`}
          </h2>
          <p className="mt-2 max-w-sm text-sm leading-6 text-balance text-muted-foreground">
            {webview.crashed
              ? '页面意外退出，重试后会重新加载。'
              : account.proxy
              ? '请检查该账号的 VPN 代理是否可用。代理不可用时不会改用本机网络。'
              : '请检查网络连接后重试。'}
          </p>
          <p className="mt-1 font-mono text-xs text-muted-foreground/70">{webview.error}</p>
          <div className="mt-6 flex gap-2">
            {account.proxy && !webview.crashed && (
              <Button variant="outline" onClick={() => onEdit(account)}>
                修改代理
              </Button>
            )}
            <Button onClick={webview.retry}>
              <RotateCw />
              重试
            </Button>
          </div>
        </div>
      )}
      {webview.loading && (
        <div aria-hidden className="loading-bar absolute inset-x-0 top-0 h-0.5 overflow-hidden" />
      )}
    </div>
  );
}

export function ChatWebview({
  account,
  openAccounts,
  loaded,
  platform,
  hasAccounts,
  webviews,
  onAdd,
  onExpandPanel,
  onEdit,
}: ChatWebviewProps) {
  return (
    <>
      {/* 每个打开的账号常驻一个 webview：partition 挂载后无法更改，代理变更时重建 */}
      {openAccounts.map((item) => {
        const webview = webviews.controllerFor(item);
        return (
          <WebviewPane
            key={webview.instance}
            account={item}
            active={item.id === account?.id}
            webview={webview}
            attach={webviews.attach}
            onEdit={onEdit}
          />
        );
      })}
      {!account && loaded && (
        <EmptyState platform={platform} hasAccounts={hasAccounts} onAdd={onAdd} onExpandPanel={onExpandPanel} />
      )}
    </>
  );
}

function EmptyState({
  platform,
  hasAccounts,
  onAdd,
  onExpandPanel,
}: Pick<ChatWebviewProps, 'platform' | 'hasAccounts' | 'onAdd' | 'onExpandPanel'>) {
  return (
    <div className="absolute inset-0 flex flex-col items-center overflow-hidden border-b-4 border-primary bg-background px-8 text-center select-none">
      <div aria-hidden className="chat-wallpaper pointer-events-none absolute inset-0" />
      <div className="relative flex flex-1 flex-col items-center justify-center">
        <BrandLogo className="mb-7 size-20 drop-shadow-[0_12px_32px_rgba(37,211,102,0.3)]" />
        <h2 className="text-[28px] leading-tight font-light">
          欢迎使用 <span className="font-medium">
            <BrandName />
          </span>
        </h2>
        <p className="mt-3 max-w-md text-sm leading-6 text-balance text-muted-foreground">
          {hasAccounts
            ? onExpandPanel
              ? '展开账号列表，选择一个账号开始聊天。'
              : '在左侧选择一个账号，开始聊天。'
            : '添加账号后，就能在一个窗口里管理多个平台的聊天。'}
        </p>
        {hasAccounts && onExpandPanel && (
          <Button size="lg" className="mt-7" onClick={onExpandPanel}>
            <PanelLeftOpen className="size-[18px]" />
            展开账号列表
          </Button>
        )}
        {platform && !hasAccounts && (
          <Button size="lg" className="mt-7" onClick={onAdd}>
            <Plus className="size-[18px]" strokeWidth={2.5} />
            新建 {platform.name} 账号
          </Button>
        )}
      </div>
      <p className="relative mb-8 flex items-center gap-1.5 rounded-full bg-background px-3 py-1 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5" />
        每个账号使用独立的登录会话
      </p>
    </div>
  );
}
