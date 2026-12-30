import { useRef, useState } from 'react';
import { errorMessage, type Account, type Group, type Platform, type ProxyInput } from '@/lib/chathub';
import {
  ProxyFields,
  toProxyForm,
  toProxyInput,
  validateProxy,
} from '@/components/proxy-fields';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface AccountFormValues {
  label: string;
  note: string;
  groupId: number | null;
  // 填写时先新建该分组
  newGroupName?: string;
  proxy: ProxyInput | null;
}

export type AccountDialogTarget =
  | { mode: 'add'; platform: Platform; groupId: number | null }
  | { mode: 'edit'; account: Account };

const NEW_GROUP = 'new';
const NO_GROUP = 'none';

interface AccountDialogProps {
  target: AccountDialogTarget | null;
  groups: Group[];
  accounts: Account[];
  onClose: () => void;
  onSubmit: (target: AccountDialogTarget, values: AccountFormValues) => Promise<void>;
}

export function AccountDialog({ target, groups, accounts, onClose, onSubmit }: AccountDialogProps) {
  // 关闭动画期间保留上一次的内容
  const [shown, setShown] = useState(target);
  const [session, setSession] = useState(0);
  if (target && target !== shown) {
    setShown(target);
    setSession((n) => n + 1);
  }
  const labelRef = useRef<HTMLInputElement>(null);

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex max-h-[calc(100vh-3rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          labelRef.current?.focus();
          labelRef.current?.select();
        }}
      >
        {shown && (
          <AccountForm
            key={session}
            target={shown}
            groups={groups}
            accounts={accounts}
            labelRef={labelRef}
            onClose={onClose}
            onSubmit={onSubmit}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function suggestLabel(accounts: Account[]) {
  const used = new Set(accounts.map((a) => a.label));
  let n = accounts.length + 1;
  while (used.has(`账号${n}`)) n++;
  return `账号${n}`;
}

function AccountForm({
  target,
  groups,
  accounts,
  labelRef,
  onClose,
  onSubmit,
}: Omit<AccountDialogProps, 'target'> & {
  target: AccountDialogTarget;
  labelRef: React.RefObject<HTMLInputElement | null>;
}) {
  const account = target.mode === 'edit' ? target.account : null;
  const platformId = target.mode === 'edit' ? target.account.platform_id : target.platform.id;
  const platformName = target.mode === 'edit' ? target.account.platform_name : target.platform.name;
  const platformGroups = groups.filter((g) => g.platform_id === platformId);
  const initialGroup = target.mode === 'edit' ? target.account.group_id : target.groupId;

  const [label, setLabel] = useState(
    () => account?.label ?? suggestLabel(accounts.filter((a) => a.platform_id === platformId)),
  );
  const [note, setNote] = useState(account?.note ?? '');
  const [group, setGroup] = useState(() => {
    if (initialGroup) return String(initialGroup);
    if (account) return NO_GROUP;
    return platformGroups[0] ? String(platformGroups[0].id) : NEW_GROUP;
  });
  const [newGroupName, setNewGroupName] = useState(platformGroups.length ? '' : '默认分组');
  const [proxy, setProxy] = useState(() => toProxyForm(account?.proxy));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canSubmit = !!label.trim() && (group !== NEW_GROUP || !!newGroupName.trim()) && !saving;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    const invalid = validateProxy(proxy);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onSubmit(target, {
        label: label.trim(),
        note: note.trim(),
        groupId: group === NEW_GROUP || group === NO_GROUP ? null : Number(group),
        newGroupName: group === NEW_GROUP ? newGroupName.trim() : undefined,
        proxy: toProxyInput(proxy, account?.proxy),
      });
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-col">
      <DialogHeader className="shrink-0 px-7 pt-7 pr-14 pb-5">
        <DialogTitle>{account ? '编辑账号' : `新建 ${platformName} 账号`}</DialogTitle>
        <DialogDescription>
          {account
            ? `${platformName} · 修改不会清除登录状态`
            : '每个账号使用独立的登录会话，互不影响。'}
        </DialogDescription>
      </DialogHeader>

      <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto [scrollbar-width:thin] px-7 pt-1 pb-6">
        <div className="grid grid-cols-2 gap-3">
          <div className="grid content-start gap-2.5 [&:focus-within>label]:text-primary">
            <Label htmlFor="account-label">账号名称</Label>
            <Input
              id="account-label"
              ref={labelRef}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如：工作号"
            />
          </div>
          <div className="grid content-start gap-2.5 [&:focus-within>label]:text-primary">
            <Label htmlFor="account-group">所属分组</Label>
            <Select value={group} onValueChange={setGroup}>
              <SelectTrigger id="account-group" className="h-11 w-full rounded-lg">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {platformGroups.map((g) => (
                  <SelectItem key={g.id} value={String(g.id)}>
                    {g.name}
                  </SelectItem>
                ))}
                {account && !account.group_id && <SelectItem value={NO_GROUP}>未分组</SelectItem>}
                <SelectItem value={NEW_GROUP}>＋ 新建分组</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {group === NEW_GROUP && (
          <div className="grid gap-2.5 [&:focus-within>label]:text-primary">
            <Label htmlFor="account-new-group">新分组名称</Label>
            <Input
              id="account-new-group"
              value={newGroupName}
              maxLength={40}
              autoFocus={platformGroups.length > 0}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="例如：售前组"
            />
          </div>
        )}

        <div className="grid gap-2.5 [&:focus-within>label]:text-primary">
          <Label htmlFor="account-note">备注（可选）</Label>
          <Input
            id="account-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="例如：主管理员"
          />
        </div>

        <ProxyFields
          value={proxy}
          onChange={(next) => {
            setProxy(next);
            setError(null);
          }}
          platformId={platformId}
          accountId={account?.id}
          saved={account?.proxy}
        />
      </div>

      <div className="grid shrink-0 gap-3 border-t px-7 py-4">
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={!canSubmit}>
            {account ? '保存' : '创建'}
          </Button>
        </DialogFooter>
      </div>
    </form>
  );
}
