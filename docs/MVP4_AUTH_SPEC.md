# HX Translator — MVP 4 鉴权规范

> 强约束：security-and-hardening。子账号由后台创建；客户端账号密码登录。

---

## 1. 密码
- 存储：**Argon2id**（优先）哈希；依赖问题降级 bcrypt（cost ≥ 12）。
- 不存明文；登录失败不暴露用户是否存在（统一「账号或密码错误」+ 恒定时延）。
- 子账号由 Admin 创建（M4.5）；seed 的 admin 密码仅从 env / 一次性 dev seed，不提交。

## 2. Token
- **Access token**：JWT，TTL 15 分钟。payload：`{ sub: user_id, role, tenant_id, permission_version, iat, exp }`。签名密钥 `HX_JWT_SECRET`。
- **Refresh token**：随机 256-bit（base64url），**只存 hash**（`RefreshToken.token_hash` = sha256/HMAC），TTL 7 天。
- 客户端只持 token；不存明文密码。

## 3. 流程
### POST /auth/login
1. 按 username 查 user（统一错误，恒定时延防枚举）。
2. 校验 Argon2id 密码。
3. 签发 access JWT + refresh（明文返回一次，库内只存 hash）。
4. 记录 `last_login_at`；写 `AUTH_LOGIN` 审计（metadata：user_id/role/tenant_id/ip_hash/ua_hash）。
5. 返回 `{ access, refresh, user: {id, username, role, tenant_id} }`。

### POST /auth/refresh
1. 收 refresh → 计算 hash → 查未过期、未 revoke 的记录。
2. **轮换（rotation）**：旧 refresh `revoked_at=now`，签发新 access + 新 refresh。
3. 不合法/过期/已 revoke → 401（不泄漏细节）。

### POST /auth/logout
1. 校验 access。
2. revoke 当前 refresh（`revoked_at=now`）。
3. 写 `AUTH_LOGOUT` 审计。

### GET /auth/me
- 校验 access → 返回 `{ user_id, username, role, tenant_id, permission_version }`（不返回任何密文/hash）。

## 4. 安全要求
- 登录限速（基础：每 IP/账号节流，记 `AUTH_LOGIN` deny 可选）。
- token 不写入普通日志；refresh 明文仅在响应体出现一次。
- `permission_version` 变更使旧 access 在校验时失效（middleware 比对）。
- HTTPS/TLS（部署层）；CORS 限定来源。

## 5. 客户端 token 存储（M4.8）
- MVP 4：内存 + dev local storage；**文档说明后续迁移系统 keychain（macOS Keychain / Windows Credential Manager）**。
- `GET /auth/me` 恢复登录态；logout 清 token。
- `HX_BACKEND_ENABLED=0` 时回退 mock 登录（不阻断 WhatsApp）。

## 6. 测试
- 登录成功/失败（不暴露用户存在）、refresh 轮换、旧 refresh 失效、logout 后 refresh 不可用、me 正确、过期 access 拒绝、permission_version 失效。
