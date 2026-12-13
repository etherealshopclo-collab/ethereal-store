import type { Env } from '../types.js';

const encoder = new TextEncoder();

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
}

export function getCloudinaryConfig(env: Env): CloudinaryConfig | null {
  const cloudName = (env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

export async function signCloudinaryParams(
  params: Record<string, string | number | boolean>,
  apiSecret: string
): Promise<string> {
  const sortedPairs = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${String(value)}`);

  const toSign = `${sortedPairs.join('&')}${apiSecret}`;
  const digest = await crypto.subtle.digest('SHA-1', encoder.encode(toSign));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function optimizeCloudinaryUrl(url: string, width?: number): string {
  if (!url || !url.includes('res.cloudinary.com/') || !url.includes('/image/upload/')) {
    return url;
  }
  const marker = '/image/upload/';
  const idx = url.indexOf(marker);
  if (idx === -1) return url;
  const prefix = url.slice(0, idx + marker.length);
  const rest = url.slice(idx + marker.length);
  // Avoid double-transforming URLs that already contain f_auto or q_auto
  if (/^(f_auto|q_auto|c_|w_)/.test(rest)) {
    return url;
  }
  const transforms = ['f_auto', 'q_auto'];
  if (width && Number.isFinite(width) && width > 0) {
    transforms.push(`w_${Math.round(width)}`, 'c_limit');
  }
  return `${prefix}${transforms.join(',')}/${rest}`;
}

export interface CloudinaryUploadResult {
  publicId: string;
  secureUrl: string;
  bytes: number;
  width: number;
  height: number;
}

export async function uploadImageToCloudinary(
  config: CloudinaryConfig,
  params: {
    bytes: Uint8Array;
    mimeType: string;
    publicId: string;
    folder?: string;
    overwrite?: boolean;
  }
): Promise<CloudinaryUploadResult> {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = params.folder || 'ethereal/media';
  const signPayload: Record<string, string | number | boolean> = {
    folder,
    overwrite: params.overwrite !== false ? 'true' : 'false',
    public_id: params.publicId,
    timestamp,
  };
  const signature = await signCloudinaryParams(signPayload, config.apiSecret);

  const blob = new Blob([new Uint8Array(params.bytes)], { type: params.mimeType });
  const form = new FormData();
  form.append('file', blob, `${params.publicId}.${params.mimeType === 'image/png' ? 'png' : params.mimeType === 'image/webp' ? 'webp' : params.mimeType === 'image/svg+xml' ? 'svg' : 'jpg'}`);
  form.append('api_key', config.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('folder', folder);
  form.append('public_id', params.publicId);
  form.append('overwrite', params.overwrite !== false ? 'true' : 'false');
  form.append('signature', signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/upload`,
    {
      method: 'POST',
      body: form,
    }
  );

  const data = (await response.json().catch(() => ({}))) as {
    public_id?: string;
    secure_url?: string;
    bytes?: number;
    width?: number;
    height?: number;
    error?: { message?: string };
  };

  if (!response.ok || !data.secure_url || !data.public_id) {
    throw new Error(data.error?.message || `Cloudinary upload failed (${response.status}).`);
  }

  return {
    publicId: data.public_id,
    secureUrl: optimizeCloudinaryUrl(data.secure_url),
    bytes: Number(data.bytes ?? params.bytes.byteLength),
    width: Number(data.width ?? 0),
    height: Number(data.height ?? 0),
  };
}

export async function deleteImageFromCloudinary(
  config: CloudinaryConfig,
  publicId: string
): Promise<boolean> {
  if (!publicId) return false;
  const timestamp = Math.floor(Date.now() / 1000);
  const signature = await signCloudinaryParams(
    {
      invalidate: 'true',
      public_id: publicId,
      timestamp,
    },
    config.apiSecret
  );

  const form = new FormData();
  form.append('public_id', publicId);
  form.append('invalidate', 'true');
  form.append('timestamp', String(timestamp));
  form.append('api_key', config.apiKey);
  form.append('signature', signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/image/destroy`,
    {
      method: 'POST',
      body: form,
    }
  );
  if (!response.ok) return false;
  const data = (await response.json().catch(() => ({}))) as { result?: string };
  return data.result === 'ok' || data.result === 'not found';
}
