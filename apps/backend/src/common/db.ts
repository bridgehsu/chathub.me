import { PrismaClient } from "@prisma/client";

/** Prisma client 单例。 */
let prismaInstance: PrismaClient | null = null;
export function getPrisma(): PrismaClient {
  if (!prismaInstance) prismaInstance = new PrismaClient();
  return prismaInstance;
}
