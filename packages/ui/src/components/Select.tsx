import type { SelectHTMLAttributes } from "react";

export interface SelectOption {
  value: string;
  label: string;
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, "className"> {
  label?: string;
  options: SelectOption[];
}

export function Select({ label, options, id, ...rest }: SelectProps) {
  return (
    <div>
      {label && (
        <label className="hx-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <select id={id} className="hx-select" {...rest}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}
