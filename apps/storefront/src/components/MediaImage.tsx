import { useState } from 'react';
import { ImageOff } from 'lucide-react';

interface MediaImageProps {
  src: string | null | undefined;
  alt: string;
  focalPoint?: string;
  objectFit?: 'cover' | 'contain';
  className?: string;
  fallbackLabel?: string;
}

export function MediaImage({
  src,
  alt,
  focalPoint = 'center center',
  objectFit = 'cover',
  className = '',
  fallbackLabel,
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

  return (
    <img
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      style={{
        objectPosition: focalPoint,
        objectFit,
      }}
      className={className}
    />
  );
}
