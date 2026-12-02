import React, { useRef, useState, useEffect } from 'react';
import { PenTool, Upload, Trash2, CheckCircle2, RotateCcw, Sparkles } from 'lucide-react';
import { toast } from 'react-hot-toast';

const SIGNATURE_STORAGE_PREFIX = 'wbl_digital_signature_';

export const getSavedUserSignature = (userId?: string): string | undefined => {
  if (!userId) return undefined;
  try {
    const val = localStorage.getItem(`${SIGNATURE_STORAGE_PREFIX}${userId}`);
    return val && val.startsWith('data:image/') ? val : undefined;
  } catch {
    return undefined;
  }
};

export const saveUserSignature = (userId?: string, dataUrl?: string): void => {
  if (!userId) return;
  try {
    if (dataUrl && dataUrl.startsWith('data:image/')) {
      localStorage.setItem(`${SIGNATURE_STORAGE_PREFIX}${userId}`, dataUrl);
    }
  } catch {
    // Ignore storage quota issues
  }
};

interface DigitalSignaturePadProps {
  label: string;
  subtitle?: string;
  value?: string;
  onChange: (dataUrl: string | undefined) => void;
  disabled?: boolean;
  storageKey?: string;
  accentColor?: 'blue' | 'emerald';
}

export const DigitalSignaturePad: React.FC<DigitalSignaturePadProps> = ({
  label,
  subtitle,
  value,
  onChange,
  disabled = false,
  storageKey,
  accentColor = 'blue'
}) => {
  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasStrokes, setHasStrokes] = useState(false);
  const [isEditingCanvas, setIsEditingCanvas] = useState(!value);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const savedSignature = storageKey ? getSavedUserSignature(storageKey) : undefined;

  useEffect(() => {
    if (!value) {
      setIsEditingCanvas(true);
    }
  }, [value]);

  const initCanvasContext = () => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.strokeStyle = '#0f2454';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    return ctx;
  };

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = initCanvasContext();
    if (!canvas || !ctx) return;

    const pt = getPoint(e);
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    ctx.lineTo(pt.x + 0.1, pt.y + 0.1);
    ctx.stroke();
    setIsDrawing(true);
    setHasStrokes(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing || disabled) return;
    e.preventDefault();
    const ctx = initCanvasContext();
    if (!ctx) return;
    const pt = getPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const finalizeStroke = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    onChange(dataUrl);
    if (storageKey) {
      saveUserSignature(storageKey, dataUrl);
    }
  };

  const handleConfirmDrawnSignature = () => {
    setIsDrawing(false);
    const canvas = canvasRef.current;
    if (canvas && hasStrokes) {
      const dataUrl = canvas.toDataURL('image/png');
      onChange(dataUrl);
      if (storageKey) {
        saveUserSignature(storageKey, dataUrl);
      }
      setIsEditingCanvas(false);
      toast.success('Tandatangan digital berjaya disimpan pada borang.');
    }
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasStrokes(false);
    onChange(undefined);
    setIsEditingCanvas(true);
  };

  const handleUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      toast.error('Sila muat naik fail gambar tandatangan (PNG, JPG atau WEBP).');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 440;
        const maxH = 160;
        const ratio = Math.min(maxW / img.width, maxH / img.height, 1);
        const w = Math.max(1, Math.round(img.width * ratio));
        const h = Math.max(1, Math.round(img.height * ratio));

        const offscreen = document.createElement('canvas');
        offscreen.width = w;
        offscreen.height = h;
        const ctx = offscreen.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const dataUrl = offscreen.toDataURL('image/png');
        onChange(dataUrl);
        if (storageKey) {
          saveUserSignature(storageKey, dataUrl);
        }
        setIsEditingCanvas(false);
        toast.success('Tandatangan digital berjaya dimuat naik.');
      };
      img.onerror = () => {
        toast.error('Fail gambar tidak sah. Sila cuba fail PNG/JPG lain.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleUseSaved = () => {
    if (!savedSignature || disabled) return;
    onChange(savedSignature);
    setIsEditingCanvas(false);
    toast.success('Tandatangan digital tersimpan digunakan.');
  };

  const accent = accentColor === 'emerald'
    ? {
        border: 'border-emerald-200',
        bg: 'bg-emerald-50/40',
        tabActive: 'bg-emerald-600 text-white shadow-xs',
        badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
        btn: 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
      }
    : {
        border: 'border-blue-200',
        bg: 'bg-blue-50/40',
        tabActive: 'bg-blue-700 text-white shadow-xs',
        badge: 'bg-blue-100 text-blue-800 border-blue-200',
        btn: 'bg-blue-50 hover:bg-blue-100 text-blue-700 border-blue-200'
      };

  return (
    <div className={`rounded-2xl border ${accent.border} ${accent.bg} p-4 space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h5 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
            <PenTool size={14} className={accentColor === 'emerald' ? 'text-emerald-600' : 'text-blue-700'} />
            <span>{label}</span>
          </h5>
          {subtitle && (
            <p className="text-[11px] text-slate-500 mt-0.5">{subtitle}</p>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {value && (
            <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${accent.badge}`}>
              <CheckCircle2 size={11} />
              <span>Ditandatangani</span>
            </span>
          )}
          {!disabled && savedSignature && !value && (
            <button
              type="button"
              onClick={handleUseSaved}
              className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg border transition-all ${accent.btn}`}
            >
              <Sparkles size={12} />
              <span>Guna Sign Tersimpan</span>
            </button>
          )}
        </div>
      </div>

      {/* Preview Mode when signature already exists & not actively redrawing */}
      {value && !isEditingCanvas ? (
        <div className="bg-white rounded-xl border border-slate-200 p-3 flex flex-col items-center justify-center gap-2">
          <div className="w-full max-w-sm h-24 flex items-center justify-center border-b border-dashed border-slate-300 pb-1">
            <img
              src={value}
              alt={label}
              className="max-h-20 max-w-full object-contain"
            />
          </div>
          {!disabled && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMode('draw');
                  setIsEditingCanvas(true);
                  setHasStrokes(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1"
              >
                <PenTool size={12} />
                <span>Lukis Semula</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1"
              >
                <Upload size={12} />
                <span>Muat Naik Baru</span>
              </button>
              <button
                type="button"
                onClick={clearCanvas}
                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold flex items-center gap-1"
              >
                <Trash2 size={12} />
                <span>Padam</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2.5">
          {/* Mode Switcher */}
          {!disabled && (
            <div className="inline-flex bg-white p-1 rounded-xl border border-slate-200 gap-1">
              <button
                type="button"
                onClick={() => setMode('draw')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all ${
                  mode === 'draw' ? accent.tabActive : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <PenTool size={12} />
                <span>Lukis Sign Digital</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('upload')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition-all ${
                  mode === 'upload' ? accent.tabActive : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Upload size={12} />
                <span>Muat Naik Gambar Sign</span>
              </button>
            </div>
          )}

          {disabled ? (
            <div className="bg-slate-100 rounded-xl border border-slate-200 p-4 text-center text-xs text-slate-500">
              Tiada tandatangan digital direkodkan.
            </div>
          ) : mode === 'draw' ? (
            <div className="space-y-2">
              <div className="relative bg-white rounded-xl border-2 border-dashed border-slate-300 overflow-hidden">
                <canvas
                  ref={canvasRef}
                  width={520}
                  height={160}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finalizeStroke}
                  onPointerLeave={finalizeStroke}
                  onPointerCancel={finalizeStroke}
                  className="w-full h-32 touch-none cursor-crosshair block"
                />
                {!hasStrokes && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-slate-400">
                    <span className="text-xs font-semibold">Lukis tandatangan anda di ruangan ini</span>
                    <span className="text-[10px]">Sokongan tetikus, jari atau pen digital</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-slate-500">
                  {hasStrokes ? 'Tekan "Simpan Tandatangan" untuk meletakkan sign pada ruangan borang.' : 'Atau tukar ke tab "Muat Naik Gambar Sign" untuk upload fail PNG/JPG.'}
                </span>
                <div className="flex items-center gap-1.5">
                  {hasStrokes && (
                    <button
                      type="button"
                      onClick={handleConfirmDrawnSignature}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 shadow-xs"
                    >
                      <CheckCircle2 size={12} />
                      <span>Simpan Tandatangan</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={clearCanvas}
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-[11px] font-bold flex items-center gap-1"
                  >
                    <RotateCcw size={12} />
                    <span>Padam</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-xl border-2 border-dashed border-slate-300 p-5 text-center space-y-2">
              <Upload size={22} className="mx-auto text-slate-400" />
              <p className="text-xs font-bold text-slate-700">
                Muat naik imej tandatangan digital (PNG berlatar lutsinar disyorkan, atau JPG)
              </p>
              <p className="text-[10px] text-slate-500">
                Saiz imej akan dilaraskan secara automatik untuk paparan kemas pada PDF penilaian rasmi UTeM.
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className={`mt-1 px-4 py-2 rounded-xl text-xs font-bold border transition-all inline-flex items-center gap-1.5 ${accent.btn}`}
              >
                <Upload size={14} />
                <span>Pilih Fail Tandatangan</span>
              </button>
            </div>
          )}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={handleUploadFile}
        className="hidden"
      />
    </div>
  );
};
