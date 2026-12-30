import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { Account } from '@/lib/chathub';
import { AccountTab } from '@/components/account-tab';
import { BrandLogo, BrandName } from '@/components/brand-logo';

interface TopBarProps {
  accounts: Account[];
  selectedId: number | null;
  panelCollapsed: boolean;
  onTogglePanel: () => void;
  onSelect: (account: Account) => void;
  onClose: (account: Account) => void;
  onRename: (account: Account) => void;
  onDelete: (account: Account) => void;
}

const ICON_BUTTON =
  'flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-rail-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring disabled:pointer-events-none disabled:opacity-35';

export function TopBar({
  accounts,
  selectedId,
  panelCollapsed,
  onTogglePanel,
  onSelect,
  onClose,
  onRename,
  onDelete,
}: TopBarProps) {
  const toggleLabel = panelCollapsed ? '展开账号列表' : '收起账号列表';
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ overflow: false, left: false, right: false });

  const updateScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const next = { overflow: max > 1, left: el.scrollLeft > 1, right: el.scrollLeft < max - 1 };
    setScroll((prev) =>
      prev.overflow === next.overflow && prev.left === next.left && prev.right === next.right
        ? prev
        : next,
    );
  };

  useEffect(() => {
    const el = scrollerRef.current;
    if (!el) return;
    updateScroll();
    const observer = new ResizeObserver(updateScroll);
    observer.observe(el);
    for (const child of el.children) observer.observe(child);
    return () => observer.disconnect();
  }, [accounts]);

  useEffect(() => {
    scrollerRef.current
      ?.querySelector('[aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedId, accounts.length]);

  const scrollBy = (direction: 1 | -1) => {
    const el = scrollerRef.current;
    el?.scrollBy({ left: direction * el.clientWidth * 0.7, behavior: 'smooth' });
  };

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-sidebar-border bg-rail pr-3 pl-4 select-none">
      <div title="ChatHub" className="flex shrink-0 cursor-default items-center gap-2">
        <BrandLogo className="size-7" />
        <span className="text-base leading-none font-semibold tracking-tight">
          <BrandName />
        </span>
      </div>

      <span aria-hidden className="ml-2 h-6 w-px shrink-0 bg-rail-accent" />

      <button
        className={ICON_BUTTON}
        title={toggleLabel}
        aria-label={toggleLabel}
        aria-expanded={!panelCollapsed}
        aria-controls="account-panel"
        onClick={onTogglePanel}
      >
        {panelCollapsed ? <PanelLeftOpen className="size-[18px]" /> : <PanelLeftClose className="size-[18px]" />}
      </button>

      <nav aria-label="已打开的账号" className="flex min-w-0 flex-1 items-center gap-1">
        {scroll.overflow && accounts.length > 0 && (
          <button
            className={ICON_BUTTON}
            aria-label="向左滚动"
            disabled={!scroll.left}
            onClick={() => scrollBy(-1)}
          >
            <ChevronLeft className="size-4" />
          </button>
        )}
        {accounts.length > 0 && (
          <div
            ref={scrollerRef}
            onScroll={updateScroll}
            onWheel={(e) => {
              // 普通鼠标滚轮也能横向滚动
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
            }}
            className="no-scrollbar flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            {accounts.map((account) => (
              <AccountTab
                key={account.id}
                onClose={onClose}
                account={account}
                active={account.id === selectedId}
                onSelect={onSelect}
                onRename={onRename}
                onDelete={onDelete}
              />
            ))}
          </div>
        )}
        {scroll.overflow && accounts.length > 0 && (
          <button
            className={ICON_BUTTON}
            aria-label="向右滚动"
            disabled={!scroll.right}
            onClick={() => scrollBy(1)}
          >
            <ChevronRight className="size-4" />
          </button>
        )}
        {accounts.length === 0 && (
          <span className="text-[13px] text-muted-foreground">打开的账号会显示在这里</span>
        )}
      </nav>
    </header>
  );
}
