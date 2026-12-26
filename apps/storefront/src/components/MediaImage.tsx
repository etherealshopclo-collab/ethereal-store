import { useState, type ImgHTMLAttributes } from 'react';
import { ImageOff } from 'lucide-react';
import { resolveAssetUrl } from '../context/StoreContext';
import { optimizeCloudinaryDeliveryUrl } from '../utils/media';

export { optimizeCloudinaryDeliveryUrl };

export function SafeBannerImage({ src, onError, ...props }: ImgHTMLAttributes<HTMLImageElement>) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (!src || failedSrc === src) {
    return null;
  }

  return (
    <img
      {...props}
      src={src}
      onError={(e) => {
        setFailedSrc(src);
        onError?.(e);
      }}
    />
  );
}

interface MediaImageProps {
  src: string | null | undefined;
  alt: string;
  focalPoint?: string;
  objectFit?: 'cover' | 'contain';
  className?: string;
  fallbackLabel?: string;
  loading?: 'eager' | 'lazy';
  decoding?: 'async' | 'sync' | 'auto';
  fetchPriority?: 'high' | 'low' | 'auto';
  optimizeWidth?: number;
}

export function MediaImage({
  src,
  alt,
  focalPoint = 'center center',
  objectFit = 'cover',
  className = '',
  fallbackLabel,
  loading = 'lazy',
  decoding = 'async',
  fetchPriority,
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
      decoding={decoding}
      fetchPriority={fetchPriority}
      onError={() => setFailed(true)}
      style={{
        objectPosition: focalPoint,
        objectFit,
      }}
      className={className}
    />
  );
}
