import type { Env } from '../types.js';
import { sha256Hex } from './utils.js';

const encoder = new TextEncoder();

export interface B2Config {
  bucketName: string;
  bucketId: string;
  region: string;
  endpoint: string;
  keyId: string;
  applicationKey: string;
}

export function getB2Config(env: Env): B2Config | null {
  const bucketName = (env.B2_BUCKET_NAME || '').trim();
  const bucketId = (env.B2_BUCKET_ID || '').trim();
  const region = (env.B2_REGION || 'eu-central-003').trim();
  const endpoint = (env.B2_ENDPOINT || `https://s3.${region}.backblazeb2.com`).trim().replace(/\/$/, '');
  const keyId = (env.B2_KEY_ID || '').trim();
  const applicationKey = (env.B2_APPLICATION_KEY || '').trim();

  if (!bucketName || !region || !endpoint || !keyId || !applicationKey) {
    return null;
  }
  return { bucketName, bucketId, region, endpoint, keyId, applicationKey };
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeS3KeyPath(key: string): string {
  return key
    .split('/')
    .map((segment) => encodeRfc3986(segment))
    .join('/');
}

async function hmacSha256Raw(key: Uint8Array | string, data: string): Promise<Uint8Array> {
  const keyBytes = typeof key === 'string' ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes as unknown as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(data));
  return new Uint8Array(sig);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function signAwsSigV4Headers(params: {
  method: 'GET' | 'PUT' | 'DELETE' | 'HEAD';
  endpoint: string;
  region: string;
  keyId: string;
  applicationKey: string;
  canonicalUri: string;
  queryParams?: Record<string, string>;
  bodyBytes?: Uint8Array;
  extraHeaders?: Record<string, string>;
  now?: Date;
}): Promise<{ url: string; headers: Record<string, string>; authorization: string }> {
  const endpointUrl = new URL(params.endpoint);
  const host = endpointUrl.host;
  const now = params.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const payloadHash = await sha256Hex(params.bodyBytes ?? new Uint8Array(0));

  const queryEntries = Object.entries(params.queryParams ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const canonicalQueryString = queryEntries
    .map(([k, v]) => `${encodeRfc3986(k)}=${encodeRfc3986(v)}`)
    .join('&');

  const rawHeaders: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  for (const [k, v] of Object.entries(params.extraHeaders ?? {})) {
    rawHeaders[k.toLowerCase()] = v.trim();
  }

  const sortedHeaderKeys = Object.keys(rawHeaders).sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${rawHeaders[k]}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const canonicalRequest = [
    params.method,
    params.canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const canonicalRequestHash = await sha256Hex(canonicalRequest);
  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, canonicalRequestHash].join('\n');

  const kDate = await hmacSha256Raw(`AWS4${params.applicationKey}`, dateStamp);
  const kRegion = await hmacSha256Raw(kDate, params.region);
  const kService = await hmacSha256Raw(kRegion, 's3');
  const kSigning = await hmacSha256Raw(kService, 'aws4_request');
  const signature = toHex(await hmacSha256Raw(kSigning, stringToSign));

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.keyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {};
  for (const k of sortedHeaderKeys) {
    if (k !== 'host') outHeaders[k] = rawHeaders[k];
  }
  outHeaders.Authorization = authorization;

  const qs = canonicalQueryString ? `?${canonicalQueryString}` : '';
  return {
    url: `${endpointUrl.origin}${params.canonicalUri}${qs}`,
    headers: outHeaders,
    authorization,
  };
}

function extractXmlTagValues(xml: string, blockTag: string, fields: string[]): Array<Record<string, string>> {
  const results: Array<Record<string, string>> = [];
  const blockRegex = new RegExp(`<${blockTag}>([\\s\\S]*?)<\\/${blockTag}>`, 'g');
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xml)) !== null) {
    const inner = match[1];
    const row: Record<string, string> = {};
    for (const field of fields) {
      const fMatch = new RegExp(`<${field}>([\\s\\S]*?)<\\/${field}>`).exec(inner);
      if (fMatch) {
        row[field] = fMatch[1]
          .replace(/&amp;/g, '&')
          .replace(/&lt;/g, '<')
          .replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"');
      }
    }
    results.push(row);
  }
  return results;
}

export interface B2ObjectSummary {
  key: string;
  sizeBytes: number;
}

function assertPrivateStorageConfigured(env: Env): { mode: 'b2'; config: B2Config } | { mode: 'local' } {
  const b2 = getB2Config(env);
  if (b2) return { mode: 'b2', config: b2 };
  if (env.LOCAL_B2_STORE) return { mode: 'local' };
  throw new Error(
    'Backblaze B2 private storage credentials (B2_KEY_ID / B2_APPLICATION_KEY / B2_BUCKET_NAME) are required in this environment.'
  );
}

export async function putPrivateObject(
  env: Env,
  params: {
    key: string;
    body: Uint8Array | string;
    contentType: string;
    metadata?: Record<string, string>;
  }
): Promise<void> {
  const target = assertPrivateStorageConfigured(env);
  const bodyBytes = typeof params.body === 'string' ? encoder.encode(params.body) : params.body;

  if (target.mode === 'local') {
    await env.LOCAL_B2_STORE!.put(params.key, bodyBytes, params.contentType, params.metadata);
    return;
  }

  const cfg = target.config;
  const extraHeaders: Record<string, string> = {
    'content-type': params.contentType,
  };
  for (const [k, v] of Object.entries(params.metadata ?? {})) {
    extraHeaders[`x-amz-meta-${k.toLowerCase()}`] = v;
  }

  const signed = await signAwsSigV4Headers({
    method: 'PUT',
    endpoint: cfg.endpoint,
    region: cfg.region,
    keyId: cfg.keyId,
    applicationKey: cfg.applicationKey,
    canonicalUri: `/${encodeRfc3986(cfg.bucketName)}/${encodeS3KeyPath(params.key)}`,
    bodyBytes,
    extraHeaders,
  });

  const response = await fetch(signed.url, {
    method: 'PUT',
    headers: signed.headers,
    body: bodyBytes as unknown as BodyInit,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Backblaze B2 PutObject failed (${response.status}): ${errText.slice(0, 180)}`);
  }
}

export async function getPrivateObject(
  env: Env,
  key: string
): Promise<{ body: Uint8Array; contentType: string } | null> {
  const target = assertPrivateStorageConfigured(env);
  if (target.mode === 'local') {
    const item = await env.LOCAL_B2_STORE!.get(key);
    return item ? { body: item.body, contentType: item.contentType } : null;
  }

  const cfg = target.config;
  const signed = await signAwsSigV4Headers({
    method: 'GET',
    endpoint: cfg.endpoint,
    region: cfg.region,
    keyId: cfg.keyId,
    applicationKey: cfg.applicationKey,
    canonicalUri: `/${encodeRfc3986(cfg.bucketName)}/${encodeS3KeyPath(key)}`,
  });

  const response = await fetch(signed.url, {
    method: 'GET',
    headers: signed.headers,
  });

  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Backblaze B2 GetObject failed (${response.status}).`);
  }

  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    body: bytes,
    contentType: response.headers.get('content-type') || 'application/octet-stream',
  };
}

export async function listPrivateObjects(env: Env, prefix = ''): Promise<B2ObjectSummary[]> {
  const b2 = getB2Config(env);
  if (!b2) {
    if (env.LOCAL_B2_STORE) {
      return env.LOCAL_B2_STORE.list(prefix);
    }
    return [];
  }

  const queryParams: Record<string, string> = { 'list-type': '2' };
  if (prefix) queryParams.prefix = prefix;

  const signed = await signAwsSigV4Headers({
    method: 'GET',
    endpoint: b2.endpoint,
    region: b2.region,
    keyId: b2.keyId,
    applicationKey: b2.applicationKey,
    canonicalUri: `/${encodeRfc3986(b2.bucketName)}`,
    queryParams,
  });

  const response = await fetch(signed.url, {
    method: 'GET',
    headers: signed.headers,
  });
  if (!response.ok) {
    throw new Error(`Backblaze B2 ListObjectsV2 failed (${response.status}).`);
  }
  const xml = await response.text();
  const blocks = extractXmlTagValues(xml, 'Contents', ['Key', 'Size']);
  return blocks
    .filter((b) => Boolean(b.Key))
    .map((b) => ({
      key: b.Key,
      sizeBytes: Number(b.Size || 0),
    }));
}

/**
 * Deletes an object AND every historical version / delete marker from Backblaze B2 so
 * buckets configured with "Keep all versions" do not retain expired backups or 30-day payment proofs.
 */
export async function deletePrivateObjectAllVersions(env: Env, key: string): Promise<void> {
  const target = assertPrivateStorageConfigured(env);
  if (target.mode === 'local') {
    await env.LOCAL_B2_STORE!.delete(key);
    return;
  }

  const cfg = target.config;
  const listSigned = await signAwsSigV4Headers({
    method: 'GET',
    endpoint: cfg.endpoint,
    region: cfg.region,
    keyId: cfg.keyId,
    applicationKey: cfg.applicationKey,
    canonicalUri: `/${encodeRfc3986(cfg.bucketName)}`,
    queryParams: {
      prefix: key,
      versions: '',
    },
  });

  const listRes = await fetch(listSigned.url, {
    method: 'GET',
    headers: listSigned.headers,
  });

  if (listRes.ok) {
    const xml = await listRes.text();
    const versionEntries = [
      ...extractXmlTagValues(xml, 'Version', ['Key', 'VersionId']),
      ...extractXmlTagValues(xml, 'DeleteMarker', ['Key', 'VersionId']),
    ].filter((entry) => entry.Key === key && Boolean(entry.VersionId));

    if (versionEntries.length > 0) {
      for (const entry of versionEntries) {
        const delSigned = await signAwsSigV4Headers({
          method: 'DELETE',
          endpoint: cfg.endpoint,
          region: cfg.region,
          keyId: cfg.keyId,
          applicationKey: cfg.applicationKey,
          canonicalUri: `/${encodeRfc3986(cfg.bucketName)}/${encodeS3KeyPath(key)}`,
          queryParams: { versionId: entry.VersionId },
        });
        await fetch(delSigned.url, { method: 'DELETE', headers: delSigned.headers });
      }
      return;
    }
  }

  // Fallback standard DELETE when versioning listing returns empty
  const delSigned = await signAwsSigV4Headers({
    method: 'DELETE',
    endpoint: cfg.endpoint,
    region: cfg.region,
    keyId: cfg.keyId,
    applicationKey: cfg.applicationKey,
    canonicalUri: `/${encodeRfc3986(cfg.bucketName)}/${encodeS3KeyPath(key)}`,
  });
  await fetch(delSigned.url, { method: 'DELETE', headers: delSigned.headers });
}
