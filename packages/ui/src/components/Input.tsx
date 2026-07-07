import type { InputHTMLAttributes } from "react";

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "className"> {
  label?: string;
  error?: string;
}

export function Input({ label, error, id, ...rest }: InputProps) {
  const classes = ["hx-input", error ? "hx-input--error" : ""].filter(Boolean).join(" ");
  return (
    <div>
      {label && (
        <label className="hx-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <input id={id} className={classes} aria-invalid={Boolean(error)} {...rest} />
      {error && <div className="hx-field-error">{error}</div>}
    </div>
  );
}
