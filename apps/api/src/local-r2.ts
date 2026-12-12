import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

interface MetaRecord {
  httpMetadata?: R2HTTPMetadata;
  customMetadata?: Record<string, string>;
  uploaded: string;
  size: number;
  etag: string;
}

export function createLocalR2Bucket(baseDir: string): R2Bucket {
  const resolvedBase = path.resolve(baseDir);
  fs.mkdirSync(resolvedBase, { recursive: true });

  const resolveKeyPath = (key: string): string => {
    const cleanKey = key.replace(/^\/+/, '');
    if (!cleanKey || cleanKey.includes('..')) {
      throw new Error('Invalid R2 object key');
    }
    const target = path.resolve(resolvedBase, cleanKey);
    if (!target.startsWith(resolvedBase + path.sep)) {
      throw new Error('Path traversal rejected in R2 key');
    }
    return target;
  };

  const bucket = {
    async put(
      key: string,
      value: ReadableStream | ArrayBuffer | ArrayBufferView | string | Blob | null,
      options?: R2PutOptions
    ): Promise<R2Object | null> {
      const target = resolveKeyPath(key);
      fs.mkdirSync(path.dirname(target), { recursive: true });

      let buffer: Buffer;
      if (value === null) {
        buffer = Buffer.alloc(0);
      } else if (typeof value === 'string') {
        buffer = Buffer.from(value, 'utf-8');
      } else if (value instanceof ArrayBuffer) {
        buffer = Buffer.from(value);
      } else if (ArrayBuffer.isView(value)) {
        buffer = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      } else if (typeof Blob !== 'undefined' && value instanceof Blob) {
        buffer = Buffer.from(await value.arrayBuffer());
      } else {
        const reader = (value as ReadableStream<Uint8Array>).getReader();
        const chunks: Uint8Array[] = [];
        while (true) {
          const { done, value: chunk } = await reader.read();
          if (done) break;
          if (chunk) chunks.push(chunk);
        }
        buffer = Buffer.concat(chunks);
      }

      fs.writeFileSync(target, buffer);
      const etag = crypto.createHash('md5').update(buffer).digest('hex');
      const meta: MetaRecord = {
        httpMetadata: options?.httpMetadata as R2HTTPMetadata | undefined,
        customMetadata: options?.customMetadata,
        uploaded: new Date().toISOString(),
        size: buffer.byteLength,
        etag,
      };
      fs.writeFileSync(`${target}.meta.json`, JSON.stringify(meta), 'utf-8');

      return {
        key,
        version: etag,
        size: buffer.byteLength,
        etag,
        httpEtag: `"${etag}"`,
        uploaded: new Date(meta.uploaded),
        httpMetadata: meta.httpMetadata ?? {},
        customMetadata: meta.customMetadata ?? {},
        checksums: { toJSON: () => ({}) } as R2Checksums,
        storageClass: 'Standard',
        writeHttpMetadata() {},
      } as unknown as R2Object;
    },

    async get(key: string): Promise<R2ObjectBody | null> {
      const target = resolveKeyPath(key);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return null;
      const buf = fs.readFileSync(target);
      const metaPath = `${target}.meta.json`;
      let meta: MetaRecord = {
        uploaded: new Date().toISOString(),
        size: buf.byteLength,
        etag: crypto.createHash('md5').update(buf).digest('hex'),
      };
      if (fs.existsSync(metaPath)) {
        meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as MetaRecord;
      }

      const arrayBuf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      return {
        key,
        version: meta.etag,
        size: buf.byteLength,
        etag: meta.etag,
        httpEtag: `"${meta.etag}"`,
        uploaded: new Date(meta.uploaded),
        httpMetadata: meta.httpMetadata ?? {},
        customMetadata: meta.customMetadata ?? {},
        checksums: { toJSON: () => ({}) } as R2Checksums,
        storageClass: 'Standard',
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(arrayBuf));
            controller.close();
          },
        }),
        bodyUsed: false,
        async arrayBuffer() {
          return arrayBuf;
        },
        async bytes() {
          return new Uint8Array(arrayBuf);
        },
        async text() {
          return buf.toString('utf-8');
        },
        async json<T = unknown>() {
          return JSON.parse(buf.toString('utf-8')) as T;
        },
        async blob() {
          return new Blob([arrayBuf]);
        },
        writeHttpMetadata(headers: Headers) {
          if (meta.httpMetadata?.contentType) {
            headers.set('content-type', meta.httpMetadata.contentType);
          }
          if (meta.httpMetadata?.cacheControl) {
            headers.set('cache-control', meta.httpMetadata.cacheControl);
          }
        },
      } as unknown as R2ObjectBody;
    },

    async head(key: string): Promise<R2Object | null> {
      const target = resolveKeyPath(key);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) return null;
      const stat = fs.statSync(target);
      return {
        key,
        size: stat.size,
        uploaded: stat.mtime,
      } as unknown as R2Object;
    },

    async delete(keys: string | string[]): Promise<void> {
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        const target = resolveKeyPath(k);
        if (fs.existsSync(target)) fs.unlinkSync(target);
        if (fs.existsSync(`${target}.meta.json`)) fs.unlinkSync(`${target}.meta.json`);
      }
    },

    async list(options?: R2ListOptions): Promise<R2Objects> {
      const prefix = options?.prefix ?? '';
      const objects: R2Object[] = [];
      const walk = (dir: string) => {
        if (!fs.existsSync(dir)) return;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full);
          } else if (!entry.name.endsWith('.meta.json')) {
            const rel = path.relative(resolvedBase, full).replace(/\\/g, '/');
            if (!prefix || rel.startsWith(prefix)) {
              const stat = fs.statSync(full);
              objects.push({
                key: rel,
                size: stat.size,
                uploaded: stat.mtime,
                etag: '',
                httpEtag: '',
                version: '',
                httpMetadata: {},
                customMetadata: {},
                checksums: { toJSON: () => ({}) } as R2Checksums,
                storageClass: 'Standard',
                writeHttpMetadata() {},
              } as unknown as R2Object);
            }
          }
        }
      };
      walk(resolvedBase);
      return {
        objects,
        truncated: false,
        delimitedPrefixes: [],
      } as unknown as R2Objects;
    },
  };

  return bucket as unknown as R2Bucket;
}
