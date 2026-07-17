"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const electron_1 = require("electron");
const wa = {
    openEnvironment: (env) => electron_1.ipcRenderer.invoke("hx:wa:open-environment", env),
    closeEnvironment: (reason = "renderer_request") => electron_1.ipcRenderer.invoke("hx:wa:close-environment", { reason }),
    setBounds: (r) => electron_1.ipcRenderer.send("hx:wa:set-bounds", r),
    setVisible: (v) => electron_1.ipcRenderer.send("hx:wa:set-visible", v),
    reload: () => electron_1.ipcRenderer.send("hx:wa:reload"),
    openDevTools: () => electron_1.ipcRenderer.send("hx:wa:open-devtools"),
    clearSession: () => electron_1.ipcRenderer.invoke("hx:wa:clear-session", { confirm: true }),
    getStatus: () => electron_1.ipcRenderer.invoke("hx:wa:get-status"),
    runDiagnostic: () => electron_1.ipcRenderer.invoke("hx:wa:run-diagnostic"),
    bubble: {
        enable: () => electron_1.ipcRenderer.invoke("hx:wa:bubble-enable", { confirm: true }),
        disable: () => electron_1.ipcRenderer.invoke("hx:wa:bubble-disable"),
        rescan: () => electron_1.ipcRenderer.invoke("hx:wa:bubble-rescan"),
        clear: () => electron_1.ipcRenderer.invoke("hx:wa:bubble-clear"),
        status: () => electron_1.ipcRenderer.invoke("hx:wa:bubble-status")
    },
    translation: {
        collectVisible: (input) => electron_1.ipcRenderer.invoke("hx:wa:translation-collect-visible", input),
        applyResults: (results) => electron_1.ipcRenderer.invoke("hx:wa:translation-apply-results", { results }),
        restore: () => electron_1.ipcRenderer.invoke("hx:wa:translation-restore"),
        status: () => electron_1.ipcRenderer.invoke("hx:wa:translation-status"),
        configureOutbound: (input) => electron_1.ipcRenderer.invoke("hx:wa:translation-configure-outbound", input)
    },
    sendGuard: {
        enable: () => electron_1.ipcRenderer.invoke("hx:wa:sendguard-enable", { confirm: true }),
        disable: () => electron_1.ipcRenderer.invoke("hx:wa:sendguard-disable"),
        status: () => electron_1.ipcRenderer.invoke("hx:wa:sendguard-status"),
        diag: () => electron_1.ipcRenderer.invoke("hx:wa:sendguard-diag"),
        refreshPolicies: () => electron_1.ipcRenderer.invoke("hx:wa:sendguard-policy-refresh")
    },
    recentDlp: {
        enable: () => electron_1.ipcRenderer.invoke("hx:wa:recentdlp-enable", { confirm: true }),
        disable: () => electron_1.ipcRenderer.invoke("hx:wa:recentdlp-disable"),
        status: () => electron_1.ipcRenderer.invoke("hx:wa:recentdlp-status"),
        diag: () => electron_1.ipcRenderer.invoke("hx:wa:recentdlp-diag"),
        scan: () => electron_1.ipcRenderer.invoke("hx:wa:recentdlp-scan"),
        unlock: (role) => electron_1.ipcRenderer.invoke("hx:wa:recentdlp-unlock", { role })
    },
    archiveTrace: {
        start: (input) => electron_1.ipcRenderer.invoke("hx:wa:archive-trace-start", input),
        stop: () => electron_1.ipcRenderer.invoke("hx:wa:archive-trace-stop"),
        status: () => electron_1.ipcRenderer.invoke("hx:wa:archive-trace-status")
    },
    readComposeText: () => electron_1.ipcRenderer.invoke("hx:wa:read-compose-text"),
    clearComposeText: () => electron_1.ipcRenderer.invoke("hx:wa:clear-compose-text"),
    sendTranslatedText: (input) => electron_1.ipcRenderer.invoke("hx:wa:send-translated-text", input),
    onOutboundTranslatePreview: (cb) => {
        const handler = (_e, p) => cb(p || { text: "" });
        electron_1.ipcRenderer.on("hx:wa:outbound-translate-preview", handler);
        return () => electron_1.ipcRenderer.removeListener("hx:wa:outbound-translate-preview", handler);
    },
    onStatus: (cb) => {
        const handler = (_e, p) => cb(p);
        electron_1.ipcRenderer.on("hx:wa:status", handler);
        return () => electron_1.ipcRenderer.removeListener("hx:wa:status", handler);
    }
};
const materials = {
    list: () => electron_1.ipcRenderer.invoke("hx:materials:list"),
    getFolder: () => electron_1.ipcRenderer.invoke("hx:materials:get-folder"),
    pickFolder: () => electron_1.ipcRenderer.invoke("hx:materials:pick-folder"),
    sendToWhatsApp: (input) => electron_1.ipcRenderer.invoke("hx:materials:send-to-wa", input),
    sendRemoteToWhatsApp: (input) => electron_1.ipcRenderer.invoke("hx:materials:send-remote-to-wa", input)
};
const tts = {
    sendAudioToWhatsApp: (input) => electron_1.ipcRenderer.invoke("hx:tts:send-audio-url", input),
    onProgress: (cb) => {
        const handler = (_e, p) => cb(p);
        electron_1.ipcRenderer.on("hx:tts:progress", handler);
        return () => electron_1.ipcRenderer.removeListener("hx:tts:progress", handler);
    }
};
const updates = {
    getAppMeta: () => electron_1.ipcRenderer.invoke("hx:app:get-meta"),
    openDownload: (url) => electron_1.ipcRenderer.invoke("hx:updates:open-download", { url })
};
const auth = {
    syncAccessToken: (access_token, reason) => electron_1.ipcRenderer.invoke("hx:auth:sync-access-token", { access_token, reason }),
    onTokenStale: (cb) => {
        const handler = () => cb();
        electron_1.ipcRenderer.on("hx:auth:token-stale", handler);
        return () => electron_1.ipcRenderer.removeListener("hx:auth:token-stale", handler);
    }
};
const takeover = {
    getState: () => electron_1.ipcRenderer.invoke("hx:takeover:state"),
    refresh: () => electron_1.ipcRenderer.invoke("hx:takeover:refresh"),
    onState: (cb) => {
        const handler = (_e, p) => cb(p);
        electron_1.ipcRenderer.on("hx:takeover:state", handler);
        return () => electron_1.ipcRenderer.removeListener("hx:takeover:state", handler);
    }
};
const presence = {
    onSynced: (cb) => {
        const handler = (_e, p) => cb(p || {});
        electron_1.ipcRenderer.on("hx:presence:synced", handler);
        return () => electron_1.ipcRenderer.removeListener("hx:presence:synced", handler);
    }
};
electron_1.contextBridge.exposeInMainWorld("hx", {
    appName: "HX Translator",
    stage: "MVP2",
    platform: process.platform,
    wa,
    materials,
    tts,
    updates,
    auth,
    takeover,
    presence
});
