import { createReadStream } from "node:fs";
import { connect } from "node:net";

export interface FileScanner {
  scan(filePath: string): Promise<void>;
}

export class MalwareDetectedError extends Error {
  constructor() {
    super("Uploaded file was rejected by malware scanning.");
    this.name = "MalwareDetectedError";
  }
}

export class FileScanUnavailableError extends Error {
  constructor() {
    super("Malware scanning is unavailable.");
    this.name = "FileScanUnavailableError";
  }
}

export class StructureOnlyFileScanner implements FileScanner {
  async scan(_filePath: string): Promise<void> {}
}

export interface ClamAvFileScannerOptions {
  host: string;
  port: number;
  timeoutMilliseconds: number;
}

export class ClamAvFileScanner implements FileScanner {
  constructor(private readonly options: ClamAvFileScannerOptions) {}

  scan(filePath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let response = "";
      const socket = connect({
        host: this.options.host,
        port: this.options.port,
      });
      const file = createReadStream(filePath, { highWaterMark: 64 * 1_024 });
      const finish = (error?: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        file.destroy();
        socket.destroy();
        error ? reject(error) : resolve();
      };
      const timeout = setTimeout(
        () => finish(new FileScanUnavailableError()),
        this.options.timeoutMilliseconds,
      );
      socket.once("error", () => finish(new FileScanUnavailableError()));
      file.once("error", () => finish(new FileScanUnavailableError()));
      socket.on("data", (chunk) => {
        response += chunk.toString("utf8");
      });
      socket.once("close", () => {
        if (settled) return;
        if (/\bFOUND\b/.test(response)) {
          finish(new MalwareDetectedError());
        } else if (/\bOK\b/.test(response)) {
          finish();
        } else {
          finish(new FileScanUnavailableError());
        }
      });
      socket.once("connect", () => {
        socket.write("zINSTREAM\0");
        file.on("data", (chunk: Buffer | string) => {
          const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          const length = Buffer.allocUnsafe(4);
          length.writeUInt32BE(data.length);
          if (!socket.write(Buffer.concat([length, data]))) file.pause();
        });
        socket.on("drain", () => file.resume());
        file.once("end", () => socket.end(Buffer.alloc(4)));
      });
    });
  }
}
