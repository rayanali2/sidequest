import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { validPhoto } from "@/lib/people";

export const dynamic = "force-dynamic";

/**
 * Which photos are in web/public/people/, and the optional crop hints beside them (crop.json).
 * The screen asks once, so it only requests photos that exist and a monogram never costs a 404.
 */
export async function GET() {
  const folder = path.join(process.cwd(), "public", "people");
  let photos: string[] = [];
  let crops: unknown = {};
  try { photos = (await readdir(folder)).filter(validPhoto).sort(); } catch { /* no folder: monograms */ }
  try { crops = JSON.parse(await readFile(path.join(folder, "crop.json"), "utf8")); } catch { /* optional */ }
  return Response.json({ photos, crops }, { headers: { "Cache-Control": "no-store" } });
}
