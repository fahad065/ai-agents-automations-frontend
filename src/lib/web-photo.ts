// Shared by every photo upload (knowledge-base photos, service thumbnails).

// Photo formats every browser can show (sent as they are). Any other photo
// the browser can open (e.g. iPhone HEIC in Safari, TIFF) is converted to JPG
// before upload, so visitors on any browser can see it.
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/bmp"];
const CONVERT_EXT = /\.(heic|heif|tiff?|jfif|pjpeg)$/i;

async function toJpeg(file: File): Promise<File | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) return null;
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return null; // this browser can't open the format
  }
}

// The file to upload: as-is when it's a web photo format, otherwise a JPG copy.
export async function webPhoto(file: File): Promise<File | null> {
  if (IMAGE_TYPES.includes(file.type) && !CONVERT_EXT.test(file.name)) return file;
  if (!file.type.startsWith("image/") && !CONVERT_EXT.test(file.name)) return null;
  if (file.type === "image/svg+xml") return null;
  return toJpeg(file);
}
