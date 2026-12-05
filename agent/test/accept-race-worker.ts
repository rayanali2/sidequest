import { parentPort, workerData } from "node:worker_threads";
import { openDatabase } from "../src/db.js";
import { acceptByToken } from "../src/stages/accept.js";

const data = workerData as { dbPath: string; token: string; secret: string; now: number };
const db = openDatabase(data.dbPath);
const result = acceptByToken(db, data.token, data.secret, data.now);
parentPort?.postMessage({ ok: result.ok, http: result.ok ? 200 : result.http });
