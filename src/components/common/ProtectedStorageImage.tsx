import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { auth } from '../../firebase';

interface ProtectedStorageImageProps {
  src: string;
  alt: string;
  className?: string;
}

export const ProtectedStorageImage: React.FC<ProtectedStorageImageProps> = ({
  src,
  alt,
  className = ''
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    if (!src) {
      setObjectUrl(null);
      setHasError(false);
      return;
    }

    if (!src.startsWith('/api/storage/')) {
      setObjectUrl(src);
      setHasError(false);
      return;
    }

    let cancelled = false;
    let activeBlobUrl: string | null = null;

    async function loadImage() {
      try {
        setHasError(false);
        const user = auth.currentUser;
        if (!user) {
          if (!cancelled) setHasError(true);
          return;
        }
        const token = await user.getIdToken();
        const resp = await fetch(src, {
          headers: {
            Authorization: `Bearer ${token}`
          }
        });
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status}`);
        }
        const blob = await resp.blob();
        activeBlobUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setObjectUrl(activeBlobUrl);
        } else {
          URL.revokeObjectURL(activeBlobUrl);
        }
      } catch {
        if (!cancelled) {
          setHasError(true);
          setObjectUrl(null);
        }
      }
    }

    loadImage();

    return () => {
      cancelled = true;
      if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
      }
    };
  }, [src]);

  if (hasError) {
    return (
      <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-sand-200 bg-sand-50 text-xs text-sand-500">
        <ImageOff className="w-4 h-4 text-sand-500" />
        <span>לא ניתן לטעון את התמונה</span>
      </div>
    );
  }

  if (!objectUrl) {
    return (
      <div className={`bg-sand-100 animate-pulse rounded-2xl border border-sand-200 min-h-[96px] min-w-[120px] ${className}`} />
    );
  }

  return <img src={objectUrl} alt={alt} className={className} />;
};
