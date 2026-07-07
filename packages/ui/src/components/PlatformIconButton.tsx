export interface PlatformIconButtonProps {
  label: string;
  glyph: string;
  active?: boolean;
  placeholder?: boolean;
  /** 占位说明（如「后续接入」「即将上线」），同时作为 tooltip 与小字。 */
  note?: string;
  onClick?: () => void;
}

export function PlatformIconButton({
  label,
  glyph,
  active,
  placeholder,
  note,
  onClick
}: PlatformIconButtonProps) {
  const classes = [
    "hx-platform",
    active ? "hx-platform--active" : "",
    placeholder ? "hx-platform--placeholder" : ""
  ]
    .filter(Boolean)
    .join(" ");
  const title = placeholder ? `${label}（${note ?? "即将上线"}）` : label;
  return (
    <button
      className={classes}
      aria-current={active ? "true" : undefined}
      disabled={placeholder}
      title={title}
      onClick={onClick}
    >
      <span className="hx-platform__glyph" aria-hidden>
        {glyph}
      </span>
      <span>{label}</span>
      {placeholder && note && (
        <span style={{ fontSize: "10px", color: "var(--hx-text-muted)", lineHeight: 1.1 }}>{note}</span>
      )}
    </button>
  );
}
