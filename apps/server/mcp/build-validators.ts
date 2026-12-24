// Build-time only. Contracts come from the actual registry. No hosted connection.
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import standalone from "ajv/dist/standalone/index.js";
import addFormats from "ajv-formats";
import { build } from "esbuild";
import { tools } from "./tools";
const index: Record<string, string> = {};
const sources = new Map<string, string>();
const parts: string[] = [];
for (const { tool } of tools) {
  const schema = tool.outputSchema;
  if (
    !schema ||
    schema.$schema !== "https://json-schema.org/draft/2020-12/schema"
  )
    throw Error("Unexpected output dialect");
  const key = createHash("sha256").update(JSON.stringify(schema)).digest("hex");
  if (index[key]) continue;
  const ajv = new Ajv2020({
    strict: false,
    allErrors: true,
    validateFormats: true,
    code: { source: true },
  });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  // Isolate AJV helper names across independently generated schemas.
  const file = "./" + key + ".cjs";
  index[key] = file;
  parts.push(
    "exports[" +
      JSON.stringify(key) +
      "]=require(" +
      JSON.stringify(file) +
      ");",
  );
  sources.set(file, standalone(ajv, validate));
}
mkdirSync("dist", { recursive: true });
await build({
  stdin: { contents: parts.join("\n"), resolveDir: process.cwd() },
  platform: "node",
  target: "node22",
  bundle: true,
  format: "cjs",
  outfile: "dist/validators.cjs",
  minify: true,
  plugins: [
    {
      name: "registry",
      setup(b) {
        b.onResolve({ filter: /^\.\/[a-f0-9]{64}\.cjs$/ }, (args) => ({
          path: args.path,
          namespace: "generated",
        }));
        b.onLoad({ filter: /.*/, namespace: "generated" }, (args) => ({
          contents: sources.get(args.path)!,
          resolveDir: process.cwd(),
        }));
      },
    },
  ],
});
console.log(
  "Built",
  sources.size,
  "unique validators for",
  tools.length,
  "MCP outputs",
);
