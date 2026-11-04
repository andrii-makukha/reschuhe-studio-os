"use client";

import { useId, useState } from "react";
import { useLocalization } from "@/localization/localization-provider";
import { Button, TextInput } from "@/components/ui/controls";

export function PasswordInput({ label, value, onChange, autoComplete = "current-password", help, disabled = false, autoFocus = false, name = "password" }: {
  label: string; value: string; onChange: (value: string) => void; autoComplete?: "current-password" | "new-password";
  help?: string; disabled?: boolean; autoFocus?: boolean; name?: string;
}) {
  const { messages } = useLocalization();
  const id = useId();
  const [visible, setVisible] = useState(false);
  return <div className="form-field"><label htmlFor={id}>{label}</label><div className="access-password"><TextInput id={id} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={event => onChange(event.target.value)} disabled={disabled} autoFocus={autoFocus} aria-describedby={help ? `${id}-help` : undefined} required /><Button variant="ghost" aria-controls={id} aria-pressed={visible} onClick={() => setVisible(!visible)} disabled={disabled}>{visible ? messages.accessHidePassword : messages.accessShowPassword}</Button></div>{help && <p className="field-help" id={`${id}-help`}>{help}</p>}</div>;
}
