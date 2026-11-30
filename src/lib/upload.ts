import { compressImage } from "@/lib/utils/compress-image";
import { createVideoUpload } from "@/lib/actions/upload.actions";
import { inferVideoType, validateVideoFile } from "@/lib/pages/video-config";

/** Unde ajunge un fisier incarcat. */
export interface DestinatieIncarcare {
  /**
   * Magazinul in a carui biblioteca media intra fisierul. `null`: fisierul nu e al unui magazin (atasamente de suport,
   * anunturi, blog) si nu intra in nicio biblioteca.
   *
   * ⚠ Din etapa E5 a lucrarii „magazine si roluri” se spune pe fata, la fiecare incarcare. Pana atunci serverul il
   * lua din cookie, deci cu doua file pe doua magazine o poza ajungea in biblioteca magazinului ales ultima oara.
   */
  magazin: string | null;
  bucket: string;
  folder?: string;
  /** The caller already produced the exact bytes to store: skip the WebP compressor. */
  skipCompress?: boolean;
}

/**
 * Client-side: compress image + upload to R2 via /api/upload.
 */
export async function uploadImage(
  file: File,
  unde: DestinatieIncarcare,
): Promise<{ url: string } | { error: string }> {
  const { magazin, bucket, folder } = unde;
  const opts = { skipCompress: unde.skipCompress };
  try {
    // Guard against empty source files (e.g. a 0-byte stub from a cloud picker):
    // uploading these silently produces broken product images.
    if (file.size === 0) {
      return { error: "Fisierul pare gol. Alege poza din galeria dispozitivului (nu dintr-un link/cloud)." };
    }

    // skipCompress: the caller already produced the exact bytes to store (e.g. a
    // squared PNG favicon) — re-running the WebP compressor would undo that.
    const compressed = opts?.skipCompress ? file : await compressImage(file);
    if (compressed.size === 0) {
      return { error: "Imaginea nu a putut fi citita. Incearca alta poza sau alt dispozitiv." };
    }

    const formData = new FormData();
    formData.append("file", compressed);
    formData.append("bucket", bucket);
    if (folder) formData.append("folder", folder);
    if (magazin) formData.append("magazin", magazin);

    const res = await fetch("/api/upload", { method: "POST", body: formData });
    const data = await res.json() as { url?: string; error?: string };

    if (!res.ok || data.error) {
      return { error: data.error ?? "Incarcarea a esuat." };
    }

    return { url: data.url! };
  } catch {
    return { error: "Incarcarea a esuat. Incearca din nou." };
  }
}

/**
 * Client-side: upload a video straight to R2 via a short-lived presigned PUT URL.
 * Direct-to-storage avoids the serverless request-body limit (so larger files
 * work) and gives real upload progress. No compression — the video is stored
 * as-is; size/type are capped in validateVideoFile and re-checked server-side.
 */
export async function uploadVideo(
  file: File,
  /** Magazinul in a carui biblioteca media intra videoclipul; `null` il lasa in afara oricarei biblioteci. */
  magazin: string | null,
  onProgress?: (percent: number) => void
): Promise<{ url: string } | { error: string }> {
  const contentType = inferVideoType(file.name, file.type);
  const invalid = validateVideoFile({ type: contentType, size: file.size });
  if (invalid) return { error: invalid };

  const presign = await createVideoUpload({ contentType, size: file.size });
  if ("error" in presign) return { error: presign.error };

  try {
    await putWithProgress(presign.uploadUrl, file, contentType, onProgress);
    // Register in the Media Library (best-effort).
    if (magazin) {
      const { registerMedia } = await import("@/lib/actions/media.actions");
      registerMedia(magazin, {
        url: presign.publicUrl,
        type: "video",
        mimeType: contentType,
        fileName: file.name || null,
        sizeBytes: file.size,
        folder: "pages",
      }).catch(() => {});
    }
    return { url: presign.publicUrl };
  } catch {
    return { error: "Incarcarea a esuat. Verifica conexiunea si incearca din nou." };
  }
}

function putWithProgress(
  url: string,
  file: File,
  contentType: string,
  onProgress?: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url, true);
    // Must match the Content-Type signed into the presigned URL, or R2 rejects it.
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`HTTP ${xhr.status}`));
    xhr.onerror = () => reject(new Error("network error"));
    xhr.send(file);
  });
}
