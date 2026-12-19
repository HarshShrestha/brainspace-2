import mongoose from "mongoose";
import { databaseOptions } from "../config/database.js";
import { logger } from "../utils/logger.js";
import { env } from "../config/environment.js";

let memoryServer: any = undefined;

export async function connectDatabase(uri: string) {
  mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
  mongoose.connection.on("reconnected", () => logger.info("MongoDB reconnected"));
  try {
    await mongoose.connect(uri, databaseOptions);
    logger.info("MongoDB connected");
  } catch (err) {
    if (env.nodeEnv === "development" || env.nodeEnv === "test") {
      logger.warn({ err }, `Failed to connect to MongoDB at ${uri}. Falling back to in-memory MongoDB (MongoMemoryServer)...`);
      try {
        const { MongoMemoryServer } = await import("mongodb-memory-server");
        memoryServer = await MongoMemoryServer.create();
        const fallbackUri = memoryServer.getUri();
        await mongoose.connect(fallbackUri, databaseOptions);
        logger.info("Connected to fallback in-memory MongoDB");
        return;
      } catch (fallbackErr) {
        logger.error({ err: fallbackErr }, "Failed to start fallback in-memory MongoDB");
        throw err;
      }
    }
    throw err;
  }
}

export async function disconnectDatabase() {
  if (mongoose.connection.readyState === 1) {
    await mongoose.disconnect();
  }
  if (memoryServer) {
    await memoryServer.stop();
    memoryServer = undefined;
  }
}

/** Readiness check: an open connection that answers a ping. */
export async function isDatabaseReady() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) return false;
  try {
    await mongoose.connection.db.admin().ping();
    return true;
  } catch {
    return false;
  }
}
