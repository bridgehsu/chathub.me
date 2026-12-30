import { useState } from 'react';
import { errorMessage, type Group, type Platform } from '@/lib/chathub';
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

export type GroupDialogTarget =
  | { mode: 'add'; platform: Platform }
  | { mode: 'rename'; group: Group };

interface GroupDialogProps {
  target: GroupDialogTarget | null;
  onClose: () => void;
  onSubmit: (target: GroupDialogTarget, name: string) => Promise<void>;
}

export function GroupDialog({ target, onClose, onSubmit }: GroupDialogProps) {
  const [shown, setShown] = useState(target);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (target && target !== shown) {
    setShown(target);
    setName(target.mode === 'rename' ? target.group.name : '');
    setError(null);
    setSaving(false);
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!shown || !name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit(shown, name.trim());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{shown?.mode === 'rename' ? '重命名分组' : '新建分组'}</DialogTitle>
          <DialogDescription>
            {shown?.mode === 'add'
              ? `分组只在 ${shown.platform.name} 下显示，创建后可在分组里新建账号。`
              : '分组内的账号不受影响。'}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="grid gap-5">
          <div className="grid gap-2.5 [&:focus-within>label]:text-primary">
            <Label htmlFor="group-name">分组名称</Label>
            <Input
              id="group-name"
              value={name}
              maxLength={40}
              aria-invalid={!!error}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              onFocus={(e) => e.target.select()}
              placeholder="例如：售前组"
              autoFocus
            />
            {error && (
              <p role="alert" className="text-[13px] text-destructive">
                {error}
              </p>
            )}
          </div>
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={!name.trim() || saving}>
              {shown?.mode === 'rename' ? '保存' : '创建'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
