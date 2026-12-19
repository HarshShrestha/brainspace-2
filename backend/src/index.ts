import { createApp } from "./app.js";
import { connectDatabase } from "./db/connection.js";
import { ensureIndexes } from "./db/indexes.js";
import { env } from "./config/environment.js";

const app = createApp();

let connected: Promise<void> | null = null;
function ensureDb() {
  connected ??= connectDatabase(env.mongodbUri)
    .then(() => ensureIndexes())
    .catch((err) => {
      connected = null;
      throw err;
    });
  return connected;
}

/**
 * Vercel/serverless entrypoint.
 * Ensures MongoDB is connected (cached across warm invocations) then delegates to Express.
 * Local/Docker execution continues to use `server.ts`.
 */
export default async function handler(req: unknown, res: unknown) {
  await ensureDb();
  return (app as unknown as (req: unknown, res: unknown, next?: unknown) => unknown)(req, res);
}
