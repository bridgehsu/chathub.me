"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/*
 * WhatsApp 容器 preload：仅暴露「发送翻译」点击通知，不暴露通用 IPC。
 */
const electron_1 = require("electron");
electron_1.contextBridge.exposeInMainWorld("hxWaBridge", {
    requestOutboundTranslate: () => {
        electron_1.ipcRenderer.send("hx:wa:outbound-translate-clicked");
    }
});
