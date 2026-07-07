import bcrypt from "bcryptjs";

/*
 * 密码 hash（MVP 4）。生产目标为 Argon2id；当前用 bcryptjs（纯 JS、无原生构建依赖），
 * 见 MVP4_AUTH_SPEC「Argon2 优先，如依赖问题则 bcrypt」。cost=12。
 */
const COST = 12;

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, COST);
}
export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}
