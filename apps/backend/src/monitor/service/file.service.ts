import type { PrismaClient } from "@prisma/client";
import { getPrisma } from "../../common/db.js";

type FileItem = {
  path: string;
  name: string;
  kind: string;
  size?: number | string;
  modified_at?: string | null;
};

const toDto = (row: {
  id: string;
  path: string;
  name: string;
  kind: string;
  size: bigint;
  modifiedAt: Date | null;
  updatedAt: Date;
}) => ({
  id: row.id,
  path: row.path,
  name: row.name,
  kind: row.kind,
  size: Number(row.size),
  modified_at: row.modifiedAt?.toISOString() ?? null,
  updated_at: row.updatedAt.toISOString()
});

export const createFileService = (prisma: PrismaClient = getPrisma()) => ({
  ingest: async (deviceId: string, tokenHash: string | null, items: FileItem[]) => {
    const device = await prisma.monitorDevice.findUnique({ where: { id: deviceId } });
    if (!device || !tokenHash || tokenHash !== device.agentTokenHash) return false;
    const normalized = items
      .filter((item) => item.path?.trim() && item.name?.trim())
      .slice(0, 50_000)
      .map((item) => ({
        deviceId: device.id,
        path: item.path.trim(),
        name: item.name.trim().slice(0, 512),
        kind: item.kind === "dir" ? "dir" : "file",
        size: BigInt(Math.max(0, Number(item.size ?? 0) || 0)),
        modifiedAt:
          item.modified_at && /^\d+$/.test(item.modified_at)
            ? new Date(Number(item.modified_at) * 1000)
            : item.modified_at
              ? new Date(item.modified_at)
              : null
      }));
    await prisma.$transaction([
      prisma.monitorFile.deleteMany({ where: { deviceId: device.id } }),
      ...(normalized.length
        ? [
            prisma.monitorFile.createMany({
              data: normalized
            })
          ]
        : [])
    ]);
    return true;
  },
  list: async (
    tenantId: string,
    deviceId: string,
    query: { page?: string; page_size?: string; keyword?: string; kind?: string }
  ) => {
    const device = await prisma.monitorDevice.findFirst({
      where: { id: deviceId, tenantId },
      select: { id: true }
    });
    if (!device) return null;
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.page_size) || 50));
    const keyword = query.keyword?.trim();
    const kind = query.kind === "file" || query.kind === "dir" ? query.kind : undefined;
    const where = {
      deviceId: device.id,
      ...(kind ? { kind } : {}),
      ...(keyword
        ? { OR: [{ name: { contains: keyword, mode: "insensitive" as const } }, { path: { contains: keyword, mode: "insensitive" as const } }] }
        : {})
    };
    const [total, rows] = await Promise.all([
      prisma.monitorFile.count({ where }),
      prisma.monitorFile.findMany({
        where,
        orderBy: [{ kind: "asc" }, { path: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize
      })
    ]);
    return {
      data: rows.map(toDto),
      pagination: { page, page_size: pageSize, returned: rows.length, filtered_total: total }
    };
  }
});
