/** Image URL filtering shared by all sources (SPEC 5.9). URLs only — never download. */
import type { ItemImage } from '@txt-hub/shared';

export interface ImageRules {
  maxPerItem: number;
  minSizePx: number;
}

export const DEFAULT_IMAGE_RULES: ImageRules = { maxPerItem: 4, minSizePx: 100 };

const NON_CONTENT = /logo|icon|avatar|emoji/i;

/** Applies SPEC 5.9: https only, drop small / non-content images, dedupe, cap the count. */
export function filterImages(images: ItemImage[], rules: ImageRules = DEFAULT_IMAGE_RULES): ItemImage[] {
  const seen = new Set<string>();
  const out: ItemImage[] = [];
  for (const img of images) {
    let url: URL;
    try {
      url = new URL(img.url);
    } catch {
      continue;
    }
    if (url.protocol !== 'https:') continue;
    if (NON_CONTENT.test(url.pathname)) continue;
    if (img.width !== undefined && img.width < rules.minSizePx) continue;
    if (img.height !== undefined && img.height < rules.minSizePx) continue;
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    out.push({ ...img, url: url.href });
    if (out.length >= rules.maxPerItem) break;
  }
  return out;
}
