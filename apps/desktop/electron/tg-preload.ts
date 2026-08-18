/*
 * Telegram 容器 preload：Phase 1 仅占位 bridge，后续出站译发可扩展。
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hxTgBridge", {
  ping: () => "tg-preload-ok",
  /** 预留给 Phase 2 出站译发按钮 */
  requestOutboundTranslate: () => {
    ipcRenderer.send("hx:tg:outbound-translate-clicked");
  },
  /** Send Guard / DLP 事件待 drain → 主进程立刻上报 /dlp/alerts */
  notifySendGuardEvents: () => {
    ipcRenderer.send("hx:tg:sendguard-events");
  },
  /** 二级替换：主进程 native insertText + Enter（不经 DOM 直写） */
  requestNativeReplaceAndSend: (text: string) => {
    ipcRenderer.send("hx:tg:native-replace-and-send", { text });
  }
});
