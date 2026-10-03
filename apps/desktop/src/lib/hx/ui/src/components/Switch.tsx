export interface SwitchProps {
  checked: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: string;
}

export function Switch({ checked, onChange, disabled, label }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={["hx-switch", checked ? "hx-switch--on" : ""].filter(Boolean).join(" ")}
      onClick={() => onChange?.(!checked)}
    />
  );
}
