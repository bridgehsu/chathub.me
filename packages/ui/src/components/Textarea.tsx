import type { TextareaHTMLAttributes } from "react";

export interface TextareaProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className"> {
  label?: string;
  error?: string;
}

export function Textarea({ label, error, id, ...rest }: TextareaProps) {
  const classes = ["hx-textarea", error ? "hx-textarea--error" : ""].filter(Boolean).join(" ");
  return (
    <div>
      {label && (
        <label className="hx-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <textarea id={id} className={classes} aria-invalid={Boolean(error)} {...rest} />
      {error && <div className="hx-field-error">{error}</div>}
    </div>
  );
}
