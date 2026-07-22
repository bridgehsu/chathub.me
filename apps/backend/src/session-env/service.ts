import type { PrismaClient, SessionEnvGroup, AccountEnv } from "@prisma/client";

const DEFAULT_GROUP_NAME = "默认分组";

export type GroupDto = {
  id: string;
  name: string;
  is_default: boolean;
  sort_order: number;
};

export type EnvironmentDto = {
  id: string;
  group_id: string | null;
  name: string;
  platform: string;
  status: string;
  owner_user_id: string | null;
  created_at: string;
  updated_at: string;
};

function groupDto(g: SessionEnvGroup): GroupDto {
  return {
    id: g.id,
    name: g.name,
    is_default: g.isDefault,
    sort_order: g.sortOrder
  };
}

function envDto(e: AccountEnv): EnvironmentDto {
  return {
    id: e.id,
    group_id: e.groupId,
    name: e.name,
    platform: e.platform,
    status: e.status,
    owner_user_id: e.ownerUserId,
    created_at: e.createdAt.toISOString(),
    updated_at: e.updatedAt.toISOString()
  };
}

/** 确保当前用户至少有一个默认分组；返回全部用户分组（按 sort_order、created_at）。 */
export async function ensureDefaultGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<SessionEnvGroup> {
  const existing = await prisma.sessionEnvGroup.findFirst({
    where: { tenantId, userId, isDefault: true },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
  });
  if (existing) return existing;

  const anyDefaultNamed = await prisma.sessionEnvGroup.findFirst({
    where: { tenantId, userId, name: DEFAULT_GROUP_NAME },
    orderBy: { createdAt: "asc" }
  });
  if (anyDefaultNamed) {
    return prisma.sessionEnvGroup.update({
      where: { id: anyDefaultNamed.id },
      data: { isDefault: true }
    });
  }

  return prisma.sessionEnvGroup.create({
    data: {
      tenantId,
      userId,
      name: DEFAULT_GROUP_NAME,
      isDefault: true,
      sortOrder: 0
    }
  });
}

export async function listGroups(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<GroupDto[]> {
  await ensureDefaultGroup(prisma, tenantId, userId);
  const rows = await prisma.sessionEnvGroup.findMany({
    where: { tenantId, userId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }]
  });
  return rows.map(groupDto);
}

export async function listEnvironments(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<EnvironmentDto[]> {
  const rows = await prisma.accountEnv.findMany({
    where: {
      tenantId,
      status: { not: "deleted" },
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    },
    orderBy: [{ createdAt: "asc" }]
  });
  return rows.map(envDto);
}

export async function bootstrapSessionEnv(
  prisma: PrismaClient,
  tenantId: string,
  userId: string
): Promise<{ groups: GroupDto[]; environments: EnvironmentDto[] }> {
  const defaultGroup = await ensureDefaultGroup(prisma, tenantId, userId);

  // 把仍无分组的环境挂到默认分组
  await prisma.accountEnv.updateMany({
    where: {
      tenantId,
      groupId: null,
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    },
    data: { groupId: defaultGroup.id }
  });

  const [groups, environments] = await Promise.all([
    listGroups(prisma, tenantId, userId),
    listEnvironments(prisma, tenantId, userId)
  ]);
  return { groups, environments };
}

export async function createGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  name: string
): Promise<GroupDto> {
  await ensureDefaultGroup(prisma, tenantId, userId);
  const max = await prisma.sessionEnvGroup.aggregate({
    where: { tenantId, userId },
    _max: { sortOrder: true }
  });
  const row = await prisma.sessionEnvGroup.create({
    data: {
      tenantId,
      userId,
      name,
      isDefault: false,
      sortOrder: (max._max.sortOrder ?? 0) + 1
    }
  });
  return groupDto(row);
}

export async function renameGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  groupId: string,
  name: string
): Promise<GroupDto | null> {
  const row = await prisma.sessionEnvGroup.findFirst({
    where: { id: groupId, tenantId, userId }
  });
  if (!row) return null;
  const updated = await prisma.sessionEnvGroup.update({
    where: { id: row.id },
    data: { name }
  });
  return groupDto(updated);
}

export async function deleteGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  groupId: string
): Promise<"ok" | "not_found" | "default_forbidden"> {
  const row = await prisma.sessionEnvGroup.findFirst({
    where: { id: groupId, tenantId, userId }
  });
  if (!row) return "not_found";
  if (row.isDefault) return "default_forbidden";
  const defaultGroup = await ensureDefaultGroup(prisma, tenantId, userId);
  await prisma.$transaction([
    prisma.accountEnv.updateMany({
      where: { tenantId, groupId: row.id },
      data: { groupId: defaultGroup.id }
    }),
    prisma.sessionEnvGroup.delete({ where: { id: row.id } })
  ]);
  return "ok";
}

async function assertOwnedGroup(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  groupId: string
): Promise<SessionEnvGroup | null> {
  return prisma.sessionEnvGroup.findFirst({
    where: { id: groupId, tenantId, userId }
  });
}

async function assertAccessibleEnv(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  envId: string
): Promise<AccountEnv | null> {
  return prisma.accountEnv.findFirst({
    where: {
      id: envId,
      tenantId,
      OR: [{ ownerUserId: userId }, { assignedUserId: userId }]
    }
  });
}

export async function createEnvironment(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  input: { id?: string; name: string; group_id?: string; platform?: string }
): Promise<{ ok: true; env: EnvironmentDto } | { ok: false; error: "group_not_found" | "id_conflict" }> {
  const defaultGroup = await ensureDefaultGroup(prisma, tenantId, userId);
  let groupId = input.group_id ?? defaultGroup.id;
  const group = await assertOwnedGroup(prisma, tenantId, userId, groupId);
  if (!group) {
    if (input.group_id) return { ok: false, error: "group_not_found" };
    groupId = defaultGroup.id;
  }

  if (input.id) {
    const clash = await prisma.accountEnv.findUnique({ where: { id: input.id } });
    if (clash) return { ok: false, error: "id_conflict" };
  }

  const row = await prisma.accountEnv.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      tenantId,
      name: input.name,
      platform: input.platform ?? "whatsapp",
      groupId,
      ownerUserId: userId,
      assignedUserId: userId,
      status: "active"
    }
  });
  return { ok: true, env: envDto(row) };
}

export async function patchEnvironment(
  prisma: PrismaClient,
  tenantId: string,
  userId: string,
  envId: string,
  input: { name?: string; group_id?: string }
): Promise<
  | { ok: true; env: EnvironmentDto }
  | { ok: false; error: "not_found" | "group_not_found" }
> {
  const existing = await assertAccessibleEnv(prisma, tenantId, userId, envId);
  if (!existing) return { ok: false, error: "not_found" };

  let groupId = existing.groupId;
  if (input.group_id !== undefined) {
    const group = await assertOwnedGroup(prisma, tenantId, userId, input.group_id);
    if (!group) return { ok: false, error: "group_not_found" };
    groupId = group.id;
  }

  const updated = await prisma.accountEnv.update({
    where: { id: existing.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.group_id !== undefined ? { groupId } : {})
    }
  });
  return { ok: true, env: envDto(updated) };
}
