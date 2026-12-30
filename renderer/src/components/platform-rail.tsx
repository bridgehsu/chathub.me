import type { Platform } from '@/lib/chathub';
import { PlatformLogo } from '@/components/platform-icon';
import { cn } from '@/lib/utils';

interface PlatformRailProps {
  platforms: Platform[];
  selectedPlatformId: number | null;
  accountCounts: Map<number, number>;
  panelCollapsed: boolean;
  onSelect: (platform: Platform) => void;
}

export function PlatformRail({
  platforms,
  selectedPlatformId,
  accountCounts,
  panelCollapsed,
  onSelect,
}: PlatformRailProps) {
  return (
    <nav
      aria-label="聊天平台"
      className="flex w-16 shrink-0 flex-col items-center gap-3.5 border-r border-sidebar-border bg-rail py-4 select-none"
    >
      <span aria-hidden className="mb-1 pl-[0.1em] text-[11px] leading-none font-medium tracking-widest text-muted-foreground">
        平台
      </span>
      {platforms.map((platform) => {
        const active = platform.id === selectedPlatformId;
        const count = accountCounts.get(platform.id) ?? 0;
        return (
          <button
            key={platform.id}
            onClick={() => onSelect(platform)}
            title={
              active ? `${platform.name}（点击${panelCollapsed ? '展开' : '收起'}账号列表）` : platform.name
            }
            aria-label={count > 0 ? `${platform.name}，${count} 个账号` : platform.name}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'group relative flex size-11 items-center justify-center rounded-full outline-none',
              'focus-visible:ring-2 focus-visible:ring-sidebar-ring',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'absolute top-1/2 -left-2.5 w-1 -translate-y-1/2 rounded-r-full bg-primary transition-all duration-200',
                active ? 'h-7 opacity-100' : 'h-3 opacity-0 group-hover:opacity-60',
              )}
            />
            <PlatformLogo
              platformKey={platform.key}
              color={platform.color}
              className={cn(
                'size-9 transition-all duration-150',
                active
                  ? 'ring-2 ring-primary ring-offset-2 ring-offset-rail'
                  : 'opacity-70 group-hover:opacity-100',
              )}
            />
            {count > 0 && (
              <span className="absolute -top-0.5 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1 text-[11px] leading-none font-semibold text-background tabular-nums ring-2 ring-rail">
                {count > 99 ? '99+' : count}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
