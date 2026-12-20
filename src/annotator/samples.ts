import type { Provenance } from '../core/schema';

// Public-domain samples bundled with the annotator (all from Project Gutenberg, US public domain)
export const SAMPLES: { file: string; label: string; kind: 'pdf' | 'image'; pages?: string[]; provenance: Provenance }[] = [
  {
    file: 'samples/handbook-1918-p20.jpg',
    pages: ['samples/handbook-1918-p20.jpg', 'samples/handbook-1918-p21.jpg'],
    label: '1918 handbook, two scanned pages',
    kind: 'image',
    provenance: {
      title: 'Handbook of Wool Knitting and Crochet',
      date: '1918',
      creator: 'Anonymous',
      source: 'Project Gutenberg eBook #26113 (page images)',
      sourceUrl: 'https://www.gutenberg.org/ebooks/26113',
      rights: 'public-domain',
      rightsNote: 'Published 1918; public domain in the United States',
      language: 'en',
      craft: 'knit',
    },
  },
  {
    file: 'samples/aran-reset.pdf',
    label: 'Aran set, a leaflet reset as a PDF',
    kind: 'pdf',
    provenance: {
      title: 'Aran',
      creator: 'American Thread Company',
      source: 'Text from "Knitted and Crocheted Boutique", Project Gutenberg eBook #62882, reset as a test PDF',
      sourceUrl: 'https://www.gutenberg.org/ebooks/62882',
      rights: 'public-domain',
      rightsNote: 'Public domain in the United States (Project Gutenberg)',
      language: 'en',
      craft: 'knit',
    },
  },
  {
    file: 'samples/ripple-afghan.pdf',
    label: 'Ripple afghan, rows run together',
    kind: 'pdf',
    provenance: {
      title: 'Ripple Afghan with Matching Pillow No. 4612',
      creator: 'Bear Brand and Fleisher Yarns',
      source: 'Text from "Your All-time Favorite Afghans", Project Gutenberg eBook #62482, reset as a test PDF',
      sourceUrl: 'https://www.gutenberg.org/ebooks/62482',
      rights: 'public-domain',
      rightsNote: 'Public domain in the United States (Project Gutenberg)',
      language: 'en',
      craft: 'crochet',
    },
  },
];
