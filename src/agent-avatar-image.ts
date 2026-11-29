import { renderableAgentAvatar } from "./agent-visual.ts";

export const MAX_AGENT_AVATAR_INPUT_BYTES = 10 * 1024 * 1024;

export class AvatarImageError extends Error {
  readonly code: "inputTooLarge" | "tooLarge" | "format" | "dimensions" | "decode" | "encode";
  constructor(code: AvatarImageError["code"]) { super(`Avatar image: ${code}`); this.name = "AvatarImageError"; this.code = code; }
}
export function avatarImageMime(bytes: Uint8Array): "image/png" | "image/jpeg" | null {
  if (bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((value,index) => bytes[index] === value)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  return null;
}
export function squareAvatarCrop(width: number, height: number) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > 16_777_216) throw new AvatarImageError("dimensions");
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 2, side, output: Math.min(256, side) };
}

/** Inspect declared dimensions before handing compressed bytes to the browser decoder. */
export function avatarImageDimensions(bytes: Uint8Array): { width: number; height: number } {
  const mime = avatarImageMime(bytes);
  if (!mime) throw new AvatarImageError("format");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bounded = (width: number, height: number) => { squareAvatarCrop(width, height); return { width, height }; };
  if (mime === "image/png") {
    if (bytes.length < 33 || view.getUint32(8) !== 13 || bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) throw new AvatarImageError("decode");
    return bounded(view.getUint32(16), view.getUint32(20));
  }
  let offset = 2;
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) break;
    while (offset < bytes.length && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.length) break;
    const marker = bytes[offset++];
    // There is no frame header after the entropy stream or end marker.
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) break;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) break;
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 8 || bytes[offset + 7] < 1 || length < 8 + 3 * bytes[offset + 7]) break;
      return bounded(view.getUint16(offset + 5), view.getUint16(offset + 3));
    }
    offset += length;
  }
  throw new AvatarImageError("decode");
}

/** Decodes only an explicitly selected, bounded PNG/JPEG. No URL, filesystem path or network read. */
export async function prepareAgentAvatar(file: Pick<File, "size" | "arrayBuffer">, signal?: AbortSignal): Promise<string> {
  const active = () => { if (signal?.aborted) throw new DOMException("Avatar selection cancelled", "AbortError"); };
  active();
  if (!Number.isSafeInteger(file.size) || file.size < 1) throw new AvatarImageError("format");
  if (file.size > MAX_AGENT_AVATAR_INPUT_BYTES) throw new AvatarImageError("inputTooLarge");
  let buffer: ArrayBuffer;
  try { buffer = await file.arrayBuffer(); } catch { throw new AvatarImageError("decode"); }
  active();
  if (buffer.byteLength > MAX_AGENT_AVATAR_INPUT_BYTES) throw new AvatarImageError("inputTooLarge");
  const bytes = new Uint8Array(buffer);
  const mime = avatarImageMime(bytes);
  if (!mime) throw new AvatarImageError("format");
  avatarImageDimensions(bytes);
  const image = new Image();
  const input = URL.createObjectURL(new Blob([buffer], { type: mime }));
  let stopLoading: (() => void) | undefined;
  try {
    await new Promise<void>((resolve, reject) => {
      const finish = (cause?: Error) => { clearTimeout(timer); signal?.removeEventListener("abort", abort); image.onload = image.onerror = null; cause ? reject(cause) : resolve(); };
      const abort = () => { finish(new DOMException("Avatar selection cancelled", "AbortError")); image.src = ""; };
      const timer = setTimeout(() => { finish(new AvatarImageError("decode")); image.src = ""; }, 10000);
      stopLoading = () => { clearTimeout(timer); signal?.removeEventListener("abort", abort); image.onload = image.onerror = null; };
      image.onload = () => finish();
      image.onerror = () => finish(new AvatarImageError("decode"));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) abort(); else image.src = input;
    });
    active();
    const crop = squareAvatarCrop(image.naturalWidth, image.naturalHeight);
    const sizes = [...new Set([crop.output, 192, 128, 96, 64].filter(size => size <= crop.output))];
    const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
    if (!context) throw new AvatarImageError("encode");
    const qualities = mime === "image/jpeg" ? [0.9, 0.8, 0.65] : [undefined];
    for (const size of sizes) {
      canvas.width = canvas.height = size;
      context.drawImage(image, crop.x, crop.y, crop.side, crop.side, 0, 0, size, size);
      for (const quality of qualities) {
        const output = canvas.toDataURL(mime, quality);
        if (renderableAgentAvatar({ avatar: output })) return output;
      }
    }
    throw new AvatarImageError("tooLarge");
  } catch (cause) { if (cause instanceof DOMException && cause.name === "AbortError") throw cause; if (cause instanceof AvatarImageError) throw cause; throw new AvatarImageError("encode"); }
  finally { stopLoading?.(); URL.revokeObjectURL(input); }
}
