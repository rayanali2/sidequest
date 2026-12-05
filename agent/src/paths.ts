import { fileURLToPath } from "node:url";

/** Directory that contains package.json. Resolved from this file so cwd does not matter. */
export const agentRoot = fileURLToPath(new URL("..", import.meta.url));
