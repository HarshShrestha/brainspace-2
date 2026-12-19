import type { RequestHandler } from "express";
import { createApp } from "./app.js";
import { ensureDatabase } from "./db/ensure.js";

/**
 * Vercel/serverless entrypoint.
 *
 * Vercel's Express runtime expects the Express app as the default export, so the database
 * readiness check is registered as middleware rather than wrapping the request handler.
 * Local/Docker execution continues to use `server.ts`.
 */
const ensureDb: RequestHandler = (_req, _res, next) => {
  void ensureDatabase().then(() => next(), next);
};

const app = createApp([ensureDb]);

export default app;
