import { useState } from 'react';
import { Shirt } from 'lucide-react';

interface ResilientImageProps {
  src: string;
  alt: string;
  title: string;
  className?: string;
}

export function ResilientImage({ src, alt, title, className = '' }: ResilientImageProps) {
  const [hasError, setHasError] = useState(false);

  if (hasError) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-[#ECEBE7] via-[#E4E3DD] to-[#D8D6CF] text-[#52525B] p-6 text-center ${className}`}
      >
        <Shirt className="w-7 h-7 stroke-[1.5]" aria-hidden="true" />
        <span className="text-xs font-medium tracking-wide text-[#3F3F46] max-w-[18ch]">
          {title}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setHasError(true)}
      className={className}
    />
  );
}
