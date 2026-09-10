import { t } from "../i18n/t";
import { useEffect, useState } from "react";
import { displayLang } from "../api/translationLang";
import { readGlobalLanguageSettings, readTranslationToggles } from "../api/translationSettings";

const REFRESH_MS = 1500;
const SETTINGS_EVENT = "hx:translation-settings-changed";

/** 设置变更时广播，供顶栏徽章即时刷新。 */
export function notifyTranslationSettingsChanged(): void {
  try {
    window.dispatchEvent(new Event(SETTINGS_EVENT));
  } catch {
    /* ignore */
  }
}

/** 右上角：当前接收翻译开关 + 目标语。 */
export function TranslationSettingsBadge() {
  const [recvOn, setRecvOn] = useState(() => readTranslationToggles().recv_on);
  const [targetLang, setTargetLang] = useState(() => readGlobalLanguageSettings().target_lang);
  const [sendTargetLang, setSendTargetLang] = useState(() => readGlobalLanguageSettings().send_target_lang);

  useEffect(() => {
    const sync = () => {
      const toggles = readTranslationToggles();
      const langs = readGlobalLanguageSettings();
      setRecvOn(toggles.recv_on);
      setTargetLang(langs.target_lang);
      setSendTargetLang(langs.send_target_lang);
    };
    sync();
    const id = window.setInterval(sync, REFRESH_MS);
    window.addEventListener(SETTINGS_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.clearInterval(id);
      window.removeEventListener(SETTINGS_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  return (
    <span
      className={`hx-translation-settings-badge${recvOn ? " is-on" : " is-off"}`}
      title={`接收翻译：${recvOn ? t("开") : t("关")} · 接收语：${displayLang(targetLang)} · 发送语：${displayLang(sendTargetLang)}`}
    >
      <i className="hx-translation-settings-badge__dot" aria-hidden />
      接收 {recvOn ? t("开") : t("关")} · {displayLang(targetLang)}
      <span className="hx-translation-settings-badge__sep">|</span>
      发送 {displayLang(sendTargetLang)}
    </span>
  );
}
