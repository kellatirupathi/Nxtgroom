import { useEffect, useState } from 'react';
import { ImageOff, Loader2, X } from 'lucide-react';
import { apiFetch } from '../api';

interface PhotoViewerProps {
  attendanceId?: string;
  kind: 'checkin' | 'checkout';
  path?: string;
  auth?: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

export default function PhotoViewer({ attendanceId, kind, path, auth = true, title, subtitle, onClose }: PhotoViewerProps) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let disposed = false;
    setLoading(true);
    setError('');
    const endpoint = path
      || `/api/v2/attendance/${encodeURIComponent(String(attendanceId))}/photo/${kind}`;
    apiFetch<{ url: string }>(endpoint, { auth })
      .then((data) => {
        if (disposed) return;
        setUrl(data.url);
      })
      .catch((requestError) => {
        if (disposed) return;
        setError(requestError instanceof Error ? requestError.message : String(requestError));
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [attendanceId, kind, path, auth]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="modal-overlay z-[80] bg-slate-900/70"
      role="dialog"
      aria-modal="true"
      aria-labelledby="photo-viewer-title"
    >
      <div className="modal-panel max-w-lg">
        <div className="modal-header">
          <div className="min-w-0">
            <h2 id="photo-viewer-title" className="modal-title block truncate">
              {title}
            </h2>
            <p className="modal-subtitle text-xs">
              {kind === 'checkin' ? 'Check-in photo' : 'Check-out photo'}
              {subtitle ? ` · ${subtitle}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close photo"
            className="modal-close"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-[280px] items-center justify-center bg-slate-900/5 p-4">
          {loading && (
            <span className="flex items-center gap-2 text-sm font-medium text-slate-500" role="status">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              Loading photo…
            </span>
          )}

          {!loading && error && (
            <div className="flex flex-col items-center gap-2 text-center">
              <ImageOff size={28} className="text-slate-300" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-600">{error}</p>
            </div>
          )}

          {!loading && !error && url && (
            <img
              src={url}
              alt={`${kind === 'checkin' ? 'Check-in' : 'Check-out'} photo for ${title}`}
              className="max-h-[60vh] w-auto rounded-md object-contain"
            />
          )}
        </div>

        <p className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-center text-[11px] text-slate-400">
          This link is temporary and expires shortly.
        </p>
      </div>
    </div>
  );
}
