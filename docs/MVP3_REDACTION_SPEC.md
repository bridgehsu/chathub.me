# HX Translator — MVP 3 脱敏规范

> 强约束：privacy-redaction。本地脱敏引擎；气泡内就地脱敏；正文不进日志；Agent 默认脱敏。

---

## 1. 引擎定位
- 纯本地、无网络的 `redact(text) -> { redacted, spans }` 函数（packages 内，带单测）。
- M3.3 先独立实现 + 单测（不接真实气泡）；M3.4 再用于气泡替换。
- **原文不写日志、不导出、不落库**；仅在内存内处理。

## 2. 支持类型与规则
| 类型 | 规则 | 示例 |
|------|------|------|
| 手机号 | 保留区号 + 末位，中间星号 | `+60 123456789` → `+60 ***6789` |
| 邮箱 | 保留首字符 + 域名 | `test@example.com` → `t***@example.com` |
| 地址 | 基础规则（门牌/邮编/关键词段打码） | `12 Jalan ABC, 50000 KL` → `** Jalan ***, ***** KL` |
| 银行卡 | 保留后 4 位，其余星号 | `4111 1111 1111 1234` → `**** **** **** 1234` |
| 加密货币地址 | 保留首尾若干字符 | `0xAbc…1234`（首6+末4），中间省略 |
| 助记词 | 基础识别（连续 ≥12 个词的 BIP39 样式）→ 整段打码 | `word1 word2 …`（12/24）→ `【助记词已隐藏】` |

## 3. 实现要点
- 每类一组正则/校验（手机号 E.164/常见格式、邮箱、Luhn 校验银行卡、btc/eth/tron 地址前缀+长度、BIP39 词典基础匹配）。
- 输出 `spans`：`[{type,start,end}]`（**仅位置与类型，不含原文**），供统计/诊断；诊断只记类型计数。
- 误报控制：地址/助记词为「基础规则」，宁可少报不可把正常文本整段打码后破坏可读性（标注为基础版，后续增强）。

## 4. 角色与展示
- **Agent**：默认仅见脱敏文本（气泡内展示 `redacted`）。
- **Admin / Manager 查看原文**：MVP 3 **不实现**（属后续权限+审计功能）；MVP 3 一律展示脱敏。
- 复制/截图：默认输出脱敏内容。

## 5. 日志与诊断脱敏
- 普通 debug log **禁止**出现聊天正文/敏感明文。
- 诊断 JSON 仅含：类型计数（如 `phone:2,email:1`）、是否命中、`redaction_applied=true`；**不含**被脱敏的原文或脱敏后文本样例（真机）。
- 单测报告可含**合成样例**（非真实聊天）以证明规则生效。

## 6. 单测（M3.3，对接 privacy-redaction 验收）
- 每类型 ≥3 正例 + 边界/负例：手机号/邮箱/地址/银行卡(Luhn)/加密地址(btc/eth/tron)/助记词(12&24)。
- 断言：敏感片段被掩码、非敏感文本不被破坏、原文不出现在日志。
- 产出 `redaction-test-report`（合成样例）。

## 7. 输出格式（对接 privacy-redaction）
```json
{
  "field": "chat",
  "redacted_sample": "Hello, my phone is +60 ***6789 and email is t***@example.com",
  "storage": "plain-forbidden",
  "role_can_view_raw": { "admin": true, "manager": true, "agent": false },
  "audit_on_raw_view": true
}
```
> MVP 3 仅落地 Agent 脱敏展示；admin/manager 查看原文与审计为后续阶段。
