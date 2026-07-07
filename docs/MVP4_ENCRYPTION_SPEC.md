# HX Translator — MVP 4 加密规范

> 强约束：security-and-hardening、privacy-redaction。字段级 AES-256-GCM。

---

## 1. 模块 API（src/crypto/encryption.ts）
- `encryptJson(obj): string` — 序列化后加密，返回封装字符串。
- `decryptJson(payload): object` — 解密并反序列化。
- `hashForLookup(value): string` — HMAC-SHA256（用 lookup 专用 key 或主 key 派生），用于可检索的脱敏匹配（如 email_hash、ip_hash、resource_id_hash）。
- `assertMasterKey()` — 启动时校验 master key 存在且长度正确；缺失/非法 → 抛错（启动失败）。

## 2. 加密封装格式
```json
{ "v": 1, "iv": "<base64 12B>", "tag": "<base64 16B>", "ct": "<base64 ciphertext>" }
```
存库时序列化为字符串（`*_encrypted` 列）。
- 算法：AES-256-GCM；IV 每次随机 12 字节；GCM tag 16 字节。
- `v`（version）：支持 **key rotation**（不同 version 用不同 key 解密）。

## 3. 密钥管理
- **开发期**：`HX_MASTER_KEY` 从 `.env` 读取（32 字节，base64）；`HX_LOOKUP_KEY`（HMAC key）同理。
  - `.env` **不提交**（`.gitignore`）；提供 `.env.example`（占位 `HX_MASTER_KEY=base64-32-bytes-here`）。
  - **缺 master key → backend 启动失败**（fail-fast）。
- **生产预留**：master key 由 **KMS / Vault / 云密钥管理** 注入（不落盘）；`encrypted` 封装含 `v` 支持 rotation；预留 `key_version` 配置。

## 4. 加密字段（初步）
| 表.字段 | 处理 |
|---------|------|
| User.email_encrypted | AES-256-GCM 加密；User.email_hash = hashForLookup（可按 email 查） |
| RefreshToken.token_hash | HMAC-hash（不可逆，比对用） |
| AccountEnv.metadata_encrypted | AES-256-GCM（代理/指纹等敏感配置） |
| AuditLog.metadata_encrypted | AES-256-GCM（仅白名单 metadata） |
| AuditLog.resource_id_hash / ip_hash / user_agent_hash | HMAC-hash |
| SystemSetting.value_encrypted | AES-256-GCM（敏感系统配置） |
| User.password_hash | Argon2id（独立于本模块） |

## 5. 禁止
- 敏感字段明文落库。
- 日志打印明文（master key / 密文明文 / token / 密码 / PII 原文）。
- 把 `.env` / 真实 key 提交仓库。
- 用同一 IV 重复加密（每次随机 IV）。

## 6. 测试（单元）
- encrypt→decrypt 往返一致；
- 不同明文/同明文多次加密 IV/密文不同（语义安全）；
- 篡改 ct/tag → 解密失败（GCM 认证）；
- 缺 master key → `assertMasterKey` 抛错；
- hashForLookup 确定性 + 同值同 hash + 不可逆（不含明文）；
- 日志中不出现明文（断言）。

## 7. 输出（对接 local-db-sync）
```json
{ "encrypted_fields": ["User.email_encrypted","AccountEnv.metadata_encrypted","AuditLog.metadata_encrypted","SystemSetting.value_encrypted"], "hash_fields": ["User.email_hash","RefreshToken.token_hash","AuditLog.resource_id_hash"], "algo": "AES-256-GCM", "key_source_dev": ".env", "key_source_prod": "KMS/Vault(reserved)", "rotation": "version field reserved" }
```
