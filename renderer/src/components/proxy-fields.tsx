import { useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react';
import {
  PROXY_LABELS,
  errorMessage,
  type ProxyInfo,
  type ProxyInput,
  type ProxyTestResult,
  type ProxyType,
} from '@/lib/chathub';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';

export interface ProxyForm {
  enabled: boolean;
  type: ProxyType;
  host: string;
  port: string;
  username: string;
  password: string;
}

export function toProxyForm(saved: ProxyInfo | null | undefined): ProxyForm {
  return {
    enabled: !!saved,
    type: saved?.type ?? 'socks5',
    host: saved?.host ?? '',
    port: saved ? String(saved.port) : '',
    username: saved?.username ?? '',
    password: '',
  };
}

const cleanHost = (host: string) =>
  host.trim().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '').toLowerCase();

// 与主进程规则一致：服务器和用户名不变时才沿用已保存的密码
function keepsSavedPassword(form: ProxyForm, saved?: ProxyInfo | null) {
  return (
    !!saved?.hasPassword &&
    !form.password &&
    cleanHost(form.host) === saved.host &&
    Number(form.port) === saved.port &&
    form.username.trim() === saved.username
  );
}

export function validateProxy(form: ProxyForm): string | null {
  if (!form.enabled) return null;
  const host = cleanHost(form.host);
  if (!host) return '请输入服务器地址';
  if (!/^[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?$/.test(host) && !/^[0-9a-f:.]*:[0-9a-f:.]*$/.test(host)) {
    return '服务器地址格式不正确，只需填写域名或 IP';
  }
  const port = Number(form.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return '端口需在 1–65535 之间';
  if (form.password && !form.username.trim()) return '填写密码时需要同时填写用户名';
  return null;
}

export function toProxyInput(form: ProxyForm, saved?: ProxyInfo | null): ProxyInput | null {
  if (!form.enabled) return null;
  return {
    type: form.type,
    host: cleanHost(form.host),
    port: Number(form.port),
    username: form.username.trim(),
    ...(keepsSavedPassword(form, saved) ? {} : { password: form.password }),
  };
}

// 支持粘贴 socks5://user:pass@host:port、host:port、host:port:user:pass
function parsePasted(text: string): Partial<ProxyForm> | null {
  const value = text.trim();
  const url = /^(?:(https?|socks5h?):\/\/)?(?:([^:@/\s]+)(?::([^@/\s]*))?@)?(\[[^\]]+\]|[^:/\s@]+):(\d{1,5})\/?$/i.exec(value);
  if (url) {
    const [, scheme, username, password, host, port] = url;
    const decode = (s = '') => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    };
    return {
      host,
      port,
      ...(scheme ? { type: scheme.toLowerCase().replace('socks5h', 'socks5') as ProxyType } : {}),
      ...(username ? { username: decode(username), password: decode(password) } : {}),
    };
  }
  const parts = value.split(':');
  if (parts.length === 4 && parts[0].includes('.') && /^\d{1,5}$/.test(parts[1]) && !value.includes('/')) {
    const [host, port, username, password] = parts;
    return { host, port, username, password };
  }
  return null;
}

interface ProxyFieldsProps {
  value: ProxyForm;
  onChange: (value: ProxyForm) => void;
  platformId: number;
  accountId?: number;
  saved?: ProxyInfo | null;
}

export function ProxyFields({ value, onChange, platformId, accountId, saved }: ProxyFieldsProps) {
  const [showPassword, setShowPassword] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ProxyTestResult | null>(null);
  const runId = useRef(0);

  const update = (patch: Partial<ProxyForm>) => {
    runId.current++;
    setTesting(false);
    setResult(null);
    onChange({ ...value, ...patch });
  };

  const runTest = async () => {
    const error = validateProxy(value);
    const input = toProxyInput(value, saved);
    if (error || !input) {
      setResult({ ok: false, error: error ?? '' });
      return;
    }
    const id = ++runId.current;
    setTesting(true);
    setResult(null);
    let next: ProxyTestResult;
    try {
      next = await window.chathub.testProxy(platformId, input, accountId);
    } catch (err) {
      next = { ok: false, error: errorMessage(err) };
    }
    if (id !== runId.current) return;
    setTesting(false);
    setResult(next);
  };

  const keepSaved = keepsSavedPassword(value, saved);

  return (
    <section className="rounded-xl border border-input/70">
      <div className="flex items-center gap-3 px-4 py-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-full transition-colors',
            value.enabled ? 'bg-primary-soft text-primary-soft-foreground' : 'bg-secondary text-muted-foreground',
          )}
        >
          <ShieldCheck className="size-[18px]" />
        </span>
        <div className="min-w-0 flex-1">
          <Label htmlFor="proxy-enabled" className="cursor-pointer text-sm text-foreground">
            使用 VPN 代理
          </Label>
          <p className="mt-1.5 text-xs leading-snug text-muted-foreground">
            {value.enabled ? '该账号的网络只通过下面的代理连接' : '可选。关闭时使用本机网络'}
          </p>
        </div>
        <Switch
          id="proxy-enabled"
          checked={value.enabled}
          onCheckedChange={(enabled) => update({ enabled })}
        />
      </div>

      {value.enabled && (
        <div className="grid gap-4 border-t border-input/70 p-4">
          <div className="grid grid-cols-[112px_1fr_96px] gap-2.5">
            <div className="grid gap-2">
              <Label htmlFor="proxy-type">协议</Label>
              <Select
                value={value.type}
                onValueChange={(type) => update({ type: type as ProxyType })}
              >
                <SelectTrigger id="proxy-type" className="h-11 w-full rounded-lg">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PROXY_LABELS).map(([type, label]) => (
                    <SelectItem key={type} value={type}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="proxy-host">服务器地址</Label>
              <Input
                id="proxy-host"
                value={value.host}
                spellCheck={false}
                autoComplete="off"
                placeholder="127.0.0.1"
                onChange={(e) => update({ host: e.target.value })}
                onPaste={(e) => {
                  const parsed = parsePasted(e.clipboardData.getData('text'));
                  if (!parsed) return;
                  e.preventDefault();
                  update(parsed);
                }}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="proxy-port">端口</Label>
              <Input
                id="proxy-port"
                value={value.port}
                inputMode="numeric"
                placeholder="1080"
                onChange={(e) => update({ port: e.target.value.replace(/\D/g, '').slice(0, 5) })}
              />
            </div>
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">
            可直接粘贴完整地址，例如 socks5://用户名:密码@地址:端口
          </p>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="grid gap-2">
              <Label htmlFor="proxy-username">用户名（可选）</Label>
              <Input
                id="proxy-username"
                value={value.username}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => update({ username: e.target.value })}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="proxy-password">密码（可选）</Label>
              <div className="relative">
                <Input
                  id="proxy-password"
                  type={showPassword ? 'text' : 'password'}
                  value={value.password}
                  autoComplete="new-password"
                  className="pr-10"
                  placeholder={keepSaved ? '已保存，留空不修改' : ''}
                  onChange={(e) => update({ password: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={showPassword ? '隐藏密码' : '显示密码'}
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute top-1/2 right-1.5 flex size-8 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex min-h-8 items-center gap-3">
            <Button type="button" variant="outline" size="sm" disabled={testing} onClick={runTest}>
              {testing && <LoaderCircle className="animate-spin" />}
              {testing ? '测试中…' : '测试连接'}
            </Button>
            <p role="status" className="min-w-0 text-[13px] leading-snug">
              {result?.ok === true && (
                <span className="flex items-center gap-1.5 text-primary-soft-foreground">
                  <CircleCheck className="size-4 shrink-0" />
                  连接成功，耗时 {result.ms} ms
                </span>
              )}
              {result?.ok === false && (
                <span className="flex items-center gap-1.5 text-destructive">
                  <CircleAlert className="size-4 shrink-0" />
                  {result.error}
                </span>
              )}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
