import { Pencil, Trash2, X } from 'lucide-react';
import type { Account } from '@/lib/chathub';
import { PlatformLogo } from '@/components/platform-icon';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { cn } from '@/lib/utils';

interface AccountTabProps {
  account: Account;
  active: boolean;
  onSelect: (account: Account) => void;
  onClose: (account: Account) => void;
  onRename: (account: Account) => void;
  onDelete: (account: Account) => void;
}

export function AccountTab({
  account,
  active,
  onSelect,
  onClose,
  onRename,
  onDelete,
}: AccountTabProps) {
  const description = [account.platform_name, account.label, account.note]
    .filter(Boolean)
    .join(' · ');

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          onAuxClick={(e) => {
            if (e.button === 1) onClose(account);
          }}
          className={cn(
            'group relative flex h-9 max-w-48 shrink-0 items-center rounded-lg text-sm transition-colors',
            active
              ? 'bg-rail-accent font-medium text-foreground'
              : 'text-foreground/75 hover:bg-rail-accent/60 hover:text-foreground data-[state=open]:bg-rail-accent/60',
          )}
        >
          <button
            onClick={() => onSelect(account)}
            title={description}
            aria-label={description}
            aria-current={active ? 'page' : undefined}
            className="flex h-full min-w-0 items-center gap-2 rounded-lg pr-1.5 pl-2 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
          >
            <PlatformLogo
              platformKey={account.platform_key}
              color={account.platform_color}
              className="size-6"
            />
            <span className="truncate">{account.label}</span>
          </button>
          <button
            onClick={() => onClose(account)}
            title="关闭标签"
            aria-label={`关闭 ${account.label} 标签`}
            className={cn(
              'mr-1.5 flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-opacity hover:bg-foreground/15 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-sidebar-ring',
              !active && 'opacity-0 group-hover:opacity-100',
            )}
          >
            <X className="size-3.5" />
          </button>
          {active && (
            <span aria-hidden className="absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-primary" />
          )}
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-44">
        <ContextMenuLabel className="max-w-56 truncate">
          {account.platform_name} · {account.label}
        </ContextMenuLabel>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => onClose(account)}>
          <X />
          关闭标签
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => onRename(account)}>
          <Pencil />
          编辑账号
        </ContextMenuItem>
        <ContextMenuItem variant="destructive" onSelect={() => onDelete(account)}>
          <Trash2 />
          删除账号
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
