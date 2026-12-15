import path from "node:path";

/**
 * Where uploads, caches, check history and the ClickUp task record live.
 * On a server set DATA_DIR to a permanent disk: the app's own folder is
 * replaced on every deploy, and losing this one loses that history.
 */
export const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), ".data");

export const dataFile = (...parts: string[]) => path.join(DATA_DIR, ...parts);
