import { authed, created201, jsonBody, ok200, p, rbac, RESPONSE_FORMAT, type Op } from "./helpers.js";

export const usersPaths: Record<string, Op> = {
  "/users": {
    get: authed("用户列表", ["Users · 用户管理"], {
      operationId: "usersList",
      description: [
        "查询本租户下的用户列表。",
        rbac("USERS_READ", "Admin / Manager 看全员；Agent 仅返回自己"),
        "",
        "返回字段不含密码、邮箱明文，仅 SafeUser 视图。",
        RESPONSE_FORMAT
      ].join("\n"),
      ...ok200("用户列表")
    }),
    post: authed("创建子账号", ["Users · 用户管理"], {
      operationId: "usersCreate",
      description: [
        "在本租户下创建新用户。",
        rbac("USERS_CREATE", "仅 Admin"),
        "",
        "- 用户名租户内唯一，冲突返回 409 `username_taken`",
        "- 邮箱可选，加密存储",
        "- 创建成功后写 USER_CREATE 审计"
      ].join("\n"),
      ...jsonBody("#/components/schemas/UserCreate", "新用户信息"),
      ...created201("用户已创建")
    })
  },
  "/users/{id}": {
    patch: authed("更新用户", ["Users · 用户管理"], {
      operationId: "usersUpdate",
      description: [
        "更新指定用户的角色或状态。",
        rbac("USERS_UPDATE", "仅 Admin"),
        "",
        "- 变更 **role** 会递增 `permission_version`，用户需重新登录",
        "- 不可将最后一个 active Admin 降级或禁用（409 `last_admin_protected`）",
        "- 只能操作本租户用户"
      ].join("\n"),
      parameters: [p("id", "目标用户 ID（cuid）")],
      requestBody: {
        required: true,
        description: "要更新的字段（至少一项）",
        content: { "application/json": { schema: { $ref: "#/components/schemas/UserPatch" } } }
      },
      ...ok200("用户已更新")
    })
  },
  "/users/{id}/disable": {
    post: authed("禁用用户", ["Users · 用户管理"], {
      operationId: "usersDisable",
      description: [
        "将用户状态设为 `disabled`，禁止登录。",
        rbac("USERS_DISABLE", "仅 Admin"),
        "",
        "- 不可禁用最后一个 active Admin",
        "- 等价于 PATCH status=disabled，但语义更明确"
      ].join("\n"),
      parameters: [p("id", "目标用户 ID")],
      ...ok200("用户已禁用")
    })
  },
  "/permissions": {
    get: authed("RBAC 权限矩阵", ["Users · 用户管理"], {
      operationId: "permissionsMatrix",
      description: [
        "返回 Admin / Manager / Agent 三角色对各 capability 的布尔权限矩阵（DB；Admin 列取代码默认）。",
        rbac("PERMISSIONS_READ", "所有已认证角色可读"),
        "",
        "供 admin-web 侧栏渲染与前端 RBAC 判断；服务端仍以 middleware 为准。"
      ].join("\n"),
      ...ok200("权限矩阵 `{ matrix }`")
    }),
    patch: authed("修改角色权限", ["Users · 用户管理"], {
      operationId: "permissionsPatch",
      description: [
        "仅 Admin：将 Manager 或 Agent 的某 capability 设为允许/禁止。",
        "Admin 角色权限不可修改。变更后递增该角色全部用户的 permission_version（需重新登录）。",
        rbac("PERMISSIONS_WRITE", "仅 Admin"),
        "",
        "Body: `{ role: Manager|Agent, capability: string, allowed: boolean }`"
      ].join("\n"),
      ...jsonBody("#/components/schemas/PermissionPatch", "角色权限变更"),
      ...ok200("更新结果 + 最新矩阵")
    })
  }
};
