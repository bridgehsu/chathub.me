import type { PrismaClient } from "@prisma/client";
import { encryptJson } from "../common/utils/encryption.js";

/*
 * M3.11 默认 DLP seed（7 条，与客户端 DEFAULT_DLP_POLICIES 同 id/语义）。
 * conditions / action_config 加密存储；绝不存原文。
 */
export interface SeedPolicy {
  id: string;
  name: string;
  level: string;
  ruleType: string;
  priority: number;
  conditions: Record<string, unknown>;
  actions: string[];
  placeholder?: string;
  scanDirection: string;
}

export const DEFAULT_DLP_SEED: SeedPolicy[] = [
  { id: "seed_l1_recent10_numeric", name: "最近10条长数字锁定", level: "LEVEL_1_LOCK_CHAT", ruleType: "RECENT_10_WINDOW", priority: 100, conditions: { digit_unit_threshold: 9, recent_window_size: 10 }, actions: ["lock_chat", "require_admin_unlock", "backend_alert"], scanDirection: "recent_window" },
  { id: "seed_l1_crypto", name: "加密货币地址外泄锁定", level: "LEVEL_1_LOCK_CHAT", ruleType: "SENSITIVE_TYPE", priority: 95, conditions: { sensitive_types: ["CRYPTO_ADDRESS"] }, actions: ["lock_chat", "require_admin_unlock", "backend_alert"], scanDirection: "all" },
  { id: "seed_l1_bankcard", name: "银行卡号外泄锁定", level: "LEVEL_1_LOCK_CHAT", ruleType: "SENSITIVE_TYPE", priority: 95, conditions: { sensitive_types: ["BANK_CARD"] }, actions: ["lock_chat", "require_admin_unlock", "backend_alert"], scanDirection: "all" },
  { id: "seed_l1_mnemonic", name: "助记词外泄锁定", level: "LEVEL_1_LOCK_CHAT", ruleType: "SENSITIVE_TYPE", priority: 95, conditions: { sensitive_types: ["MNEMONIC"] }, actions: ["lock_chat", "require_admin_unlock", "backend_alert"], scanDirection: "all" },
  { id: "seed_l2_phone", name: "手机号替换发送", level: "LEVEL_2_REPLACE_AND_ALERT", ruleType: "SENSITIVE_TYPE", priority: 60, conditions: { sensitive_types: ["PHONE"] }, actions: ["replace_with_placeholder", "block_send", "backend_alert"], placeholder: "🔒", scanDirection: "outgoing" },
  { id: "seed_l2_email", name: "邮箱替换发送", level: "LEVEL_2_REPLACE_AND_ALERT", ruleType: "SENSITIVE_TYPE", priority: 60, conditions: { sensitive_types: ["EMAIL"] }, actions: ["replace_with_placeholder", "block_send", "backend_alert"], placeholder: "🔒", scanDirection: "outgoing" },
  { id: "seed_l3_keywords", name: "观察关键词报警", level: "LEVEL_3_ALERT_ONLY", ruleType: "KEYWORD", priority: 20, conditions: { keywords: ["充值", "钱包", "私下联系"] }, actions: ["alert_only", "backend_alert"], scanDirection: "all" },
  { id: "seed_l3_delete_has_digit", name: "违规删除", level: "LEVEL_3_ALERT_ONLY", ruleType: "CUSTOM", priority: 25, conditions: {}, actions: ["block_delete", "backend_alert"], scanDirection: "all" },
  { id: "seed_l3_delete_chat", name: "违规删除聊天", level: "LEVEL_3_ALERT_ONLY", ruleType: "CUSTOM", priority: 24, conditions: {}, actions: ["block_delete_chat", "backend_alert"], scanDirection: "all" },
  { id: "seed_l3_clear_chat", name: "违规清空聊天", level: "LEVEL_3_ALERT_ONLY", ruleType: "CUSTOM", priority: 24, conditions: {}, actions: ["block_clear_chat", "backend_alert"], scanDirection: "all" },
  { id: "seed_l3_leave_group", name: "进行退群操作", level: "LEVEL_3_ALERT_ONLY", ruleType: "CUSTOM", priority: 23, conditions: {}, actions: ["alert_only", "backend_alert"], scanDirection: "all" }
];

export async function seedDlpPolicies(prisma: PrismaClient, tenantId: string): Promise<void> {
  for (const p of DEFAULT_DLP_SEED) {
    const conditions = p.conditions as { recent_window_size?: number };
    await prisma.dlpPolicy.upsert({
      where: { id: p.id },
      update: {},
      create: {
        id: p.id,
        tenantId,
        name: p.name,
        level: p.level,
        ruleType: p.ruleType,
        enabled: true,
        priority: p.priority,
        conditionsEncrypted: encryptJson(p.conditions),
        actionConfigEncrypted: encryptJson({ actions: p.actions, placeholder: p.placeholder ?? null }),
        placeholder: p.placeholder ?? null,
        scanDirection: p.scanDirection,
        recentWindowSize: conditions.recent_window_size ?? 10
      }
    });
  }
}
