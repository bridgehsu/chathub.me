/*
 * Telegram 容器 preload：Phase 1 仅占位 bridge，后续出站译发可扩展。
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hxTgBridge", {
  ping: () => "tg-preload-ok",
  /** 出站译发：可带上拦截时原文，避免主进程二次读框为空 */
  requestOutboundTranslate: (text?: string) => {
    ipcRenderer.send("hx:tg:outbound-translate-clicked", typeof text === "string" ? { text } : undefined);
  },
  dismissOutboundTranslatePreview: () => {
    ipcRenderer.send("hx:tg:outbound-translate-dismiss");
  },
  /** TG 原生主题切换后：请主进程按最新探测重绘译发确认框 */
  refreshOutboundConfirmTheme: () => {
    ipcRenderer.send("hx:tg:outbound-confirm-theme-refresh");
  },
  outboundComposeChanged: (payload: { text: string }) => {
    ipcRenderer.send("hx:tg:outbound-compose-changed", payload);
  },
  outboundConfirmAction: (payload: { type: string; text?: string }) => {
    ipcRenderer.send("hx:outbound-confirm:action", payload);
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
