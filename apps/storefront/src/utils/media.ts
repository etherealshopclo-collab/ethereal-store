const HERO_LOGO_PRELOAD_KEY = 'ethereal_hero_logo_preload_v1';

export { HERO_LOGO_PRELOAD_KEY };

function isSvgUrl(url: string): boolean {
  const withoutQuery = url.split(/[?#]/, 1)[0] || '';
  return /\.svg$/i.test(withoutQuery);
}

export function optimizeCloudinaryDeliveryUrl(
  url: string | null | undefined,
  width?: number
): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || isSvgUrl(trimmed)) {
    return trimmed;
  }
  if (!trimmed.includes('res.cloudinary.com/') || !trimmed.includes('/image/upload/')) {
    return trimmed;
  }

  const marker = '/image/upload/';
  const idx = trimmed.indexOf(marker);
  if (idx === -1) return trimmed;

  const prefix = trimmed.slice(0, idx + marker.length);
  const rest = trimmed.slice(idx + marker.length);
  const slashIdx = rest.indexOf('/');
  const firstSegment = slashIdx === -1 ? '' : rest.slice(0, slashIdx);
  const remainder = slashIdx === -1 ? rest : rest.slice(slashIdx + 1);

  const hasValidWidth = typeof width === 'number' && Number.isFinite(width) && width > 0;
  const targetWidth = hasValidWidth ? Math.round(width) : 0;

  // Treat the first segment as an existing Cloudinary transformation block only if it matches transform tokens
  const isTransformSegment =
    firstSegment.length > 0 &&
    !/^v\d+$/.test(firstSegment) &&
    /^[a-z]{1,3}_[^,/]+(?:,[a-z]{1,3}_[^,/]+)*$/i.test(firstSegment);

  if (isTransformSegment) {
    const tokens = firstSegment.split(',').map((t) => t.trim()).filter(Boolean);
    const hasWidth = tokens.some((t) => /^w_/i.test(t));
    const hasCrop = tokens.some((t) => /^c_/i.test(t));
    const hasAutoQuality = tokens.some((t) => /^q_auto/i.test(t));
    const hasAutoFormat = tokens.some((t) => /^f_auto/i.test(t));

    // Preserve URLs that already have an explicit width directive
    if (hasWidth) {
      return trimmed;
    }

    const additions: string[] = [];
    if (!hasAutoFormat) additions.push('f_auto');
    if (!hasAutoQuality) additions.push('q_auto');
    if (hasValidWidth) {
      if (!hasCrop) {
        additions.push(`w_${targetWidth}`, 'c_limit', 'dpr_auto');
      } else {
        additions.push(`w_${targetWidth}`, 'dpr_auto');
      }
    }

    if (additions.length === 0) {
      return trimmed;
    }
    return `${prefix}${[...tokens, ...additions].join(',')}/${remainder}`;
  }

  const transforms = ['f_auto', 'q_auto'];
  if (hasValidWidth) {
    transforms.push(`w_${targetWidth}`, 'c_limit', 'dpr_auto');
  }
  return `${prefix}${transforms.join(',')}/${rest}`;
}
