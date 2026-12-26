import { spawn } from "node:child_process";
import { Server } from "./controllers/server.js";
import { pool } from "./db.js";
import { startListener, stopListener } from "./realtime.js";
import { closeCache, connectCache } from "./utilities/cache.js";
import { buildErrorObj, rrLogger } from "./utilities/logger.js";

let httpServer, workerProcess;
let shuttingDown = false;
async function shutdown(reason, exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  rrLogger("INFO", "N/A", `Shutdown started: ${reason}`, "END", "Lifecycle", {});
  const deadline = setTimeout(() => {
    httpServer?.closeAllConnections();
    process.exit(1);
  }, 10000);
  deadline.unref();
  try {
    stopListener();
    if (workerProcess && !workerProcess.killed) workerProcess.kill("SIGTERM");
    if (httpServer) await new Promise((resolve, reject) => httpServer.close((err) => (err ? reject(err) : resolve())));
    await Promise.all([closeCache(), pool.end()]);
    clearTimeout(deadline);
    process.exit(exitCode);
  } catch (err) {
    rrLogger("ERROR", "N/A", "Shutdown failed", "END", "Lifecycle", {}, buildErrorObj(err, { severity: "HIGH", raiseIncident: "TRUE", errorCode: "SHUTDOWN_FAILED" }));
    process.exit(1);
  }
}
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    void shutdown(signal);
  });
for (const type of ["unhandledRejection", "uncaughtException"]) {
  process.on(type, (err) => {
    rrLogger("ERROR", "N/A", `Process error: ${type}`, "END", "Fatal process error", {}, buildErrorObj(err, { severity: "HIGH", raiseIncident: "TRUE", errorCode: "PROCESS_ERROR" }));
    void shutdown(type, 1);
  });
}
async function main() {
  await connectCache();
  startListener();
  if (process.env.RUN_EMBEDDED_WORKER === "true") {
    workerProcess = spawn(process.execPath, ["src/worker.js"], { env: process.env, stdio: "inherit" });
    workerProcess.on("exit", (code, signal) => {
      if (!shuttingDown && code === 0) rrLogger("WARN", "N/A", "Embedded dispatch worker exited", "END", "Worker process", { code, signal });
      if (!shuttingDown && code !== 0)
        rrLogger(
          "ERROR",
          "N/A",
          "Embedded dispatch worker exited",
          "END",
          "Worker process",
          { code, signal },
          buildErrorObj(Error("Embedded worker exited"), { severity: "HIGH", raiseIncident: "TRUE", errorCode: String(code || 1) })
        );
    });
    rrLogger("INFO", "N/A", "Embedded dispatch worker launched", "START", "Worker startup", { pid: workerProcess.pid });
  }
  const server = new Server();
  httpServer = server.listen();
  httpServer.on("error", (err) => {
    rrLogger("ERROR", "N/A", "HTTP server error", "END", "Server startup", {}, buildErrorObj(err, { severity: "HIGH", raiseIncident: "TRUE", errorCode: "HTTP_SERVER_ERROR" }));
    void shutdown("server error", 1);
  });
}
main().catch((err) => {
  rrLogger("ERROR", "N/A", "Startup failed", "END", "Startup", {}, buildErrorObj(err, { severity: "HIGH", raiseIncident: "TRUE", errorCode: "STARTUP_FAILED" }));
  void shutdown("startup failure", 1);
});
