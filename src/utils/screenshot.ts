const maxBytes = 2 * 1024 * 1024;
const unreadable = '无法读取截图，请重新选择 PNG、JPEG 或 WebP 图片。';

function asDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () => reject(new Error(unreadable));
    reader.readAsDataURL(blob);
  });
}

export async function prepareScreenshot(file: File): Promise<string> {
  if (!file.size || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error(unreadable);
  if (file.size > 16 * 1024 * 1024) throw new Error('图片过大，请先裁剪交易明细区域。');

  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode().catch(() => { throw new Error(unreadable); });
    const { naturalWidth: width, naturalHeight: height } = image;
    const longest = Math.max(width, height);
    if (file.size <= maxBytes && width * height <= 16_000_000 && longest <= 8192) return asDataUrl(file);

    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 2560 / longest);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error(unreadable);
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    canvas.width = canvas.height = 0;
    if (!blob || blob.size > maxBytes) throw new Error('截图压缩失败，请裁剪后重试。');
    return asDataUrl(blob);
  } finally {
    URL.revokeObjectURL(url);
  }
}
