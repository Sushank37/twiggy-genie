import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type { Tool } from "@modelcontextprotocol/client";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { Problem } from "./state";

type Validator = (input: unknown) => boolean;
type Compiled = Record<string, Validator>;
type Schema = Parameters<AjvJsonSchemaValidator["getValidator"]>[0];
type Loader = () => Promise<Tool[]>;
const hash = (s: object) =>
  createHash("sha256").update(JSON.stringify(s)).digest("hex");
function immutable(value: unknown) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const field of Object.values(value)) immutable(field);
    Object.freeze(value);
  }
}

// Node's official SDK uses AJV 2020 for the declared output dialect. Production
// uses the same formats, ahead of time. Never accept an unknown schema.
export function compiler(prepared?: Compiled) {
  const sdk = prepared ? undefined : new AjvJsonSchemaValidator();
  const bound = new WeakMap<Schema, Validator>();
  return {
    getValidator<T>(schema: Schema) {
      if (sdk) return sdk.getValidator<T>(schema);
      let check = bound.get(schema);
      if (!check) {
        check = prepared![hash(schema)];
        if (!check) throw new Problem("MCP_CONTRACT");
        bound.set(schema, check);
      }
      const verify = check;
      return (value: unknown) =>
        verify(value)
          ? { valid: true as const, data: value as T, errorMessage: undefined }
          : {
              valid: false as const,
              data: undefined,
              errorMessage: "Invalid MCP response",
            };
    },
  };
}

export function checkTools(names: readonly string[], tools: Tool[]) {
  if (
    tools.length !== names.length ||
    !names.every((name) =>
      tools.some((t) => t.name === name && t.inputSchema && t.outputSchema),
    )
  )
    throw new Problem("MCP_CONTRACT");
}

// One embedded registry per process. Refresh its authenticated declaration after
// 60s, reusing the immutable snapshot only if the whole description still agrees.
// A failed flight has no stale fallback. No data or credentials from callers.
export class Registry {
  private snapshot?: ReadonlyMap<string, Tool>;
  private flight?: Promise<ReadonlyMap<string, Tool>>;
  private until = 0;
  private signature = "";
  constructor(
    private names: readonly string[],
    private readonly prepared?: Compiled,
  ) {
    this.validator = compiler(prepared);
  }
  readonly validator: ReturnType<typeof compiler>;
  get(name: string) {
    return this.snapshot?.get(name);
  }
  async ensure(load: Loader) {
    if (this.snapshot && performance.now() < this.until) return false;
    if (this.flight) {
      await this.flight;
      return false;
    }
    this.flight = load()
      .then((tools) => {
        checkTools(this.names, tools);
        const signature = hash(tools);
        if (this.snapshot && signature !== this.signature)
          throw new Problem("MCP_CONTRACT");
        if (!this.snapshot) {
          for (const tool of tools) {
            if (this.prepared && !this.prepared[hash(tool.outputSchema!)])
              throw new Problem("MCP_CONTRACT");
            immutable(tool);
          }
          this.signature = signature;
          this.snapshot = new Map(tools.map((t) => [t.name, t]));
        }
        this.until = performance.now() + 60000;
        return this.snapshot;
      })
      .finally(() => {
        this.flight = undefined;
      });
    await this.flight;
    return true;
  }
}
export function productionValidators() {
  if (process.env.NODE_ENV !== "production") return;
  return createRequire(import.meta.url)(
    process.cwd() + "/dist/validators.cjs",
  ) as Compiled;
}
