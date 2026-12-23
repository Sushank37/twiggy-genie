import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { decode, filename, local, catalogue } from "./archive";
if (existsSync(local())) {
  catalogue();
  console.log("Using verified local archive");
} else {
  const res = await fetch(
    "https://d2ufls9ug2ki79.cloudfront.net/uploaded/" + filename,
    { signal: AbortSignal.timeout(30000) },
  );
  if (!res.ok || !res.body) throw Error("Dataset download failed");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 2000000) throw Error("Archive too large");
    chunks.push(Buffer.from(chunk));
  }
  const bytes = Buffer.concat(chunks);
  decode(bytes);
  mkdirSync("data/raw", { recursive: true });
  writeFileSync("data/raw/" + filename, bytes, { flag: "wx" });
}
