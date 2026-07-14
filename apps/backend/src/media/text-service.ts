import type { PrismaClient } from "@prisma/client";
import { buildObjectKey, uploadObject } from "./minio.js";
import { buildTextBatchRemark, TEXT_PLAIN_UTF8, textMaterialName } from "./text-utils.js";

export interface CreateTextMediaInput {
  tenantId: string;
  uploadedBy: string;
  content: string;
  accessMode: "public" | "presigned";
  remark?: string | null;
  sourceFilename?: string;
}

export async function createTextMediaRecord(
  prisma: PrismaClient,
  input: CreateTextMediaInput
): Promise<{
  id: string;
  name: string;
  type: string;
  mimeType: string;
  size: number;
  bucketKey: string;
  accessMode: string;
  status: string;
  uploadedBy: string;
  remark: string | null;
  createdAt: Date;
  updatedAt: Date;
}> {
  const content = input.content.trim();
  const buffer = Buffer.from(content, "utf8");
  const safeStem = (input.sourceFilename?.replace(/\.txt$/i, "") || "text").slice(0, 80);
  const filename = `${safeStem || "text"}-${Date.now()}.txt`;
  const bucketKey = buildObjectKey(input.tenantId, "text", filename);
  await uploadObject(bucketKey, buffer, TEXT_PLAIN_UTF8);

  return prisma.mediaFile.create({
    data: {
      tenantId: input.tenantId,
      name: textMaterialName(content),
      type: "text",
      mimeType: TEXT_PLAIN_UTF8,
      size: buffer.length,
      bucketKey,
      accessMode: input.accessMode,
      uploadedBy: input.uploadedBy,
      remark: input.remark ?? null
    }
  });
}

export async function createTextMediaBatch(
  prisma: PrismaClient,
  input: {
    tenantId: string;
    uploadedBy: string;
    segments: string[];
    accessMode: "public" | "presigned";
    remark?: string | null;
    sourceLabel: string;
  }
): Promise<Awaited<ReturnType<typeof createTextMediaRecord>>[]> {
  const total = input.segments.length;
  const records: Awaited<ReturnType<typeof createTextMediaRecord>>[] = [];
  for (let i = 0; i < input.segments.length; i++) {
    const segment = input.segments[i]!;
    records.push(await createTextMediaRecord(prisma, {
      tenantId: input.tenantId,
      uploadedBy: input.uploadedBy,
      content: segment,
      accessMode: input.accessMode,
      remark: buildTextBatchRemark(input.remark, input.sourceLabel, i, total),
      sourceFilename: `${input.sourceLabel.replace(/\.txt$/i, "")}-${i + 1}.txt`
    }));
  }
  return records;
}
