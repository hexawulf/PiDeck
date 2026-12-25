import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";

/** Send rows as a file while they are read; an error after the first byte breaks the connection instead of ending a short file. */
export async function sendExport(res: Response, { type, name, head, rows }: { type: string; name: string; head: string; rows: AsyncGenerator<string> }): Promise<void> {
  const first = await rows.next(); // a database error still gets a proper answer
  res.setHeader("Content-Type", type);
  res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
  res.write(head);
  if (!first.done) res.write(first.value);
  await pipeline(Readable.from(rows, { objectMode: true, highWaterMark: 1 }), res);
}
