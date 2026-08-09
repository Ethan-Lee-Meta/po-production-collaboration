import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ClamAvFileScanner,
  FileScanUnavailableError,
  MalwareDetectedError,
  StructureOnlyFileScanner,
} from "./scanner.js";

async function fakeClamAv(response: string | null): Promise<{
  port: number;
  server: Server;
}> {
  const server = createServer((socket) => {
    socket.on("data", (chunk) => {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (
        response !== null &&
        data.length >= 4 &&
        data.subarray(-4).equals(Buffer.alloc(4))
      ) {
        socket.end(response);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port");
  return { port: address.port, server };
}

describe("file scanners", () => {
  let root: string;
  let filePath: string;
  const servers: Server[] = [];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "po-flow-scanner-"));
    filePath = path.join(root, "upload.bin");
    await writeFile(filePath, "safe fixture");
  });

  afterEach(async () => {
    await Promise.all(
      servers
        .splice(0)
        .map(
          (server) =>
            new Promise<void>((resolve) => server.close(() => resolve())),
        ),
    );
    await rm(root, { recursive: true, force: true });
  });

  it("makes structure-only mode explicit", async () => {
    await expect(new StructureOnlyFileScanner().scan(filePath)).resolves.toBe(
      undefined,
    );
  });

  it("accepts ClamAV OK and rejects a malware result", async () => {
    const clean = await fakeClamAv("stream: OK\0");
    servers.push(clean.server);
    await expect(
      new ClamAvFileScanner({
        host: "127.0.0.1",
        port: clean.port,
        timeoutMilliseconds: 1_000,
      }).scan(filePath),
    ).resolves.toBeUndefined();

    const infected = await fakeClamAv("stream: Eicar-Test-Signature FOUND\0");
    servers.push(infected.server);
    await expect(
      new ClamAvFileScanner({
        host: "127.0.0.1",
        port: infected.port,
        timeoutMilliseconds: 1_000,
      }).scan(filePath),
    ).rejects.toBeInstanceOf(MalwareDetectedError);
  });

  it("fails closed when the scanner times out", async () => {
    const stalled = await fakeClamAv(null);
    servers.push(stalled.server);
    await expect(
      new ClamAvFileScanner({
        host: "127.0.0.1",
        port: stalled.port,
        timeoutMilliseconds: 20,
      }).scan(filePath),
    ).rejects.toBeInstanceOf(FileScanUnavailableError);
  });
});
