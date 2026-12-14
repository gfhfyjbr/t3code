const MAX_SOURCE_FILE_BYTES = 20 * 1024 * 1024;
const MAX_PASSTHROUGH_FILE_BYTES = 1_500_000;
const MAX_ENCODED_DATA_URL_LENGTH = 2_400_000;
const DEFAULT_MAX_WIDTH = 1440;
const DEFAULT_MAX_HEIGHT = 960;
const COMPACT_MAX_WIDTH = 960;
const COMPACT_MAX_HEIGHT = 640;

const ALLOWED_IMAGE_MIME_PREFIX = "image/";
const PASSTHROUGH_MIME_TYPES = new Set(["image/gif", "image/svg+xml"]);

export type CustomSidebarBackdropImageErrorCode =
  | "invalid-url"
  | "unsupported-type"
  | "file-too-large"
  | "decode-failed"
  | "encoded-too-large";

type CustomSidebarBackdropImageResult =
  | { readonly ok: true; readonly src: string }
  | { readonly ok: false; readonly error: CustomSidebarBackdropImageErrorCode };

export function normalizeCustomSidebarBackdropUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.startsWith("data:image/")) {
    return trimmed.length <= MAX_ENCODED_DATA_URL_LENGTH ? trimmed : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Expected data URL string"));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Image decode failed"));
    };
    image.src = objectUrl;
  });
}

function computeTargetDimensions(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): { readonly width: number; readonly height: number } {
  const safeWidth = Math.max(1, Math.round(width));
  const safeHeight = Math.max(1, Math.round(height));
  const ratio = Math.min(1, maxWidth / safeWidth, maxHeight / safeHeight);
  return {
    width: Math.max(1, Math.round(safeWidth * ratio)),
    height: Math.max(1, Math.round(safeHeight * ratio)),
  };
}

function encodeCanvasImage(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL("image/webp", quality);
  if (webp.startsWith("data:image/webp")) {
    return webp;
  }
  return canvas.toDataURL("image/jpeg", quality);
}

async function rasterizeImageFile(
  file: Blob,
  options: { readonly maxWidth: number; readonly maxHeight: number; readonly quality: number },
): Promise<string> {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("2D canvas context unavailable");
  }

  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
      try {
        const target = computeTargetDimensions(
          bitmap.width,
          bitmap.height,
          options.maxWidth,
          options.maxHeight,
        );
        canvas.width = target.width;
        canvas.height = target.height;
        context.drawImage(bitmap, 0, 0, target.width, target.height);
        return encodeCanvasImage(canvas, options.quality);
      } finally {
        bitmap.close();
      }
    } catch {
      // Fall back to HTMLImageElement when createImageBitmap cannot decode a format.
    }
  }

  const image = await loadImageElement(file);
  const target = computeTargetDimensions(
    image.naturalWidth,
    image.naturalHeight,
    options.maxWidth,
    options.maxHeight,
  );
  canvas.width = target.width;
  canvas.height = target.height;
  context.drawImage(image, 0, 0, target.width, target.height);
  return encodeCanvasImage(canvas, options.quality);
}

export async function prepareCustomSidebarBackdropFile(
  file: File,
): Promise<CustomSidebarBackdropImageResult> {
  const mime = file.type.trim().toLowerCase();
  const isImageByExtension = /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(file.name);
  if (!mime.startsWith(ALLOWED_IMAGE_MIME_PREFIX) && !isImageByExtension) {
    return { ok: false, error: "unsupported-type" };
  }
  if (file.size > MAX_SOURCE_FILE_BYTES) {
    return { ok: false, error: "file-too-large" };
  }

  if (PASSTHROUGH_MIME_TYPES.has(mime) && file.size <= MAX_PASSTHROUGH_FILE_BYTES) {
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (dataUrl.length <= MAX_ENCODED_DATA_URL_LENGTH) {
        return { ok: true, src: dataUrl };
      }
    } catch {
      return { ok: false, error: "decode-failed" };
    }
  }

  try {
    const standard = await rasterizeImageFile(file, {
      maxWidth: DEFAULT_MAX_WIDTH,
      maxHeight: DEFAULT_MAX_HEIGHT,
      quality: 0.86,
    });
    if (standard.length <= MAX_ENCODED_DATA_URL_LENGTH) {
      return { ok: true, src: standard };
    }

    const compact = await rasterizeImageFile(file, {
      maxWidth: COMPACT_MAX_WIDTH,
      maxHeight: COMPACT_MAX_HEIGHT,
      quality: 0.74,
    });
    if (compact.length <= MAX_ENCODED_DATA_URL_LENGTH) {
      return { ok: true, src: compact };
    }
    return { ok: false, error: "encoded-too-large" };
  } catch {
    return { ok: false, error: "decode-failed" };
  }
}

export function extractImageFileFromTransfer(
  dataTransfer: DataTransfer | null | undefined,
): File | null {
  if (!dataTransfer) return null;
  for (const item of Array.from(dataTransfer.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith(ALLOWED_IMAGE_MIME_PREFIX)) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  for (const file of Array.from(dataTransfer.files ?? [])) {
    if (
      file.type.startsWith(ALLOWED_IMAGE_MIME_PREFIX) ||
      /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(file.name)
    ) {
      return file;
    }
  }
  return null;
}
