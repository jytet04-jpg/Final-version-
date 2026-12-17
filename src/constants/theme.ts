import { NoteType } from '../types/models';

export const ACCENT_SWATCHES = [
  { hex: '#7C4DFF', name: 'Deep Violet' },
  { hex: '#3F51B5', name: 'Indigo Blue' },
  { hex: '#009688', name: 'Teal Craft' },
  { hex: '#E91E63', name: 'Rose Art' },
  { hex: '#FF9800', name: 'Amber Gold' },
  { hex: '#4CAF50', name: 'Emerald Forest' },
  { hex: '#607D8B', name: 'Slate Stone' },
] as const;

export const NOTE_COLORS_LIGHT = [
  { hex: '#FFFFFF', name: 'Default White' },
  { hex: '#EDE7F6', name: 'Lavender' },
  { hex: '#E3F2FD', name: 'Soft Blue' },
  { hex: '#E8F5E9', name: 'Soft Mint' },
  { hex: '#FFF3E0', name: 'Soft Peach' },
  { hex: '#FCE4EC', name: 'Soft Rose' },
  { hex: '#FFFDE7', name: 'Soft Lemon' },
  { hex: '#F3E5F5', name: 'Soft Violet' },
  { hex: '#E0F2F1', name: 'Teal Tint' },
  { hex: '#EFEBE9', name: 'Warm Sand' },
] as const;

export const NOTE_COLORS_DARK = [
  { hex: '#1E1E2E', name: 'Dark Base' },
  { hex: '#2A2050', name: 'Deep Purple' },
  { hex: '#1E2D4A', name: 'Deep Blue' },
  { hex: '#1E3A2B', name: 'Deep Forest' },
  { hex: '#422E1A', name: 'Deep Amber' },
  { hex: '#4A1E2B', name: 'Deep Wine' },
  { hex: '#3E3D1E', name: 'Deep Olive' },
  { hex: '#331E4A', name: 'Deep Violet' },
  { hex: '#1E3838', name: 'Deep Teal' },
  { hex: '#2D2A26', name: 'Warm Espresso' },
] as const;

export const NOTEBOOK_COLORS = [
  '#7C4DFF',
  '#FF5722',
  '#00B0FF',
  '#4CAF50',
  '#E91E63',
  '#FF9800',
  '#009688',
  '#3F51B5',
  '#9C27B0',
  '#00BCD4',
  '#8BC34A',
  '#F44336',
  '#FFC107',
  '#795548',
] as const;

export const TAG_COLORS = [
  '#FFB74D',
  '#E91E63',
  '#00C853',
  '#9C27B0',
  '#00B0FF',
  '#7C4DFF',
  '#009688',
] as const;

export const AVAILABLE_FONTS = [
  'Raleway',
  'Roboto',
  'Ruda',
  'Ubuntu',
  'Zilla Slab',
  'Sans-serif',
  'Serif',
  'Monospace',
] as const;

export function getCssFontFamily(fontName?: string | null): string {
  switch ((fontName || '').toLowerCase()) {
    case 'serif':
      return "'Source Serif 4', Georgia, serif";
    case 'monospace':
      return "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace";
    case 'raleway':
      return "'Raleway', 'Plus Jakarta Sans', sans-serif";
    case 'ruda':
      return "'Ruda', 'DM Sans', sans-serif";
    case 'ubuntu':
      return "'Ubuntu', 'DM Sans', sans-serif";
    case 'zilla slab':
      return "'Zilla Slab', 'Source Serif 4', serif";
    case 'roboto':
    case 'sans-serif':
    default:
      return "'DM Sans', system-ui, -apple-system, sans-serif";
  }
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if ([r, g, b].some(Number.isNaN)) return null;
    return { r, g, b };
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return null;
    return { r, g, b };
  }
  return null;
}

export function mixHexColors(baseHex: string, tintHex: string, tintWeight: number): string {
  const base = parseHexRgb(baseHex);
  const tint = parseHexRgb(tintHex);
  if (!base || !tint) return baseHex;
  const w = Math.max(0, Math.min(1, tintWeight));
  const r = Math.round(base.r * (1 - w) + tint.r * w);
  const g = Math.round(base.g * (1 - w) + tint.g * w);
  const b = Math.round(base.b * (1 - w) + tint.b * w);
  const toHex = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const color = light - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * color)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function pickNextNotebookColor(existingColors: string[]): string {
  const used = new Set(
    existingColors
      .map((c) => (c || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const unused = NOTEBOOK_COLORS.find((hex) => !used.has(hex.toUpperCase()));
  if (unused) return unused;

  for (let i = 0; i < 36; i++) {
    const hue = Math.round(((existingColors.length + i) * 137.508) % 360);
    const candidate = hslToHex(hue, 72, 52);
    if (!used.has(candidate)) return candidate;
  }
  return NOTEBOOK_COLORS[existingColors.length % NOTEBOOK_COLORS.length];
}

export function resolveAccentForText(colorHex: string, isDark: boolean): string {
  const rgb = parseHexRgb(colorHex);
  if (!rgb) return isDark ? '#B388FF' : '#7C4DFF';
  const luminance = (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  if (isDark && luminance < 0.45) {
    return mixHexColors(colorHex, '#FFFFFF', 0.34);
  }
  if (!isDark && luminance > 0.72) {
    return mixHexColors(colorHex, '#1C1833', 0.36);
  }
  return colorHex;
}

export function getContrastForeground(colorHex: string): '#FFFFFF' | '#1C1833' {
  const rgb = parseHexRgb(colorHex);
  if (!rgb) return '#FFFFFF';
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const lum =
    0.2126 * toLinear(rgb.r) +
    0.7152 * toLinear(rgb.g) +
    0.0722 * toLinear(rgb.b);
  return lum > 0.62 ? '#1C1833' : '#FFFFFF';
}

export function resolveNoteCardSurface(colorHex: string, isDark: boolean): string {
  const normalized = (colorHex || '#FFFFFF').toUpperCase();
  if (normalized === '#FFFFFF') {
    return isDark ? '#1E1E2E' : '#FFFFFF';
  }
  const lightIdx = NOTE_COLORS_LIGHT.findIndex((c) => c.hex === normalized);
  if (lightIdx >= 0) {
    return isDark ? NOTE_COLORS_DARK[lightIdx].hex : normalized;
  }
  if (parseHexRgb(normalized)) {
    return isDark
      ? mixHexColors('#161326', normalized, 0.28)
      : mixHexColors('#FFFFFF', normalized, 0.22);
  }
  return isDark ? '#1E1E2E' : normalized;
}

export const NOTE_TYPE_LABELS: Record<NoteType, string> = {
  TEXT: 'Text Note',
  CHECKLIST: 'Checklist',
  PHOTO: 'Photo Note',
  AUDIO: 'Audio Note',
  SKETCH: 'Sketch',
  FILE: 'File Note',
  SMART_CARD: 'Smart Card',
  LINK_BOOKMARK: 'Bookmark',
  CODE: 'Code Snippet',
  TABLE: 'Table Note',
  DOCUMENT_SCAN: 'Document Scan',
};

export function parseSketchList(sketchPath?: string | null): string[] {
  if (!sketchPath || !sketchPath.trim()) return [];
  const trimmed = sketchPath.trim();
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
      }
    } catch {
      // Fallback to single string
    }
  }
  return [trimmed];
}

export function getFirstSketchSrc(sketchPath?: string | null): string | null {
  const list = parseSketchList(sketchPath);
  return list.length > 0 ? list[0] : null;
}

export function serializeSketchList(sketches: string[]): string | null {
  const clean = sketches.filter((s) => typeof s === 'string' && s.trim().length > 0);
  if (clean.length === 0) return null;
  if (clean.length === 1) return clean[0];
  return JSON.stringify(clean);
}
