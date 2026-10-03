import { useState, type InputHTMLAttributes } from "react";
import { IconEye, IconEyeOff } from "./icons";

export interface PasswordInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "type"> {
  label?: string;
  error?: string;
}

export function PasswordInput({ label, error, id, ...rest }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const classes = ["hx-input", error ? "hx-input--error" : ""].filter(Boolean).join(" ");
  return (
    <div>
      {label && (
        <label className="hx-field-label" htmlFor={id}>
          {label}
        </label>
      )}
      <div className="hx-input-wrap">
        <input
          id={id}
          type={visible ? "text" : "password"}
          className={classes}
          aria-invalid={Boolean(error)}
          {...rest}
        />
        <button
          type="button"
          className="hx-iconbtn hx-input-affix"
          aria-label={visible ? "隐藏密码" : "显示密码"}
          onClick={() => setVisible((v) => !v)}
        >
          {visible ? <IconEyeOff /> : <IconEye />}
        </button>
      </div>
      {error && <div className="hx-field-error">{error}</div>}
    </div>
  );
}
