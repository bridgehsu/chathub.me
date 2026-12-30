import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Account, Group, Platform } from '@/lib/chathub';
import { accountPartition, errorMessage } from '@/lib/chathub';
import { readPref, writePref } from '@/lib/storage';
import { useWebviews, zoomKey } from '@/lib/use-webview';
import { AccountPanel } from '@/components/account-panel';
import {
  AccountDialog,
  type AccountDialogTarget,
  type AccountFormValues,
} from '@/components/account-dialog';
import { ChatWebview } from '@/components/chat-webview';
import { PlatformRail } from '@/components/platform-rail';
import { GroupDialog, type GroupDialogTarget } from '@/components/group-dialog';
import { SideToolbar } from '@/components/side-toolbar';
import { TopBar } from '@/components/top-bar';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export default function App() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [platformId, setPlatformId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [openIds, setOpenIds] = useState<number[]>(() => {
    const saved = readPref<number[]>('open-tabs', []);
    return Array.isArray(saved) ? saved : [];
  });
  const [panelCollapsed, setPanelCollapsed] = useState(
    () => readPref<boolean>('account-panel-collapsed', false) === true,
  );
  const [accountDialog, setAccountDialog] = useState<AccountDialogTarget | null>(null);
  const [groupDialog, setGroupDialog] = useState<GroupDialogTarget | null>(null);
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<Group | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Account | null>(null);

  const refresh = useCallback(async () => {
    const [p, g, a] = await Promise.all([
      window.chathub.listPlatforms(),
      window.chathub.listGroups(),
      window.chathub.listAccounts(),
    ]);
    setPlatforms(p);
    setGroups(g);
    setAccounts(a);
    return { platforms: p, accounts: a };
  }, []);

  const openAccount = useCallback((account: Account) => {
    setPlatformId(account.platform_id);
    setSelectedId(account.id);
    setOpenIds((prev) => (prev.includes(account.id) ? prev : [...prev, account.id]));
  }, []);

  useEffect(() => {
    if (!window.chathub?.listGroups) {
      setLoadError('应用已更新，请完全退出后重新打开。');
      return;
    }
    refresh().then(({ platforms: p, accounts: a }) => {
      // 启动时回到上次使用的账号，否则进入第一个账号
      const lastId = readPref<number | null>('last-account', null);
      const initial = a.find((acc) => acc.id === lastId) ?? a[0];
      setOpenIds((prev) => prev.filter((id) => a.some((acc) => acc.id === id)));
      if (initial) openAccount(initial);
      else setPlatformId(p[0]?.id ?? null);
      setLoaded(true);
    }).catch((err) => setLoadError(`读取数据失败：${errorMessage(err)}`));
  }, [refresh, openAccount]);

  useEffect(() => {
    if (!loaded) return;
    writePref('open-tabs', openIds);
    if (selectedId !== null) writePref('last-account', selectedId);
  }, [loaded, openIds, selectedId]);

  const accountsByPlatform = useMemo(() => {
    const map = new Map<number, Account[]>();
    for (const account of accounts) {
      const list = map.get(account.platform_id) ?? [];
      list.push(account);
      map.set(account.platform_id, list);
    }
    return map;
  }, [accounts]);

  const accountCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const [pid, list] of accountsByPlatform) map.set(pid, list.length);
    return map;
  }, [accountsByPlatform]);

  const openAccounts = useMemo(
    () => [...new Set(openIds)].flatMap((id) => accounts.find((a) => a.id === id) ?? []),
    [openIds, accounts],
  );

  const currentPlatform = platforms.find((p) => p.id === platformId) ?? null;
  const platformAccounts = platformId ? (accountsByPlatform.get(platformId) ?? []) : [];
  const selectedAccount = accounts.find((a) => a.id === selectedId) ?? null;
  const platformGroups = groups.filter((g) => g.platform_id === platformId);
  const webviews = useWebviews(selectedAccount);
  const editAccount = (account: Account) => setAccountDialog({ mode: 'edit', account });
  const addAccount = (groupId: number | null) => {
    if (currentPlatform) setAccountDialog({ mode: 'add', platform: currentPlatform, groupId });
  };

  const setPanel = (collapsed: boolean) => {
    setPanelCollapsed(collapsed);
    writePref('account-panel-collapsed', collapsed);
  };

  const handleSelectPlatform = (platform: Platform) => {
    // 再次点击当前平台：收起或展开账号列表
    if (platform.id === platformId) setPanel(!panelCollapsed);
    if (selectedAccount?.platform_id === platform.id) return;
    setPlatformId(platform.id);
    // 优先切到该平台已打开的账号，否则打开第一个账号
    const next =
      openAccounts.find((a) => a.platform_id === platform.id) ??
      accountsByPlatform.get(platform.id)?.[0];
    if (next) openAccount(next);
    else setSelectedId(null);
  };

  const removeTab = (id: number) => {
    setOpenIds((prev) => prev.filter((x) => x !== id));
    if (id !== selectedId) return;
    // 关闭当前标签后切到相邻标签
    const index = openAccounts.findIndex((a) => a.id === id);
    const next = openAccounts[index + 1] ?? openAccounts[index - 1];
    if (next) openAccount(next);
    else setSelectedId(null);
  };

  const handleSubmitAccount = async (target: AccountDialogTarget, values: AccountFormValues) => {
    const { label, note, ...options } = values;
    if (target.mode === 'edit') {
      await window.chathub.updateAccount(target.account.id, values);
      setAccountDialog(null);
      await refresh();
      return;
    }
    const id = await window.chathub.addAccount(target.platform.id, label, note, options);
    setAccountDialog(null);
    const { accounts: latest } = await refresh();
    const created = latest.find((a) => a.id === id);
    if (created) openAccount(created);
  };

  const handleMove = async (account: Account, groupId: number) => {
    await window.chathub.updateAccount(account.id, { groupId });
    await refresh();
  };

  const handleSubmitGroup = async (target: GroupDialogTarget, name: string) => {
    if (target.mode === 'add') await window.chathub.addGroup(target.platform.id, name);
    else await window.chathub.renameGroup(target.group.id, name);
    setGroupDialog(null);
    await refresh();
  };

  const handleDeleteGroup = async () => {
    if (!deleteGroupTarget) return;
    await window.chathub.deleteGroup(deleteGroupTarget.id);
    setDeleteGroupTarget(null);
    await refresh();
  };

  if (loadError) {
    return (
      <div className="flex h-screen items-center justify-center bg-background text-sm text-muted-foreground">
        {loadError}
      </div>
    );
  }

  const deleteGroupCount = deleteGroupTarget
    ? accounts.filter((a) => a.group_id === deleteGroupTarget.id).length
    : 0;

  const handleDelete = async () => {
    if (!deleteTarget) return;
    // 先销毁页面，避免清除会话和代理时它还在联网
    removeTab(deleteTarget.id);
    setDeleteTarget(null);
    await window.chathub.deleteAccount(deleteTarget.id, accountPartition(deleteTarget));
    writePref(zoomKey(deleteTarget), undefined);
    await refresh();
  };

  return (
    <div className="flex h-screen flex-col bg-background">
      {/* 顶部：品牌与已打开的账号标签 */}
      <TopBar
        accounts={openAccounts}
        selectedId={selectedId}
        panelCollapsed={panelCollapsed}
        onTogglePanel={() => setPanel(!panelCollapsed)}
        onSelect={openAccount}
        onClose={(a) => removeTab(a.id)}
        onRename={editAccount}
        onDelete={setDeleteTarget}
      />

      <div className="relative flex min-h-0 flex-1">
        {/* 左侧第 1 栏：平台图标菜单栏 */}
        <PlatformRail
          platforms={platforms}
          selectedPlatformId={platformId}
          accountCounts={accountCounts}
          panelCollapsed={panelCollapsed}
          onSelect={handleSelectPlatform}
        />

        {/* 左侧第 2 栏：环境/账号列表 */}
        {!panelCollapsed && (
          <AccountPanel
            platform={currentPlatform}
            groups={platformGroups}
            accounts={platformAccounts}
            selectedId={selectedId}
            onSelect={openAccount}
            onAdd={addAccount}
            onMove={handleMove}
            onAddGroup={() => currentPlatform && setGroupDialog({ mode: 'add', platform: currentPlatform })}
            onRenameGroup={(group) => setGroupDialog({ mode: 'rename', group })}
            onDeleteGroup={setDeleteGroupTarget}
            onRename={editAccount}
            onDelete={setDeleteTarget}
          />
        )}

        {/* 中间：聊天内容区 */}
        <main className="relative isolate min-w-0 flex-1 overflow-hidden bg-background">
          <ChatWebview
            account={selectedAccount}
            openAccounts={openAccounts}
            loaded={loaded}
            platform={currentPlatform}
            hasAccounts={platformAccounts.length > 0}
            webviews={webviews}
            onAdd={() => addAccount(null)}
            onExpandPanel={panelCollapsed ? () => setPanel(false) : undefined}
            onEdit={editAccount}
          />
        </main>

        {/* 右侧：工具栏与可展开面板 */}
        <SideToolbar
          account={selectedAccount}
          webview={webviews.active}
          onRename={editAccount}
          onDelete={setDeleteTarget}
        />
      </div>

      <AccountDialog
        target={accountDialog}
        groups={groups}
        accounts={accounts}
        onClose={() => setAccountDialog(null)}
        onSubmit={handleSubmitAccount}
      />

      <GroupDialog
        target={groupDialog}
        onClose={() => setGroupDialog(null)}
        onSubmit={handleSubmitGroup}
      />

      <AlertDialog
        open={!!deleteGroupTarget}
        onOpenChange={(open) => !open && setDeleteGroupTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除分组</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除分组「{deleteGroupTarget?.name}」吗？
              {deleteGroupCount > 0 && `组内的 ${deleteGroupCount} 个账号会保留，并移到“未分组”。`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDeleteGroup}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除账号</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除「{deleteTarget?.label}」吗？该账号的登录会话将一并清除，无法恢复。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete}>
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
