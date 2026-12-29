// Vercel entry point. Static files in public/ are served by Vercel's CDN before this runs.
import { createHandler } from "../handler.js";

const { TURSO_DATABASE_URL, TURSO_AUTH_TOKEN } = process.env;
if (!TURSO_DATABASE_URL) throw new Error("Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN in the Vercel project settings.");

const { handle } = createHandler({ dbUrl: TURSO_DATABASE_URL, dbToken: TURSO_AUTH_TOKEN, production: true });

export default {
  // Vercel overwrites X-Forwarded-For, so visitors cannot forge it.
  fetch: (request) => handle(request, request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "unknown"),
};
