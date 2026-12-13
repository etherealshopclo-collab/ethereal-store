import { useState } from 'react';
import { ImageOff } from 'lucide-react';
import { resolveAssetUrl } from '../context/StoreContext';

interface MediaImageProps {
  src: string | null | undefined;
  alt: string;
  focalPoint?: string;
  objectFit?: 'cover' | 'contain';
  className?: string;
  fallbackLabel?: string;
  loading?: 'eager' | 'lazy';
  optimizeWidth?: number;
}

export function optimizeCloudinaryDeliveryUrl(url: string, width?: number): string {
  if (!url || !url.includes('res.cloudinary.com/') || !url.includes('/image/upload/')) {
    return url;
  }
  const marker = '/image/upload/';
  const idx = url.indexOf(marker);
  if (idx === -1) return url;
  const prefix = url.slice(0, idx + marker.length);
  const rest = url.slice(idx + marker.length);
  if (/^(f_auto|q_auto|c_|w_)/.test(rest)) {
    return url;
  }
  const transforms = ['f_auto', 'q_auto'];
  if (width && Number.isFinite(width) && width > 0) {
    transforms.push(`w_${Math.round(width)}`, 'c_limit');
  }
  return `${prefix}${transforms.join(',')}/${rest}`;
}

export function MediaImage({
  src,
  alt,
  focalPoint = 'center center',
  objectFit = 'cover',
  className = '',
  fallbackLabel,
  loading = 'lazy',
  optimizeWidth,
}: MediaImageProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-2 bg-[#141417] text-[#71717A] p-4 text-center ${className}`}
      >
        <ImageOff className="w-6 h-6 stroke-[1.5]" aria-hidden="true" />
        {fallbackLabel && <span className="text-xs tracking-wide">{fallbackLabel}</span>}
      </div>
    );
  }

  const resolvedSrc = optimizeCloudinaryDeliveryUrl(resolveAssetUrl(src), optimizeWidth);

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      onError={() => setFailed(true)}
      style={{
        objectPosition: focalPoint,
        objectFit,
      }}
      className={className}
    />
  );
}
