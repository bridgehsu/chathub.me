import { useRef, useState } from 'react';
import { ChevronRight, Ellipsis, FolderPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Account, Group, Platform } from '@/lib/chathub';
import { readPref, writePref } from '@/lib/storage';
import { cn } from '@/lib/utils';
import { AccountItem, openContextMenu } from '@/components/account-item';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { ScrollArea } from '@/components/ui/scroll-area';

interface AccountPanelProps {
  platform: Platform | null;
  groups: Group[];
  accounts: Account[];
  selectedId: number | null;
  onSelect: (account: Account) => void;
  onAdd: (groupId: number | null) => void;
  onRename: (account: Account) => void;
  onMove: (account: Account, groupId: number) => void;
  onDelete: (account: Account) => void;
  onAddGroup: () => void;
  onRenameGroup: (group: Group) => void;
  onDeleteGroup: (group: Group) => void;
}

const HEADER_ACTION =
  'flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring';

function GroupHeader({
  name,
  count,
  collapsed,
  hasActive,
  onToggle,
  children,
}: {
  name: string;
  count: number;
  collapsed: boolean;
  hasActive: boolean;
  onToggle: () => void;
  children?: React.ReactNode;
}) {
  return (
    <>
      <button
        onClick={onToggle}
        aria-expanded={!collapsed}
        className="flex h-9 min-w-0 flex-1 items-center gap-1.5 rounded-md pr-2 pl-2 text-left text-[13px] font-medium text-foreground/80 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
      >
        <ChevronRight
          className={cn('size-4 shrink-0 text-muted-foreground transition-transform', !collapsed && 'rotate-90')}
        />
        <span className="truncate">{name}</span>
        <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{count}</span>
        {collapsed && hasActive && (
          <span aria-label="包含当前账号" className="size-1.5 shrink-0 rounded-full bg-primary" />
        )}
      </button>
      {children}
    </>
  );
}

function GroupSection({
  group,
  header,
  onAdd,
  onRenameGroup,
  onDeleteGroup,
  children,
}: {
  group: Group;
  header: Omit<React.ComponentProps<typeof GroupHeader>, 'name' | 'children'>;
  onAdd: () => void;
  onRenameGroup: () => void;
  onDeleteGroup: () => void;
  children: React.ReactNode;
}) {
  const triggerRef = useRef<HTMLDivElement>(null);
  return (
    <section aria-label={group.name}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            ref={triggerRef}
            className="flex items-center rounded-md pr-1.5 hover:bg-sidebar-accent/40 data-[state=open]:bg-sidebar-accent/40"
          >
            <GroupHeader name={group.name} {...header}>
              {header.collapsed && (
                <button
                  className={HEADER_ACTION}
                  title="新建账号"
                  aria-label={`在 ${group.name} 中新建账号`}
                  onClick={onAdd}
                >
                  <Plus className="size-4" />
                </button>
              )}
              <button
                className={HEADER_ACTION}
                title="分组操作"
                aria-label={`${group.name} 分组操作`}
                aria-haspopup="menu"
                onClick={(e) => openContextMenu(triggerRef.current, e.currentTarget)}
              >
                <Ellipsis className="size-4" />
              </button>
            </GroupHeader>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-44">
          <ContextMenuItem onSelect={onAdd}>
            <Plus />
            新建账号
          </ContextMenuItem>
          <ContextMenuItem onSelect={onRenameGroup}>
            <Pencil />
            重命名分组
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={onDeleteGroup}>
            <Trash2 />
            删除分组
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {!header.collapsed && (
        <div className="flex flex-col gap-0.5 pt-0.5">
          {children}
          <AddRow label={`在 ${group.name} 中新建账号`} onClick={onAdd} />
        </div>
      )}
    </section>
  );
}

function AddRow({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      className="flex w-full items-center gap-3 rounded-lg px-3 py-1.5 text-left text-[13px] text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent/55 hover:text-primary-soft-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-inset"
    >
      <span className="flex w-9 shrink-0 justify-center">
        <span className="flex size-7 items-center justify-center rounded-full border border-dashed border-current">
          <Plus className="size-3.5" />
        </span>
      </span>
      新建账号
    </button>
  );
}

export function AccountPanel({
  platform,
  groups,
  accounts,
  selectedId,
  onSelect,
  onAdd,
  onRename,
  onMove,
  onDelete,
  onAddGroup,
  onRenameGroup,
  onDeleteGroup,
}: AccountPanelProps) {
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    const saved = readPref<string[]>('collapsed-groups', []);
    return Array.isArray(saved) ? saved : [];
  });

  if (!platform) return null;

  const setOpen = (key: string, open: boolean) => {
    const next = collapsed.filter((k) => k !== key);
    if (!open) next.push(key);
    setCollapsed(next);
    writePref('collapsed-groups', next);
  };

  const headerFor = (key: string, list: Account[]) => ({
    count: list.length,
    collapsed: collapsed.includes(key),
    hasActive: list.some((a) => a.id === selectedId),
    onToggle: () => setOpen(key, collapsed.includes(key)),
  });

  const renderItems = (list: Account[]) =>
    list.map((account) => (
      <AccountItem
        key={account.id}
        account={account}
        groups={groups}
        active={account.id === selectedId}
        onSelect={onSelect}
        onRename={onRename}
        onMove={onMove}
        onDelete={onDelete}
      />
    ));

  const ungrouped = accounts.filter((a) => !a.group_id);
  const ungroupedHeader = headerFor(`none-${platform.id}`, ungrouped);
  const empty = groups.length === 0 && accounts.length === 0;

  return (
    <aside id="account-panel" aria-label="账号列表" className="flex w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground xl:w-72">
      <header className="flex h-16 shrink-0 items-center gap-2.5 px-5 select-none">
        <h1 className="min-w-0 truncate text-xl leading-tight font-semibold tracking-tight">
          {platform.name}
        </h1>
        <Badge variant="soft" className="ml-auto tabular-nums">
          {accounts.length} 个账号
        </Badge>
      </header>

      {empty ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 pb-10 text-center select-none">
          <div className="flex size-14 items-center justify-center rounded-full bg-sidebar-accent/70 text-muted-foreground">
            <FolderPlus className="size-6" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-medium">还没有分组</p>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              先新建一个分组，再在分组里添加账号
            </p>
          </div>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-3 px-2.5 pb-3 select-none">
            {groups.map((group) => {
              const list = accounts.filter((a) => a.group_id === group.id);
              const key = String(group.id);
              return (
                <GroupSection
                  key={group.id}
                  group={group}
                  header={headerFor(key, list)}
                  onAdd={() => {
                    if (collapsed.includes(key)) setOpen(key, true);
                    onAdd(group.id);
                  }}
                  onRenameGroup={() => onRenameGroup(group)}
                  onDeleteGroup={() => onDeleteGroup(group)}
                >
                  {renderItems(list)}
                </GroupSection>
              );
            })}
            {ungrouped.length > 0 && (
              <section aria-label="未分组">
                <div className="flex items-center rounded-md hover:bg-sidebar-accent/40">
                  <GroupHeader name="未分组" {...ungroupedHeader} />
                </div>
                {!ungroupedHeader.collapsed && (
                  <div className="flex flex-col gap-0.5 pt-0.5">
                    {renderItems(ungrouped)}
                    {groups.length === 0 && <AddRow label="新建账号" onClick={() => onAdd(null)} />}
                  </div>
                )}
              </section>
            )}
          </div>
        </ScrollArea>
      )}

      <div className="shrink-0 border-t border-sidebar-border p-3">
        <Button variant="soft" size="lg" className="w-full" onClick={onAddGroup}>
          <FolderPlus className="size-[18px]" />
          新建分组
        </Button>
      </div>
    </aside>
  );
}
