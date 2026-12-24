import { fork, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { database, env, model, limits, secret } from "./config";
import type { Attempt } from "./types";
export class Server {
  proc?: ChildProcess;
  base = "";
  attempts: Attempt[] = [];
  constructor(
    readonly live = false,
    readonly remaining = 0,
  ) {}
  async start(fault?: string) {
    await this.close();
    const url = new URL(env.EVAL_BASE_URL || "http://127.0.0.1:0");
    if (
      url.hostname !== "127.0.0.1" ||
      url.protocol !== "http:" ||
      url.pathname !== "/" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw Error("Evaluator binds a dedicated loopback origin");
    const child = (this.proc = fork("evals/host.ts", [], {
      execArgv: ["--import", "tsx"],
      env: {
        PATH: env.PATH,
        HOME: env.HOME,
        DOTENV_CONFIG_PATH: "/dev/null",
        DATABASE_URL: database(),
        GENIE_PROVIDER: this.live || fault ? "gemini" : "deterministic",
        GEMINI_API_KEY: this.live
          ? env.GEMINI_API_KEY
          : fault
            ? "synthetic"
            : "",
        GEMINI_MODEL: model,
        GENIE_FREE_TIER: "true",
        GENIE_MODEL_RETRIES: "0",
        GENIE_MODEL_TIMEOUT_MS: String(limits.interpretationMs),
        GENIE_MODEL_BUDGET_MS: String(limits.interpretationMs + 200),
        GENIE_APPROVAL_KEY: secret,
        TG_FAULT: fault || "",
        TG_LIVE: String(this.live),
        TG_LIMIT: String(this.remaining),
        TG_DELAY: String(limits.delay),
        SIM_STEP_MS: "1000",
        PORT: url.port || "0",
      },
      silent: true,
    }));
    child.stderr?.resume();
    child.stdout?.resume();
    const [port] = await Promise.race([
      once(child, "message"),
      once(child, "exit").then(() => {
        throw Error("Evaluator host failed to bind or start");
      }),
    ]);
    this.base = "http://127.0.0.1:" + port;
    child.on("message", (a: Attempt) => this.attempts.push(a));
    if (!(await fetch(this.base + "/readyz")).ok)
      throw Error("Database unavailable");
  }
  async close() {
    if (this.proc && this.proc.exitCode === null && !this.proc.signalCode) {
      const stop = once(this.proc, "exit");
      this.proc.kill();
      await stop;
    }
    this.proc = undefined;
  }
}
