import { app } from "./index";
import { db } from "@twiggy/database";
import { startWorker } from "@twiggy/commerce";
import type { Socket } from "node:net";

const production = process.env.NODE_ENV === "production";
const port = Number(process.env.PORT || 4100);
if (
  !Number.isInteger(port) ||
  port < 0 ||
  port > 65535 ||
  (production && !port)
)
  throw Error("Invalid PORT");
const sockets = new Set<Socket>();
let stop: (() => void) | undefined;
const server = app.listen(port, production ? "0.0.0.0" : "127.0.0.1", () => {
  const address = server.address();
  if (address && typeof address === "object")
    console.log(
      production
        ? "Twiggy ready for HTTP on port " + address.port
        : "Twiggy API http://127.0.0.1:" + address.port,
    );
  stop = startWorker();
});
server.headersTimeout = 15000;
server.requestTimeout = 30000;
server.keepAliveTimeout = 5000;
server.on("connection", (s) => {
  sockets.add(s);
  s.once("close", () => sockets.delete(s));
});
function shutdown() {
  if (!server.listening) return;
  stop?.();
  server.close(() => {
    void db.$disconnect().finally(() => process.exit(0));
  });
  // Let in-flight transactions finish, then release persistent event streams.
  setTimeout(() => {
    for (const socket of sockets) socket.destroy();
  }, 15000).unref();
  setTimeout(() => process.exit(1), 22000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
