import { verify } from "./verify";
verify(process.argv.includes("--doctor")).catch((error) => {
  console.error(
    "MCP verification failed:",
    error.name,
    error.code ?? "",
    error.name === "AssertionError"
      ? error.message.split("\n")[0]
      : "Check server and negotiated protocol.",
  );
  process.exitCode = 1;
});
