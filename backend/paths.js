import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * True when running on Railway (it sets these variables for every service).
 * Railway's disk is wiped on every redeploy unless a volume is attached.
 */
export function onRailway(env = process.env) {
  return !!(env.RAILWAY_ENVIRONMENT_NAME || env.RAILWAY_PUBLIC_DOMAIN);
}

/** A persistent directory is configured (explicitly, or via a Railway volume). */
export function hasPersistentDir(env = process.env) {
  return !!(env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH);
}

/** Running on Railway but with no volume: data would be lost on redeploy. */
export function missingVolume(env = process.env) {
  return onRailway(env) && !hasPersistentDir(env);
}

/**
 * Where licenses, orders and the cache are saved.
 * DATA_DIR wins, then a Railway volume, then backend/data for local use.
 */
export function dataDir(env = process.env) {
  return env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || path.join(here, "data");
}

/** Full path of a data file; an explicit per-file override still wins. */
export function dataFile(name, overrideValue, env = process.env) {
  return overrideValue || path.join(dataDir(env), name);
}
