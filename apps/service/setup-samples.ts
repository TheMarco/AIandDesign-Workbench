/** Deterministic sample inputs for unattended setup/batch output checks.
 * Local only: no network, no child processes, no user files. Every builder
 * returns identical bytes on each call so cached assets stay reusable. */

export const SAMPLE_RATE = 22050;

/** Return the cached sample asset when it still exists, otherwise make a new
 * one. Never reuses an id whose artifact is gone (retention or reset). */
export function reuseSample(
  cached: string | undefined,
  exists: (id: string) => boolean,
  make: () => string,
): string {
  if (cached) {
    try {
      if (exists(cached)) return cached;
    } catch {
      // Treated as missing below.
    }
  }
  return make();
}

/** Short two-tone PCM mono WAV. Opens with wave/soundfile/ffmpeg. */
export function sampleToneWav(seconds = 1.5, sampleRate = SAMPLE_RATE): Buffer {
  const count = Math.max(1, Math.floor(seconds * sampleRate));
  const data = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const t = i / sampleRate;
    const s = 0.5 * Math.sin(2 * Math.PI * 440 * t) + 0.3 * Math.sin(2 * Math.PI * 660 * t);
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(s * 32767))), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Minimal single-page PDF with computed xref offsets. Parsers must see a
 * valid catalog, one page, and the content stream at the listed offsets. */
export function sampleDocumentPdf(): Buffer {
  const contentStream = 'BT /F1 24 Tf 72 720 Td (Offline setup check.) Tj ET';
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj',
    '4 0 obj\n<< /Length ' + Buffer.byteLength(contentStream) + ' >>\nstream\n' + contentStream + '\nendstream\nendobj',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += obj + '\n';
  }
  const xref = Buffer.byteLength(pdf);
  pdf += 'xref\n0 6\n0000000000 65535 f \n';
  for (const off of offsets) pdf += String(off).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
  return Buffer.from(pdf, 'latin1');
}
