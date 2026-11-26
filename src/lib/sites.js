// Single source of truth for the publishable websites.
// `key` must match the backend Blog schema's targetWebsites enum exactly.
// `label` is only for display.
export const SITES = [
  { key: 'kyamme', label: 'Kyamme', url: 'https://kyamme.com' },
  { key: 'modesofhire', label: 'Manhours On Hire', url: 'https://manhoursonhire.com' },
  { key: 'tasked', label: 'Tasked', url: 'https://www.tasked.in' },
  { key: 'founderscounsel', label: 'Founders Counsel', url: 'https://founderscounsel.co' },
  { key: 'curatedforfounders', label: 'Curated for founders', url: 'https://curatedforfounders.in' },
];

const BY_KEY = Object.fromEntries(SITES.map((s) => [s.key, s]));

// Older records or inputs may hold a display name ("Manhours On Hire") or
// a differently-cased key; map anything recognisable to the backend key.
const ALIASES = {
  ...Object.fromEntries(SITES.map((s) => [s.label.toLowerCase().replace(/\s+/g, ''), s.key])),
  manhoursonhire: 'modesofhire',
};

export const toSiteKey = (value) => {
  const v = String(value || '').toLowerCase().replace(/\s+/g, '');
  return BY_KEY[v] ? v : ALIASES[v] || null;
};

export const toSiteKeys = (values = []) => [...new Set(values.map(toSiteKey).filter(Boolean))];

export const siteLabel = (value) => BY_KEY[toSiteKey(value)]?.label || value;

export const siteUrl = (value) => BY_KEY[toSiteKey(value)]?.url || null;
