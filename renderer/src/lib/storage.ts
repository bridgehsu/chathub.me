// 界面偏好（上次使用的账号、缩放、侧栏状态）保存在 localStorage
export function readPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`chathub:${key}`);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function writePref(key: string, value: unknown) {
  try {
    if (value === undefined) localStorage.removeItem(`chathub:${key}`);
    else localStorage.setItem(`chathub:${key}`, JSON.stringify(value));
  } catch {
    // 存储不可用时仅在本次运行内生效
  }
}
