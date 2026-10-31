import { createDecipheriv, pbkdf2Sync } from "node:crypto";
import { platform } from "node:os";
import { runCommand } from "@/lib/process";

const ENCRYPTED_PREFIX = "cursor-safe-storage:";
const ENCRYPTED_V1_PREFIX = `${ENCRYPTED_PREFIX}v1:`;

type CursorStoredTokens = {
  accessToken: string;
  refreshToken?: string;
};

function decryptToken(token: string, key: Buffer): string {
  if (!token.startsWith(ENCRYPTED_V1_PREFIX)) return token;

  try {
    const encrypted = Buffer.from(token.slice(ENCRYPTED_V1_PREFIX.length), "base64");
    if (
      encrypted.subarray(0, 3).toString() !== "v10" ||
      encrypted.length <= 3 ||
      (encrypted.length - 3) % 16 !== 0
    ) {
      throw new Error("Invalid Safe Storage payload");
    }
    const decipher = createDecipheriv("aes-128-cbc", key, Buffer.alloc(16, 0x20));
    const decrypted = Buffer.concat([
      decipher.update(encrypted.subarray(3)),
      decipher.final(),
    ]).toString("utf8");
    if (!decrypted) throw new Error("Empty Safe Storage token");
    return decrypted;
  } catch {
    throw new Error(
      "Could not decrypt Cursor IDE credentials using 'Cursor Safe Storage' in macOS Keychain.",
    );
  }
}

/** Decode Cursor's database storage format before using its session with the API. */
export async function decodeCursorStoredTokens(
  tokens: CursorStoredTokens,
): Promise<CursorStoredTokens> {
  const stored = [tokens.accessToken, tokens.refreshToken ?? ""];
  if (!stored.some((token) => token.startsWith(ENCRYPTED_PREFIX))) return tokens;
  if (stored.some((token) =>
    token.startsWith(ENCRYPTED_PREFIX) && !token.startsWith(ENCRYPTED_V1_PREFIX),
  )) {
    throw new Error("Cursor uses an unsupported encrypted token format.");
  }
  if (platform() !== "darwin") {
    throw new Error("Encrypted Cursor IDE credentials currently require macOS Keychain.");
  }

  const result = await runCommand(
    "/usr/bin/security",
    ["find-generic-password", "-s", "Cursor Safe Storage", "-w"],
    { timeoutMs: 30_000 },
  );
  const password = result.stdout.replace(/\r?\n$/, "");
  if (result.code !== 0 || !password) {
    throw new Error(
      "Cursor IDE tokens are encrypted. Allow macOS Keychain access to 'Cursor Safe Storage', then refresh Work (Cursor).",
    );
  }

  // Chromium's macOS v10 format uses PBKDF2-SHA1 with 1003 rounds and a space-filled IV.
  const key = pbkdf2Sync(password, "saltysalt", 1003, 16, "sha1");
  return {
    accessToken: decryptToken(tokens.accessToken, key),
    refreshToken: tokens.refreshToken ? decryptToken(tokens.refreshToken, key) : undefined,
  };
}
