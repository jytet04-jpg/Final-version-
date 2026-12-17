import { useEffect, useState } from 'react';
import {
  dataUrlToBytes,
  isInkpadBlobUri,
  isSafeRenderableMediaUri,
  loadAttachmentBytes,
} from '../services/attachmentStore';

export function useResolvedAttachmentUrl(
  uriOrPath: string | undefined | null,
  mimeType = 'application/octet-stream',
  allowedPrefix?: 'image/' | 'audio/' | 'application/pdf'
): string | null {
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);

  useEffect(() => {
    const src = uriOrPath || '';
    if (!src || !isSafeRenderableMediaUri(src, allowedPrefix)) {
      setResolvedUrl(null);
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    const toBufferPart = (bytes: Uint8Array): ArrayBuffer =>
      bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;

    if (isInkpadBlobUri(src)) {
      void loadAttachmentBytes(src, mimeType).then((loaded) => {
        if (cancelled || !loaded) {
          if (!cancelled) setResolvedUrl(null);
          return;
        }
        const effectiveMime =
          allowedPrefix === 'application/pdf'
            ? 'application/pdf'
            : loaded.mimeType || mimeType || 'application/octet-stream';
        const blob = new Blob([toBufferPart(loaded.bytes)], { type: effectiveMime });
        createdObjectUrl = URL.createObjectURL(blob);
        setResolvedUrl(createdObjectUrl);
      });
    } else if (src.startsWith('data:')) {
      const parsed = dataUrlToBytes(src);
      if (parsed) {
        const effectiveMime =
          allowedPrefix === 'application/pdf'
            ? 'application/pdf'
            : parsed.mimeType || mimeType || 'application/octet-stream';
        const blob = new Blob([toBufferPart(parsed.bytes)], { type: effectiveMime });
        createdObjectUrl = URL.createObjectURL(blob);
        setResolvedUrl(createdObjectUrl);
      } else {
        setResolvedUrl(null);
      }
    } else {
      setResolvedUrl(src);
    }

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [uriOrPath, mimeType, allowedPrefix]);

  return resolvedUrl;
}
