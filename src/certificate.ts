/* ------------------------------------------------------------------ *
 *  Certificates drawn on the template an admin uploaded (admin panel, Certificates tab: one per event).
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

/* ------------------------------ PDF ------------------------------ *
 *  Certificates are handed out as PDFs: each certificate image becomes one page, sized to the image
 *  (long side = A4's long side). A tiny writer is enough for that, so no PDF library is needed.
 * ----------------------------------------------------------------- */
export type CertPage = { jpeg: Uint8Array; w: number; h: number };
/** Encodes a drawn certificate once (JPEG); the same bytes serve the on-page preview and every PDF. */
export const certificatePage = (cv: HTMLCanvasElement) => new Promise<CertPage>((res, rej) => {
  // JPEG has no transparency: put the certificate on white first, as on paper.
  const flat = document.createElement('canvas');
  flat.width = cv.width;
  flat.height = cv.height;
  const g = flat.getContext('2d')!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, flat.width, flat.height);
  g.drawImage(cv, 0, 0);
  flat.toBlob((b) => (b ? b.arrayBuffer().then((a) => res({ jpeg: new Uint8Array(a), w: cv.width, h: cv.height }), rej) : rej(new Error('canvas'))), 'image/jpeg', 0.92);
});

/** One PDF with a page per certificate. */
export function certificatesPdf(pages: CertPage[], title: string): Blob {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let len = 0;
  const push = (x: string | Uint8Array) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); len += b.length; };
  const obj = (n: number, ...body: (string | Uint8Array)[]) => { offsets[n] = len; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };

  const n = pages.length;
  const info = 3 + 3 * n;
  push('%PDF-1.4\n%âãÏÓ\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${3 + 3 * i} 0 R`).join(' ')}] >>`);
  for (let i = 0; i < n; i++) {
    const { jpeg, w, h } = pages[i];
    const k = 841.89 / Math.max(w, h);
    const pw = +(w * k).toFixed(2), ph = +(h * k).toFixed(2);
    const draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
    obj(3 + 3 * i, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${5 + 3 * i} 0 R >> >> /Contents ${4 + 3 * i} 0 R >>`);
    obj(4 + 3 * i, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(5 + 3 * i, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
  }
  const safe = title.replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  obj(info, `<< /Title (${safe}) /Producer (OPTIMUS 27) >>`);
  const xref = len;
  push(`xref\n0 ${info + 1}\n0000000000 65535 f \n`);
  for (let k = 1; k <= info; k++) push(`${String(offsets[k]).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${info + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
