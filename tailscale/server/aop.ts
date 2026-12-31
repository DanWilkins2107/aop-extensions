// Where AOP itself is listening.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aopHome } from "./config.js";

/** The address of the AOP server running in this process, from the record it keeps, or null. */
export function ownServer(home: string = aopHome()): string | null {
  const file = join(home, "server.json");
  if (!existsSync(file)) return null;
  try {
    const holder = JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown; url?: unknown };
    return holder.pid === process.pid && typeof holder.url === "string" ? holder.url : null;
  } catch {
    return null;
  }
}
