export type Format = 'image/jpeg' | 'image/webp';

function canvasBlob(canvas: HTMLCanvasElement, format: Format | 'image/png', quality?: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (!blob?.size) reject(new Error('Encoding failed. Try a smaller image.'));
      else if (blob.type !== format) reject(new Error('This browser cannot encode that format. Try another.'));
      else resolve(blob);
    }, format, quality);
  });
}

export function bytes(size: number) {
  if (size < 1024) return size + ' B';
  if (size < 1024 ** 2) return (size / 1024).toFixed(1) + ' KiB';
  return (size / 1024 ** 2).toFixed(2) + ' MiB';
}

export function delta(original: number, result: number) {
  if (original === result) return 'Same size';
  const change = Math.abs(result - original) / original * 100;
  return (change < 0.1 ? '<0.1' : change.toFixed(1)) + '% ' + (result < original ? 'smaller' : 'larger');
}

// Seeded local test image. Fine details and grain make compression artifacts visible.
export async function sampleImage() {
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 960;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas is unavailable.');
  let state = 48;
  function random() {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  }
  const sky = ctx.createLinearGradient(0, 0, 0, 540);
  sky.addColorStop(0, '#e8c196');
  sky.addColorStop(1, '#fff0c7');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1440, 960);
  ctx.fillStyle = '#f65229';
  ctx.beginPath();
  ctx.arc(944, 337, 170, 0, Math.PI * 2);
  ctx.fill();
  for (const [i, color] of ['#9da9a2', '#658b8f', '#315967', '#152f41'].entries()) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 680);
    for (let x = 0; x <= 1440; x += 3) {
      const contour = 190 + i * 81 + .32 * x + Math.sin(x / 113 + i * 2) * 42 + Math.sin(x / 32 - i) * 11;
      ctx.lineTo(x, contour - random() ** 2 * (4 + i * 8));
    }
    ctx.lineTo(1440, 680);
    ctx.fill();
  }
  const sea = ctx.createLinearGradient(0, 588, 0, 960);
  sea.addColorStop(0, '#6cabb1');
  sea.addColorStop(1, '#104c62');
  ctx.fillStyle = sea;
  ctx.fillRect(0, 588, 1440, 372);
  for (let i = 0; i < 3400; i++) {
    const x = random() * 1440;
    const y = random() * 372;
    ctx.fillStyle = Math.abs(x - 934) < (95 + y / 2) * random() ? '#ffdb92' : random() < .6 ? '#cfebe736' : '#13425545';
    ctx.fillRect(x, y + 588, 4 + random() * (18 + y / 6), 1 + random() * 3);
  }
  const pixels = ctx.getImageData(0, 0, 1440, 960);
  for (let index = 0; index < pixels.data.length; index += 4) {
    const grain = (random() - .5) * 32;
    for (let channel = 0; channel < 3; channel++) pixels.data[index + channel] += grain;
  }
  ctx.putImageData(pixels, 0, 0);
  const blob = await canvasBlob(canvas, 'image/png');
  return new File([blob], 'sunset.png', { type: blob.type });
}

export async function decode(file: File) {
  if (file.size === 0) throw new Error('This file is empty. Choose another image.');
  if (file.size > 20 * 1024 ** 2) throw new Error('Choose an image of 20 MiB or less.');
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const signature = String.fromCharCode(...head);
  const type = signature.startsWith('\xff\xd8\xff') ? 'image/jpeg'
    : signature.startsWith('\x89PNG\r\n\x1a\n') ? 'image/png'
    : /^RIFF[\s\S]{4}WEBP/.test(signature) ? 'image/webp' : '';
  if (!type || (file.type && type !== file.type)) throw new Error('Choose a valid JPEG, PNG or WebP image.');
  let bitmap;
  try { bitmap = await createImageBitmap(file); }
  catch { throw new Error('Could not decode this image. Try another file.'); }
  if (bitmap.width * bitmap.height > 24_000_000 || Math.max(bitmap.width, bitmap.height) > 16384) {
    bitmap.close();
    throw new Error('Choose an image up to 24 megapixels and 16,384 pixels per side.');
  }
  return bitmap;
}

export async function encode(bitmap: ImageBitmap, format: Format, quality: number) {
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable.');
    if (format === 'image/jpeg') {
      context.fillStyle = '#fff';
      context.fillRect(0, 0, bitmap.width, bitmap.height);
    }
    context.drawImage(bitmap, 0, 0);
    return await canvasBlob(canvas, format, quality / 100);
  } finally {
    canvas.width = canvas.height = 0;
  }
}
