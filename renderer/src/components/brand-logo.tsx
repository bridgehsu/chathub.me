import { useId } from 'react';
import { cn } from '@/lib/utils';

// ChatHub 品牌标识：对话气泡中的汇聚节点，与 electron/assets/icon.png 保持一致
export function BrandLogo({ className }: { className?: string }) {
  const gradientId = useId();
  return (
    <svg viewBox="0 0 64 64" fill="none" aria-hidden className={cn('size-7 shrink-0', className)}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3be07f" />
          <stop offset="1" stopColor="#079a6c" />
        </linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill={`url(#${gradientId})`} />
      <path d="M32 11.5c12.2 0 21.5 8.4 21.5 19S44.2 49.5 32 49.5c-2.4 0-4.8-.3-7-.9l-8.3 4.3c-1.3.7-2.8-.5-2.4-1.9l1.6-6.3c-3.4-3.6-5.4-8.6-5.4-14.2 0-10.6 9.3-19 21.5-19z" fill="#fff" />
      <path d="M32 32.0L32.0 21.5 M32 32.0L41.09 37.25 M32 32.0L22.91 37.25" stroke="#0f9f58" strokeWidth="2.6" strokeLinecap="round" />
      <circle cx="32" cy="32.0" r="4.4" fill="#0b7f4a" />
      <circle cx="32.0" cy="21.5" r="3.3" fill="#0f9f58" />
      <circle cx="41.09" cy="37.25" r="3.3" fill="#0f9f58" />
      <circle cx="22.91" cy="37.25" r="3.3" fill="#0f9f58" />
    </svg>
  );
}

export function BrandName() {
  return (
    <>
      Chat<span className="text-primary">Hub</span>
    </>
  );
}
