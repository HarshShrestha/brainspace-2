import { env } from "../config/environment.js";
import { connectDatabase } from "./connection.js";
import { ensureIndexes } from "./indexes.js";

let connected: Promise<void> | null = null;

/** Connects MongoDB and installs indexes once, cached across warm serverless invocations. */
export function ensureDatabase() {
  connected ??= connectDatabase(env.mongodbUri)
    .then(() => ensureIndexes())
    .catch((err: unknown) => {
      connected = null;
      throw err;
    });
  return connected;
}
