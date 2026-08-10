import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  type FileHandle,
  mkdir,
  open,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import path from "node:path";
import type { ZodType } from "zod";

const DEFAULT_MAXIMUM_BYTES = 1024 * 1024;
const DIRECTORY_MODE = 0o750;
const FILE_MODE = 0o640;
const POSIX_FILE_MODES_SUPPORTED = process.platform !== "win32";
const SAFE_SEGMENT = /^(?!\.\.?$)[A-Za-z0-9._-]{1,160}$/;

export class OperationsFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OperationsFileError";
  }
}

function assertRelativePath(relativePath: string): readonly string[] {
  if (relativePath.includes("\0") || path.isAbsolute(relativePath)) {
    throw new OperationsFileError("Operations file path must be relative.");
  }
  const segments = relativePath.split("/");
  if (
    segments.length === 0 ||
    segments.some((segment) => !SAFE_SEGMENT.test(segment))
  ) {
    throw new OperationsFileError("Operations file path is invalid.");
  }
  return segments;
}

async function scopedPath(
  root: string,
  relativePath: string,
  createParent: boolean,
): Promise<string> {
  const segments = assertRelativePath(relativePath);
  if (createParent) {
    await mkdir(root, { mode: DIRECTORY_MODE, recursive: true });
  }
  const resolvedRoot = await realpath(root).catch(() => {
    throw new OperationsFileError("Operations root is unavailable.");
  });
  const parent = path.join(resolvedRoot, ...segments.slice(0, -1));
  if (createParent) {
    await mkdir(parent, { mode: DIRECTORY_MODE, recursive: true });
  }
  const resolvedParent = await realpath(parent).catch(() => {
    throw new OperationsFileError("Operations file parent is unavailable.");
  });
  const relativeParent = path.relative(resolvedRoot, resolvedParent);
  if (
    relativeParent === ".." ||
    relativeParent.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeParent)
  ) {
    throw new OperationsFileError(
      "Operations file escapes its configured root.",
    );
  }
  return path.join(resolvedParent, segments.at(-1) as string);
}

function noFollowFlag(baseFlag: number): number {
  return baseFlag | (constants.O_NOFOLLOW ?? 0);
}

export async function readValidatedJson<T>(input: {
  maximumBytes?: number;
  relativePath: string;
  root: string;
  schema: ZodType<T>;
}): Promise<T> {
  const filePath = await scopedPath(input.root, input.relativePath, false);
  let handle: FileHandle | undefined;
  try {
    handle = await open(filePath, noFollowFlag(constants.O_RDONLY));
    const stat = await handle.stat();
    const maximumBytes = input.maximumBytes ?? DEFAULT_MAXIMUM_BYTES;
    if (!stat.isFile() || stat.size > maximumBytes) {
      throw new OperationsFileError(
        "Operations file is not a bounded regular file.",
      );
    }
    if (POSIX_FILE_MODES_SUPPORTED && (stat.mode & 0o027) !== 0) {
      throw new OperationsFileError(
        "Operations file permissions are too permissive.",
      );
    }
    const text = await handle.readFile({ encoding: "utf8" });
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new OperationsFileError("Operations file contains invalid JSON.");
    }
    const parsed = input.schema.safeParse(value);
    if (!parsed.success) {
      throw new OperationsFileError("Operations file has an invalid schema.");
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof OperationsFileError) throw error;
    throw new OperationsFileError("Operations file could not be read safely.");
  } finally {
    await handle?.close();
  }
}

export async function writeValidatedJson<T>(input: {
  relativePath: string;
  root: string;
  schema: ZodType<T>;
  value: T;
}): Promise<void> {
  const parsed = input.schema.safeParse(input.value);
  if (!parsed.success) {
    throw new OperationsFileError("Refusing to write invalid operations data.");
  }
  const filePath = await scopedPath(input.root, input.relativePath, true);
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  let handle: FileHandle | undefined;
  try {
    handle = await open(
      temporaryPath,
      noFollowFlag(constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY),
      FILE_MODE,
    );
    await handle.writeFile(`${JSON.stringify(parsed.data, null, 2)}\n`, "utf8");
    await handle.sync();
    await handle.close();
    handle = undefined;
    await rename(temporaryPath, filePath);
  } catch (error) {
    if (error instanceof OperationsFileError) throw error;
    throw new OperationsFileError(
      "Operations file could not be written safely.",
    );
  } finally {
    await handle?.close();
    await rm(temporaryPath, { force: true }).catch(() => undefined);
  }
}
