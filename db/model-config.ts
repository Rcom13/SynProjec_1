import { and, desc, eq, sql } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { getDb } from "./index";
import { modelConfigs, savedModelConnections } from "./schema";

const encoder = new TextEncoder();
const sqliteDialect = new SQLiteAsyncDialect();

function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function encryptionKey() {
  const secret = process.env.FRAME_KEY_ENCRYPTION_SECRET;
  if (!secret) throw new Error("FRAME_KEY_ENCRYPTION_SECRET is not configured");
  const material = base64ToBytes(secret);
  if (material.byteLength !== 32)
    throw new Error("FRAME_KEY_ENCRYPTION_SECRET must decode to 32 bytes");
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

async function encryptApiKey(userId: string, apiKey: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(userId) },
    await encryptionKey(),
    encoder.encode(apiKey),
  );
  return {
    encryptedApiKey: bytesToBase64(new Uint8Array(cipher)),
    keyIv: bytesToBase64(iv),
  };
}

async function decryptApiKey(
  userId: string,
  encryptedApiKey: string,
  keyIv: string,
) {
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64ToBytes(keyIv),
      additionalData: encoder.encode(userId),
    },
    await encryptionKey(),
    base64ToBytes(encryptedApiKey),
  );
  return new TextDecoder().decode(plain);
}

export async function getStoredModelConfig(userId: string) {
  const row = await getDb()
    .select()
    .from(modelConfigs)
    .where(eq(modelConfigs.userId, userId))
    .get();
  if (!row) return null;
  return {
    providerId: row.providerId,
    apiBaseUrl: row.apiBaseUrl,
    model: row.modelId,
    apiKey: await decryptApiKey(userId, row.encryptedApiKey, row.keyIv),
    updatedAt: row.updatedAt,
  };
}

type Connection = { providerId: string; apiBaseUrl: string };
type SaveConnection = Connection & { model?: string; apiKey?: string };

function connectionMatches(
  table: typeof modelConfigs | typeof savedModelConnections,
  userId: string,
  connection: Connection,
) {
  return and(
    eq(table.userId, userId),
    eq(table.providerId, connection.providerId),
    eq(table.apiBaseUrl, connection.apiBaseUrl),
  );
}

function summaryColumns(
  table: typeof modelConfigs | typeof savedModelConnections,
) {
  return {
    providerId: table.providerId,
    apiBaseUrl: table.apiBaseUrl,
    model: table.modelId,
    updatedAt: table.updatedAt,
  };
}

export async function getModelConnectionState(userId: string) {
  const db = getDb();
  const [[active], saved] = await db.batch([
    db
      .select(summaryColumns(modelConfigs))
      .from(modelConfigs)
      .where(eq(modelConfigs.userId, userId))
      .limit(1),
    db
      .select(summaryColumns(savedModelConnections))
      .from(savedModelConnections)
      .where(eq(savedModelConnections.userId, userId))
      .orderBy(desc(savedModelConnections.updatedAt)),
  ]);
  const config = active ? { ...active, hasApiKey: true } : null;
  const connections = saved.map((connection) => ({
    ...connection,
    hasApiKey: true,
  }));
  if (config) connections.unshift(config);
  return { config, connections };
}

export async function getSavedConnectionKey(
  userId: string,
  connection: Connection,
) {
  const db = getDb();
  const [[active], [saved]] = await db.batch([
    db
      .select({
        encryptedApiKey: modelConfigs.encryptedApiKey,
        keyIv: modelConfigs.keyIv,
      })
      .from(modelConfigs)
      .where(connectionMatches(modelConfigs, userId, connection))
      .limit(1),
    db
      .select({
        encryptedApiKey: savedModelConnections.encryptedApiKey,
        keyIv: savedModelConnections.keyIv,
      })
      .from(savedModelConnections)
      .where(connectionMatches(savedModelConnections, userId, connection))
      .limit(1),
  ]);
  const row = active ?? saved;
  return row ? decryptApiKey(userId, row.encryptedApiKey, row.keyIv) : null;
}

export async function useModelConnection(
  userId: string,
  input: SaveConnection,
) {
  const db = getDb();
  const existing = connectionMatches(savedModelConnections, userId, input)!;
  const encrypted = input.apiKey
    ? await encryptApiKey(userId, input.apiKey)
    : null;
  const now = Date.now();
  const source = encrypted
    ? sql`VALUES (${userId}, ${input.providerId}, ${input.apiBaseUrl}, ${input.model}, ${encrypted.encryptedApiKey}, ${encrypted.keyIv},
        COALESCE((SELECT created_at FROM ${savedModelConnections} WHERE ${existing}), ${now}), ${now})`
    : sql`SELECT user_id, provider_id, api_base_url, COALESCE(${input.model ?? null}, model_id), encrypted_api_key, key_iv, created_at, ${now}
        FROM ${savedModelConnections} WHERE ${existing}`;

  // Move the active row into saved connections first, then promote the requested row.
  // D1 commits the batch atomically, including when two tabs switch at the same time.
  const statements = [
    sql`INSERT INTO ${savedModelConnections} (user_id, provider_id, api_base_url, model_id, encrypted_api_key, key_iv, created_at, updated_at)
      SELECT user_id, provider_id, api_base_url, model_id, encrypted_api_key, key_iv, created_at, updated_at FROM ${modelConfigs} WHERE user_id = ${userId}
      ON CONFLICT(user_id, provider_id, api_base_url) DO UPDATE SET
        model_id = excluded.model_id, encrypted_api_key = excluded.encrypted_api_key, key_iv = excluded.key_iv,
        created_at = excluded.created_at, updated_at = excluded.updated_at`,
    sql`INSERT INTO ${modelConfigs} (user_id, provider_id, api_base_url, model_id, encrypted_api_key, key_iv, created_at, updated_at)
      ${source}
      ON CONFLICT(user_id) DO UPDATE SET
        provider_id = excluded.provider_id, api_base_url = excluded.api_base_url, model_id = excluded.model_id,
        encrypted_api_key = excluded.encrypted_api_key, key_iv = excluded.key_iv,
        created_at = excluded.created_at, updated_at = excluded.updated_at
      RETURNING user_id`,
    sql`DELETE FROM ${savedModelConnections} WHERE user_id = ${userId}
      AND (provider_id, api_base_url) = (SELECT provider_id, api_base_url FROM ${modelConfigs} WHERE user_id = ${userId})`,
  ];
  const [, promoted] = await db.$client.batch<{ results: { user_id: string }[] }>(
    statements.map((statement) => {
      const compiled = sqliteDialect.sqlToQuery(statement);
      return db.$client.prepare(compiled.sql).bind(...compiled.params);
    }),
  );
  return promoted.results.length ? getModelConnectionState(userId) : null;
}

export async function deleteStoredModelConfig(userId: string) {
  await getDb()
    .delete(modelConfigs)
    .where(eq(modelConfigs.userId, userId))
    .run();
}
