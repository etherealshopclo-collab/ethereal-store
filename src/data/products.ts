import heroEditorialImg from '../assets/images/ethereal_hero_editorial_1797064847735.jpg';
import woolOvercoatImg from '../assets/images/product_wool_overcoat_1797064847930.jpg';
import linenShirtImg from '../assets/images/product_linen_shirt_1797064848736.jpg';
import pleatedTrousersImg from '../assets/images/product_pleated_trousers_1797064850959.jpg';
import cashmereKnitImg from '../assets/images/product_cashmere_knit_1797064849778.jpg';

export type GarmentCategory = 'Outerwear' | 'Shirting' | 'Tailoring' | 'Knitwear';
export type GarmentSize = 'S' | 'M' | 'L' | 'XL';

export interface Product {
  id: string;
  name: string;
  category: GarmentCategory;
  fabric: string;
  price: number;
  statusNote: string;
  image: string;
  imageAlt: string;
  description: string;
  details: string[];
  sizes: GarmentSize[];
}

export const HERO_IMAGE = {
  src: heroEditorialImg,
  alt: 'Model wearing charcoal heavyweight wool overcoat and draped unbleached ivory linen shirt in a sunlit architectural gallery',
};

export const PRODUCTS: Product[] = [
  {
    id: 'atelier-wool-overcoat',
    name: 'Double-Breasted Atelier Overcoat',
    category: 'Outerwear',
    fabric: '100% Virgin Melton Wool',
    price: 680,
    statusNote: 'Limited Run',
    image: woolOvercoatImg,
    imageAlt: 'Structured charcoal heavyweight wool double-breasted overcoat on travertine pedestal',
    description:
      'Cut with a clean architectural shoulder and full Bemberg cupro lining. Woven in Biella from dense 620gsm virgin wool for structured drape and wind resistance.',
    details: [
      '620gsm Italian virgin wool melton',
      'Horn buttons with hand-finished buttonholes',
      'Interior chest welt pocket and deep flap pockets',
      'Dry clean only; store on wide-shoulder cedar hanger',
    ],
    sizes: ['S', 'M', 'L', 'XL'],
  },
  {
    id: 'belgian-linen-shirt',
    name: 'Relaxed Belgian Linen Shirt',
    category: 'Shirting',
    fabric: '100% Unbleached Flax',
    price: 215,
    statusNote: 'In Stock',
    image: linenShirtImg,
    imageAlt: 'Unbleached ivory heavyweight Belgian linen relaxed-fit button-down shirt on limestone',
    description:
      'Loosely tailored from enzyme-washed Belgian flax that softens with every wear. Finished with mother-of-pearl buttons and a softly curved hem.',
    details: [
      '210gsm long-staple Belgian flax linen',
      'Genuine trochus mother-of-pearl buttons',
      'Single chest patch pocket and French seams',
      'Cold gentle wash; line dry in shade',
    ],
    sizes: ['S', 'M', 'L', 'XL'],
  },
  {
    id: 'obsidian-pleated-trouser',
    name: 'Wide-Leg Pleated Wool Trouser',
    category: 'Tailoring',
    fabric: 'Tropical Barathea Wool',
    price: 340,
    statusNote: 'In Stock',
    image: pleatedTrousersImg,
    imageAlt: 'Tailored obsidian black wide-leg pleated wool trousers folded on travertine block',
    description:
      'High-waisted double-pleat silhouette engineered for effortless movement and sharp vertical drape from hip to hem.',
    details: [
      '310gsm high-twist breathable barathea wool',
      'Double front pleats with horn-buttoned rear welt pocket',
      'Extended waistband tab and cotton herringbone pocketing',
      'Dry clean recommended',
    ],
    sizes: ['S', 'M', 'L', 'XL'],
  },
  {
    id: 'slate-ribbed-cashmere',
    name: 'Ribbed Cashmere Crewneck',
    category: 'Knitwear',
    fabric: '4-Ply Inner Mongolian Cashmere',
    price: 420,
    statusNote: 'Limited Run',
    image: cashmereKnitImg,
    imageAlt: 'Slate gray ribbed cashmere crewneck sweater folded on neutral travertine stone',
    description:
      'Heavy-gauge English rib knit spun from four-ply Grade-A cashmere yarn for substantial loft, warmth, and long-term pill resistance.',
    details: [
      '100% Grade-A 4-ply combed cashmere',
      '5-gauge full-fashioned English rib structure',
      'Reinforced linked saddle shoulder and collar trim',
      'Hand wash cool with wool detergent; dry flat',
    ],
    sizes: ['S', 'M', 'L', 'XL'],
  },
];
