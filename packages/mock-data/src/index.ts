import type {
  PlatformMeta,
  NavItem,
  MockConversation,
  MockBubble,
  MockSubAccount,
  MockAuditLog,
  MockMetric,
  MockAiSuggestion
} from "@hx/shared-types";

/** 左侧平台栏：WhatsApp + Telegram active，其余占位（Telegram Phase 1）。 */
export const platforms: PlatformMeta[] = [
  { key: "whatsapp", label: "WhatsApp", status: "active" },
  { key: "telegram", label: "Telegram", status: "active" },
  { key: "line", label: "LINE", status: "placeholder" },
  { key: "messenger", label: "Messenger", status: "placeholder" },
  { key: "instagram", label: "Instagram", status: "placeholder" },
  { key: "facebook", label: "Facebook", status: "placeholder" },
  { key: "zalo", label: "Zalo", status: "placeholder" },
  { key: "chrome", label: "Chrome", status: "placeholder" }
];

/** 后台导航：第一版 5 项 + 第二版规划项（对应 UI_REFERENCE §2）。 */
export const adminNav: NavItem[] = [
  { key: "home", label: "首页", status: "active" },
  { key: "sub-accounts", label: "子账号管理", status: "active" },
  { key: "audit-logs", label: "操作日志", status: "active" },
  { key: "permissions", label: "权限管理", status: "active" },
  { key: "translation-settings", label: "翻译设置", status: "active" },
  { key: "ai-settings", label: "AI 设置", status: "active" },
  { key: "dlp", label: "DLP 规则与报警", status: "active" },
  { key: "proxy", label: "IP 代理管理", status: "planned" },
  { key: "ws-group", label: "WS 群管理", status: "planned" },
  { key: "lead-links", label: "引流链接管理", status: "planned" },
  { key: "recharge", label: "充值", status: "planned" }
];

export const conversations: MockConversation[] = [
  { id: "c1", peerName: "张三", envName: "环境1", lastMessage: "你好（译）…", time: "12:01", unread: 2 },
  { id: "c2", peerName: "客户A", envName: "环境1", lastMessage: "Order received（译）…", time: "11:50", unread: 0 },
  { id: "c3", peerName: "Carlos", envName: "环境2", lastMessage: "Gracias（译）…", time: "10:22", unread: 5 }
];

/** 演示气泡：上半脱敏原文 / 下半译文（对应 UI_REFERENCE §8，非真实平台数据）。 */
export const bubbles: MockBubble[] = [
  {
    id: "b1",
    direction: "incoming",
    rawMasked: "Hello, my phone is +60 ***6789 and email is [email masked]",
    translated: "你好，我的电话是 +60 ***6789，邮箱是 [email masked]",
    time: "12:00",
    redacted: true
  },
  {
    id: "b2",
    direction: "outgoing",
    rawMasked: "Hi, how are you?",
    translated: "你好，最近怎么样？",
    time: "12:01",
    readState: "read"
  }
];

export const subAccounts: MockSubAccount[] = [
  { id: "u1", name: "Alice", role: "Manager", team: "Team-A", status: "online", boundAccounts: 3 },
  { id: "u2", name: "Bob", role: "Agent", team: "Team-A", status: "offline", boundAccounts: 1 },
  { id: "u3", name: "Cora", role: "Agent", team: "Team-B", status: "disabled", boundAccounts: 0 }
];

export const auditLogs: MockAuditLog[] = [
  { id: "a1", time: "2026-06-29 12:01", actor: "Alice", role: "Manager", action: "查看敏感信息", target: "客户A", result: "allow", reasonCode: "RC-VIEW-001" },
  { id: "a2", time: "2026-06-29 12:03", actor: "Bob", role: "Agent", action: "查看敏感信息", target: "客户A", result: "deny", reasonCode: "RC-DENY-PERM" },
  { id: "a3", time: "2026-06-29 12:05", actor: "Alice", role: "Manager", action: "AI 建议生成", target: "会话 c1", result: "allow" }
];

/** 后台首页指标，全部 mock（对应 UI_REFERENCE §13）。 */
export const homeMetrics: MockMetric[] = [
  { key: "subAccounts", label: "总子账号数", value: "12", mock: true },
  { key: "onlineEnvs", label: "在线会话环境数", value: "5", mock: true },
  { key: "todayMessages", label: "今日消息数", value: "1,284", mock: true },
  { key: "todayAi", label: "今日 AI 建议数", value: "47", mock: true },
  { key: "todaySensitive", label: "今日敏感查看次数", value: "9", mock: true },
  { key: "auditAlerts", label: "审计提醒数", value: "2", mock: true }
];

export const aiSuggestions: MockAiSuggestion[] = [
  { id: "s1", text: "Thanks for reaching out! Could you share your order number so I can check the status?" },
  { id: "s2", text: "Happy to help. Our support hours are 9am–6pm (GMT+8). What issue are you seeing?" },
  { id: "s3", text: "Got it. I will escalate this to our team and update you within 24 hours." }
];

/* ───────── T2 静态 UI mock 数据 ───────── */
import type {
  Group,
  SessionEnv,
  ConversationListItem,
  Profile,
  TranslationSettings,
  PermissionMatrix,
  SystemSettings
} from "@hx/shared-types";

export const groups: Group[] = [
  { id: "g-default", name: "默认分组", isDefault: true },
  { id: "g-vip", name: "VIP 客户" }
];

export const sessionEnvs: SessionEnv[] = [
  { id: "env1", groupId: "g-default", name: "环境1 · WA-001", platform: "whatsapp", owner: "Alice", nickname: "Alice", loginStatus: "online", proxyOn: false, fingerprintOn: true, lastSyncAt: "2026-06-29 12:01" },
  { id: "env2", groupId: "g-default", name: "环境2 · WA-002", platform: "whatsapp", owner: "Bob", nickname: "Bob", loginStatus: "offline", proxyOn: false, fingerprintOn: true, lastSyncAt: "2026-06-29 10:30" },
  { id: "env3", groupId: "g-vip", name: "环境3 · WA-VIP", platform: "whatsapp", owner: "Alice", nickname: "Alice", loginStatus: "logged_out", proxyOn: false, fingerprintOn: false, lastSyncAt: "2026-06-28 21:15" }
];

export const conversationItems: ConversationListItem[] = [
  { id: "c1", envId: "env1", platform: "whatsapp", avatar: "张", peerName: "张三", lastMessage: "你好（译）…", time: "12:01", unread: 2, tags: ["新客", "高意向"] },
  { id: "c2", envId: "env1", platform: "whatsapp", avatar: "A", peerName: "客户A", lastMessage: "Order received（译）…", time: "11:50", unread: 0, tags: ["成交"] },
  { id: "c3", envId: "env1", platform: "whatsapp", avatar: "C", peerName: "Carlos", lastMessage: "Gracias（译）…", time: "10:22", unread: 5, tags: ["跟进"] }
];

export const conversationBubbles: Record<string, MockBubble[]> = {
  c1: [
    { id: "c1b1", direction: "incoming", rawMasked: "Hello, my phone is +60 ***6789 and email is [email masked]", translated: "你好，我的电话是 +60 ***6789，邮箱是 [email masked]", time: "12:00", redacted: true },
    { id: "c1b2", direction: "outgoing", rawMasked: "Hi! How can I help you today?", translated: "你好！今天有什么可以帮您？", time: "12:01", readState: "read" },
    { id: "c1b3", direction: "incoming", rawMasked: "[图片]", translated: "[图片]", time: "12:02" }
  ],
  c2: [
    { id: "c2b1", direction: "incoming", rawMasked: "Order received, thank you.", translated: "订单已收到，谢谢。", time: "11:50", readState: "read" }
  ],
  c3: [
    { id: "c3b1", direction: "incoming", rawMasked: "Gracias por la informacion.", translated: "感谢提供的信息。", time: "10:22" }
  ]
};

export const profiles: Record<string, Profile> = {
  c1: {
    name: "张三", region: "马来西亚", language: "英语 / 中文",
    phoneMasked: "+60 ***6789", emailMasked: "[email masked]",
    summary: "近 7 天咨询 3 次，关注价格与配送，意向较高。",
    tags: ["新客", "高意向", "价格敏感"],
    rechargeHistoryPlaceholder: "（历史充值 · 第二版接入）",
    source: "引流链接 A / Instagram",
    risk: "无异常；曾询问加密支付，注意脱敏。",
    aiSummary: "客户处于决策期，建议主动提供优惠与配送时效以促成交。",
    followUps: ["06-28 已发送报价", "06-29 待回访确认地址"],
    agentNote: "客户偏好英文沟通，回复尽量简洁。"
  }
};

export const defaultTranslationSettings: TranslationSettings = {
  recvOn: true,
  sendOn: true,
  channel: "Google 翻译（Cloud Translation API）",
  sendLang: "英语",
  recvLang: "简体中文",
  autoDetect: true,
  failMode: "显示原文 + 失败标记"
};

export const permissionMatrix: PermissionMatrix = {
  caps: [
    { key: "viewRawSensitive", label: "查看敏感原文" },
    { key: "send", label: "发送消息" },
    { key: "export", label: "导出粉丝" },
    { key: "configProxy", label: "配置代理" }
  ],
  grants: {
    Admin: { viewRawSensitive: true, send: true, export: true, configProxy: true },
    Manager: { viewRawSensitive: true, send: true, export: true, configProxy: false },
    Agent: { viewRawSensitive: false, send: true, export: false, configProxy: false }
  }
};

export const systemSettings: SystemSettings = {
  defaultChannel: "Google 翻译（Cloud Translation API）",
  redactionOn: true,
  auditOn: true,
  aiNoAutoSend: true
};

/** 后台完整导航：5 实现 + 第二版规划（灰显）。 */
export const adminNavFull: NavItem[] = [
  { key: "home", label: "首页", status: "active" },
  { key: "sub-accounts", label: "子账号管理", status: "active" },
  { key: "audit-logs", label: "操作日志", status: "active" },
  { key: "permissions", label: "权限管理", status: "active" },
  { key: "translation-settings", label: "翻译设置", status: "active" },
  { key: "ai-settings", label: "AI 设置", status: "active" },
  { key: "dlp", label: "DLP 规则与报警", status: "active" },
  // MVP5.6
  { key: "translation-glossary", label: "翻译术语表", status: "active" },
  { key: "translation-protected-terms", label: "保护词管理", status: "active" },
  { key: "translation-blocked-terms", label: "黑名单词管理", status: "active" },
  { key: "translation-quality-stats", label: "翻译质量统计", status: "active" },
  { key: "tts-settings", label: "文字转语音", status: "active" },
  // Batch1
  { key: "chat-archive", label: "聊天归档", status: "active" },
  { key: "group-archive", label: "群聊留痕", status: "active" },
  { key: "im-chat-archive", label: "IM 聊天归档", status: "active" },
  { key: "im-group-archive", label: "IM 群聊留痕", status: "active" },
  { key: "assignment", label: "客服分配", status: "active" },
  { key: "customer-profiles", label: "客户画像", status: "active" },
  { key: "takeover", label: "管理员接管", status: "active" },
  { key: "releases", label: "版本发布", status: "active" },
  { key: "proxy", label: "IP 代理管理", status: "planned" },
  { key: "ws-protocol", label: "应用协议号", status: "active" },
  { key: "materials", label: "素材管理", status: "active" },
  { key: "device-management", label: "设备管理", status: "active" },
  { key: "device-activity", label: "终端行为", status: "active" },
  { key: "app-control-policies", label: "应用启动拦截", status: "active" },
  { key: "crash-reports", label: "崩溃日志", status: "active" },
  { key: "command-management", label: "指令管理", status: "active" },
  { key: "ws-group", label: "WS 群管理", status: "planned" },
  { key: "rules", label: "规则与记录", status: "planned" },
  { key: "inout-stats", label: "进退群统计", status: "planned" },
  { key: "member-export", label: "群成员导出", status: "planned" },
  { key: "client-download", label: "客户端下载", status: "planned" },
  { key: "recharge", label: "充值", status: "planned" },
  { key: "balance", label: "余额", status: "planned" },
  { key: "lead-links", label: "引流链接管理", status: "planned" }
];
