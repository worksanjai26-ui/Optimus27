/* ------------------------------------------------------------------ *
 *  Certificates drawn on the template an admin uploaded (admin panel, Events tab).
 *
 *  The template is an image; the layout says where the participant's name, the event and the
 *  Optimus ID are printed on it. Positions and sizes are percentages of the image, so the same
 *  layout works whatever the image's resolution. The admin preview and the certificate page
 *  both draw with drawOnTemplate, so what the admin sees is exactly what participants get.
 * ------------------------------------------------------------------ */

export type TextSpot = {
  show: boolean;
  x: number;       // centre of the text, % of the image width
  y: number;       // baseline of the text, % of the image height
  size: number;    // font size, % of the image height
  color: string;   // #rrggbb
  bold: boolean;
};
export type CertLayout = { name: TextSpot; event: TextSpot; id: TextSpot };
export type CertTemplate = { image: string; layout: CertLayout };

export const DEFAULT_LAYOUT: CertLayout = {
  name: { show: true, x: 50, y: 50, size: 6.5, color: '#111827', bold: true },
  event: { show: true, x: 50, y: 64, size: 3.6, color: '#1f2937', bold: true },
  id: { show: true, x: 50, y: 57, size: 2.2, color: '#374151', bold: false }
};
export const LAYOUT_FIELDS: { key: keyof CertLayout; label: string }[] = [
  { key: 'name', label: 'PARTICIPANT NAME' },
  { key: 'event', label: 'EVENT NAME' },
  { key: 'id', label: 'OPTIMUS ID' }
];

const clamp = (v: unknown, lo: number, hi: number, d: number) =>
  (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** A layout from storage, with anything missing or out of range replaced by the defaults. */
export const cleanLayout = (raw: unknown): CertLayout => {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const out = {} as CertLayout;
  for (const { key } of LAYOUT_FIELDS) {
    const d = DEFAULT_LAYOUT[key], s = src[key] ?? {};
    out[key] = {
      show: typeof s.show === 'boolean' ? s.show : d.show,
      x: clamp(s.x, 0, 100, d.x),
      y: clamp(s.y, 0, 100, d.y),
      size: clamp(s.size, 0.5, 20, d.size),
      color: isColor(s.color) ? s.color : d.color,
      bold: typeof s.bold === 'boolean' ? s.bold : d.bold
    };
  }
  return out;
};

export const loadImg = (src: string) => new Promise<HTMLImageElement>((res, rej) => {
  const im = new Image();
  im.onload = () => res(im);
  im.onerror = () => rej(new Error('image'));
  im.src = src;
});

/** Draws one certificate: the template image, then the name, event and Optimus ID where the layout says. */
export async function drawOnTemplate(img: HTMLImageElement, layout: CertLayout, data: { name: string; event: string; id: string }) {
  // Keep big templates to a sensible size (still print quality), small ones as they are.
  const scale = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.round(img.naturalWidth * scale), H = Math.round(img.naturalHeight * scale);
  const cv = document.createElement('canvas');
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  g.drawImage(img, 0, 0, W, H);
  await Promise.all(["800 40px 'Archivo'", "700 40px 'Inter'", "400 40px 'Inter'"].map((f) => document.fonts?.load(f).catch(() => undefined)));

  const put = (spot: TextSpot, text: string, family: string) => {
    if (!spot.show || !text) return;
    const weight = spot.bold ? 800 : 400;
    let size = (spot.size / 100) * H;
    g.font = `${weight} ${size}px ${family}`;
    // Long names and event titles shrink to fit within 86% of the width.
    while (g.measureText(text).width > W * 0.86 && size > 6) {
      size *= 0.95;
      g.font = `${weight} ${size}px ${family}`;
    }
    g.fillStyle = spot.color;
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.fillText(text, (spot.x / 100) * W, (spot.y / 100) * H);
  };
  put(layout.name, data.name, "'Archivo', 'Inter', sans-serif");
  put(layout.event, data.event, "'Inter', sans-serif");
  put(layout.id, data.id ? `OPTIMUS ID · ${data.id}` : '', "'Inter', sans-serif");
  return cv;
}

/** Shrinks an uploaded image (max 2400 px on the long side) into a JPEG data URL for storing. */
export async function prepareTemplateImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error('Upload a PNG, JPG or WebP image.');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImg(url);
    const scale = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * scale);
    cv.height = Math.round(img.naturalHeight * scale);
    const g = cv.getContext('2d')!;
    g.fillStyle = '#ffffff';   // transparent areas of a PNG become white, as on paper
    g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.9);
  } finally {
    URL.revokeObjectURL(url);
  }
}
