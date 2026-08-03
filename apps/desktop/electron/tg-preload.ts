/*
 * Telegram 容器 preload：Phase 1 仅占位 bridge，后续出站译发可扩展。
 */
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("hxTgBridge", {
  ping: () => "tg-preload-ok",
  /** 预留给 Phase 2 出站译发按钮 */
  requestOutboundTranslate: () => {
    ipcRenderer.send("hx:tg:outbound-translate-clicked");
  }
});
