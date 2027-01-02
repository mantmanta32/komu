import { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="term-btn term-btn-active py-1 px-2.5 text-[10px]"
        title="Ana ekrana uygulama olarak ekle"
      >
        <Download size={11} />
        YÜKLE
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="term-btn py-1 px-2.5 text-[10px]"
          title="iPhone / iPad ana ekranına ekle"
        >
          <Share size={11} />
          YÜKLE
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[2700] flex items-center justify-center p-4"
            style={{ background: 'var(--overlay-scrim)' }}
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
          >
            <div className="w-full max-w-xs rounded-lg border border-[var(--border-strong)] bg-[var(--panel-bg)] p-4 shadow-2xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-[15px] font-bold tracking-wide text-[var(--primary)]">
                  ANA EKRANA EKLE
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-2 min-w-[40px] min-h-[40px] max-md:min-w-[44px] max-md:min-h-[44px] flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-main)] cursor-pointer touch-manipulation"
                  aria-label="Kapat"
                >
                  <X size={16} />
                </button>
              </div>
              <ol className="text-[11px] text-[var(--text-secondary)] space-y-1.5 list-decimal list-inside leading-relaxed">
                <li>
                  Safari alt çubuğundaki <strong className="text-[var(--text-main)]">Paylaş</strong> simgesine dokunun.
                </li>
                <li>
                  Listeden <strong className="text-[var(--text-main)]">Ana Ekrana Ekle</strong> seçeneğini seçin.
                </li>
                <li>
                  Sağ üstteki <strong className="text-[var(--text-main)]">Ekle</strong> ile tam ekran komuta üssü olarak açın.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="term-btn term-btn-active w-full py-1.5 text-[11px]"
              >
                Anladım
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
