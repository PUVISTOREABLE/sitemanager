"use strict";

const { spawn } = require("child_process");
const { StringDecoder } = require("string_decoder");

class CommandError extends Error {
  constructor(message, details) {
    super(message);
    this.name = "CommandError";
    Object.assign(this, details);
  }
}

function quote(arg) {
  return /^[A-Za-z0-9_./:@+=,-]+$/.test(arg) ? arg : JSON.stringify(arg);
}

function prettyCommand(command, args) {
  return [command, ...args].map(quote).join(" ");
}

function createRunner({ cwd, onLog = () => {}, signal } = {}) {
  return function run(command, args, options = {}) {
    const printable = prettyCommand(command, args);
    if (!options.quiet) onLog({ type: "command", text: printable });

    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new CommandError("Dibatalkan.", { command: printable, aborted: true }));
        return;
      }

      const child = spawn(command, args, {
        cwd: options.cwd || cwd,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: options.allowPrompt ? "1" : "0",
          ...options.env,
        },
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });

      let stdout = "";
      let stderr = "";
      let aborted = false;
      const encoderOut = new StringDecoder("utf8");
      const encoderErr = new StringDecoder("utf8");

      const kill = () => {
        if (child.exitCode !== null || child.killed) return;
        if (process.platform === "win32" && child.pid) {
          const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
            windowsHide: true,
            stdio: "ignore",
          });
          killer.unref();
        } else {
          child.kill("SIGTERM");
          setTimeout(() => {
            if (child.exitCode === null) child.kill("SIGKILL");
          }, 2000).unref();
        }
      };

      const onAbort = () => {
        aborted = true;
        onLog({ type: "info", text: "Membatalkan proses..." });
        kill();
      };
      signal?.addEventListener("abort", onAbort, { once: true });

      const forward = (type, chunk, encoder) => {
        const text = encoder.write(chunk);
        if (!text) return;
        if (stdout.length + stderr.length < 400_000) {
          if (type === "stdout") stdout += text;
          else stderr += text;
        }
        onLog({ type, text });
      };

      child.stdout.on("data", (chunk) => forward("stdout", chunk, encoderOut));
      child.stderr.on("data", (chunk) => forward("stderr", chunk, encoderErr));

      child.on("error", (error) => {
        signal?.removeEventListener("abort", onAbort);
        reject(
          new CommandError(`Gagal menjalankan ${command}: ${error.message}`, {
            command: printable,
            cause: error,
          })
        );
      });

      child.on("close", (code, childSignal) => {
        signal?.removeEventListener("abort", onAbort);
        const restOut = encoderOut.end();
        const restErr = encoderErr.end();
        if (restOut) stdout += restOut;
        if (restErr) stderr += restErr;

        if (aborted) {
          reject(
            new CommandError("Operasi dibatalkan.", {
              command: printable,
              code,
              signal: childSignal,
              stdout,
              stderr,
              aborted: true,
            })
          );
          return;
        }

        if (code === 0) {
          resolve({ stdout, stderr, code });
          return;
        }

        const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
        reject(
          new CommandError(
            `Perintah gagal (${code}): ${printable}\n${detail}`,
            { command: printable, code, signal: childSignal, stdout, stderr }
          )
        );
      });
    });
  };
}

module.exports = { CommandError, createRunner, prettyCommand };
