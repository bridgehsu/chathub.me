import { useRef } from 'react';
import { Check, ChevronDown, FolderInput, Pencil, ShieldCheck, Trash2 } from 'lucide-react';
import { PROXY_LABELS, type Account, type Group } from '@/lib/chathub';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuPortal,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';

// 按账号 id 固定分配头像色，重命名后颜色不变
const AVATAR_COLORS = [
  'bg-[#103a2e] text-[#5fe394]',
  'bg-[#13364a] text-[#6cc7f5]',
  'bg-[#3d2a1a] text-[#f5b26b]',
  'bg-[#2e2850] text-[#b3a6ff]',
  'bg-[#45213a] text-[#f59ad3]',
  'bg-[#0f3a3d] text-[#5fd9d3]',
];

// 复用右键菜单，在按钮位置打开
export function openContextMenu(trigger: HTMLElement | null, anchor: HTMLElement) {
  const rect = anchor.getBoundingClientRect();
  trigger?.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: Math.max(8, rect.right - 176),
      clientY: rect.bottom + 4,
    }),
  );
}

interface AccountItemProps {
  account: Account;
  groups: Group[];
  active: boolean;
  onSelect: (account: Account) => void;
  onRename: (account: Account) => void;
  onMove: (account: Account, groupId: number) => void;
  onDelete: (account: Account) => void;
}

export function AccountItem({
  account,
  groups,
  active,
  onSelect,
  onRename,
  onMove,
  onDelete,
}: AccountItemProps) {
  const triggerRef = useRef<HTMLDivElement>(null);
  const initial = (Array.from(account.label.trim())[0] ?? '?').toUpperCase();
  const { proxy } = account;
  const subtitle = account.note || (proxy ? `${PROXY_LABELS[proxy.type]} · ${proxy.host}` : '');

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={triggerRef}
          className={cn(
            'group/item relative rounded-lg transition-colors select-none',
            active
              ? 'bg-sidebar-accent text-sidebar-accent-foreground'
              : 'hover:bg-sidebar-accent/55 data-[state=open]:bg-sidebar-accent/55',
          )}
        >
          <button
            onClick={() => onSelect(account)}
            aria-current={active ? 'true' : undefined}
            className="flex w-full items-center gap-3 rounded-lg py-2 pr-10 pl-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
          >
            <span
              aria-hidden
              className={cn(
                'flex size-9 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                AVATAR_COLORS[account.id % AVATAR_COLORS.length],
              )}
            >
              {initial}
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="flex items-center gap-1.5">
                <span className="truncate text-sm leading-5 font-medium">{account.label}</span>
                {proxy && (
                  <span
                    title={`VPN 代理：${PROXY_LABELS[proxy.type]} ${proxy.host}:${proxy.port}`}
                    className="shrink-0 text-primary"
                  >
                    <ShieldCheck className="size-3.5" aria-label="已配置 VPN 代理" />
                  </span>
                )}
              </span>
              {subtitle && (
                <span className="truncate text-xs leading-4 text-muted-foreground">{subtitle}</span>
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={(e) => openContextMenu(triggerRef.current, e.currentTarget)}
            aria-label={`${account.label} 的更多操作`}
            aria-haspopup="menu"
            title="更多操作"
            className={cn(
              'absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-opacity outline-none',
              'hover:bg-foreground/10 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              !active &&
                'opacity-0 group-hover/item:opacity-100 group-data-[state=open]/item:opacity-100',
            )}
          >
            <ChevronDown className="size-[18px]" />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <ContextMenuLabel className="max-w-56 truncate">
          {account.platform_name} · {account.label}
        </ContextMenuLabel>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onRename(account)}>
          <Pencil />
          编辑账号
        </ContextMenuItem>
        {groups.some((g) => g.id !== account.group_id) && (
          <ContextMenuSub>
            <ContextMenuSubTrigger className="cursor-pointer gap-3 px-3 py-2.5 [&>svg:first-child]:text-muted-foreground">
              <FolderInput />
              移动到分组
            </ContextMenuSubTrigger>
            <ContextMenuPortal>
              <ContextMenuSubContent className="max-h-80 min-w-40 overflow-y-auto">
                {groups.map((g) => (
                  <ContextMenuItem
                    key={g.id}
                    disabled={g.id === account.group_id}
                    onSelect={() => onMove(account, g.id)}
                  >
                    <span className="max-w-48 flex-1 truncate">{g.name}</span>
                    {g.id === account.group_id && <Check />}
                  </ContextMenuItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuPortal>
          </ContextMenuSub>
        )}
        <ContextMenuItem variant="destructive" onSelect={() => onDelete(account)}>
          <Trash2 />
          删除账号
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
