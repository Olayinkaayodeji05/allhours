import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const COST = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize("NFKC"), salt, 32, COST);
  return `${salt.toString("base64")}:${key.toString("base64")}`;
}

// Compared against when an email is unknown, so both cases take the same time.
const dummyHash = `${randomBytes(16).toString("base64")}:${randomBytes(32).toString("base64")}`;

export async function verifyPassword(password, stored) {
  const [salt, key] = (stored ?? dummyHash).split(":").map((s) => Buffer.from(s, "base64"));
  const actual = await scryptAsync(password.normalize("NFKC"), salt, 32, COST);
  return timingSafeEqual(actual, key) && stored !== undefined;
}

export const newToken = () => randomBytes(32).toString("base64url");
export const sha256 = (text) => createHash("sha256").update(text).digest("hex");
