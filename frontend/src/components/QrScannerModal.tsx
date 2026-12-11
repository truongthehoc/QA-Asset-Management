import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import axios from 'axios';
import {
  X,
  QrCode,
  Camera,
  RefreshCw,
  Flashlight,
  ImagePlus,
  Search,
  AlertCircle,
  HardDrive,
  Building2,
  UserCheck,
  MapPin,
  Cpu,
  Calendar,
  ShieldCheck,
  ArrowLeftRight,
  Wrench,
  ExternalLink,
  ScanLine,
  Battery,
  Wifi,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { AssetStatusBadge, AgentStatusBadge } from './UiPrimitives';
import { formatDate, formatDateTime, formatVnd, resolveAgentStatus } from '../utils/format';

export function extractAssetCodeFromQr(rawInput?: string | null): string {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';

  const qrMatch = raw.match(/\/qr\/([^/?#\s]+)/i);
  if (qrMatch?.[1]) {
    try {
      return decodeURIComponent(qrMatch[1]).trim();
    } catch {
      return qrMatch[1].trim();
    }
  }

  const assetMatch = raw.match(/\/assets\/([^/?#\s]+)/i);
  if (assetMatch?.[1] && assetMatch[1].toLowerCase() !== 'new') {
    try {
      return decodeURIComponent(assetMatch[1]).trim();
    } catch {
      return assetMatch[1].trim();
    }
  }

  if (/^ITAM:/i.test(raw)) {
    return raw.replace(/^ITAM:/i, '').trim();
  }

  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw;
  }
}

async function decodeQrFromImageSource(img: HTMLImageElement): Promise<string | null> {
  // 1. Try hardware-accelerated BarcodeDetector if available
  const BarcodeDetectorCtor = (window as any).BarcodeDetector;
  if (BarcodeDetectorCtor) {
    try {
      const detector = new BarcodeDetectorCtor({ formats: ['qr_code'] });
      const results = await detector.detect(img);
      if (results && results.length > 0 && results[0].rawValue) {
        return String(results[0].rawValue).trim();
      }
    } catch {
      // Fall back to jsQR canvas passes
    }
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) return null;

  // Multi-scale full-frame passes (handles high-megapixel phone camera captures)
  for (const maxDim of [1280, 860, 540]) {
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(64, Math.round(srcW * scale));
    const h = Math.max(64, Math.round(srcH * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const hit = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
    if (hit?.data?.trim()) {
      return hit.data.trim();
    }
  }

  // Center-crop pass (when small 62x29mm QR sticker sits in middle of a wide 12MP photo)
  for (const cropRatio of [0.65, 0.45]) {
    const cropW = Math.round(srcW * cropRatio);
    const cropH = Math.round(srcH * cropRatio);
    const sx = Math.round((srcW - cropW) / 2);
    const sy = Math.round((srcH - cropH) / 2);
    const outW = Math.min(900, cropW);
    const outH = Math.round((cropH / cropW) * outW);
    if (outW >= 80 && outH >= 80) {
      canvas.width = outW;
      canvas.height = outH;
      ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, outW, outH);
      const imageData = ctx.getImageData(0, 0, outW, outH);
      const hit = jsQR(imageData.data, outW, outH, { inversionAttempts: 'attemptBoth' });
      if (hit?.data?.trim()) {
        return hit.data.trim();
      }
    }
  }

  return null;
}

export interface QrScannerModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * 'auth'   : Logged-in mode — fetches full device details via /api/v1/assets/lookup-qr
   * 'public' : Unauthenticated mode (e.g. from LoginPage) — fetches /api/v1/public/assets/:code
   * 'pick'   : Custom callback mode (e.g. Inventory session check-in)
   */
  mode?: 'auth' | 'public' | 'pick';
  title?: string;
  onPickedCode?: (extractedCode: string, rawQrValue: string) => void | Promise<void>;
}

export const QrScannerModal: React.FC<QrScannerModalProps> = ({
  open,
  onClose,
  mode = 'auth',
  title,
  onPickedCode,
}) => {
  const navigate = useNavigate();
  const { user, can } = useAuth();

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const busyLockRef = useRef<boolean>(false);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [manualCode, setManualCode] = useState('');
  const [loadingAsset, setLoadingAsset] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [scannedCode, setScannedCode] = useState('');
  const [assetData, setAssetData] = useState<any | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setTorchSupported(false);
    setTorchOn(false);
  }, []);

  const handleResolvedQr = useCallback(
    async (rawValue: string) => {
      if (busyLockRef.current) return;
      const extracted = extractAssetCodeFromQr(rawValue);
      if (!extracted) return;

      busyLockRef.current = true;
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          navigator.vibrate(60);
        }
      } catch {
        // ignore
      }

      stopCamera();
      setScannedCode(extracted);
      setLookupError('');

      if (mode === 'pick' && onPickedCode) {
        try {
          await onPickedCode(extracted, rawValue);
          onClose();
        } catch (err: any) {
          setLookupError(err?.message || 'Không thể xử lý mã QR vừa quét.');
        } finally {
          busyLockRef.current = false;
        }
        return;
      }

      setLoadingAsset(true);
      try {
        if (mode === 'auth' && user) {
          const res = await api.get('/assets/lookup-qr', { params: { code: rawValue } });
          setAssetData(res.data);
        } else {
          const res = await axios.get(`/api/v1/public/assets/${encodeURIComponent(extracted)}`);
          setAssetData(res.data);
        }
      } catch (err: any) {
        setAssetData(null);
        setLookupError(
          err.response?.data?.message || `Không tìm thấy thông tin thiết bị khớp với mã "${extracted}".`,
        );
      } finally {
        setLoadingAsset(false);
        busyLockRef.current = false;
      }
    },
    [mode, onClose, onPickedCode, stopCamera, user],
  );

  const startCamera = useCallback(
    async (preferredFacing: 'environment' | 'user') => {
      stopCamera();
      setCameraError('');

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        const insecureHint =
          typeof window !== 'undefined' && !window.isSecureContext
            ? 'Trình duyệt di động yêu cầu kết nối HTTPS để xem camera trực tiếp. Bạn hãy bấm nút "Chụp ảnh mã QR bằng Camera" bên dưới để quét ngay!'
            : 'Thiết bị hoặc trình duyệt này không hỗ trợ mở luồng Camera trực tiếp. Hãy dùng nút "Chụp ảnh mã QR" hoặc nhập mã bên dưới.';
        setCameraError(insecureHint);
        return;
      }

      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            audio: false,
            video: {
              facingMode: { ideal: preferredFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }

        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stopCamera();
          return;
        }

        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', 'true');
        await videoEl.play();
        setCameraReady(true);

        // Detect torch capability on mobile rear camera
        const track = stream.getVideoTracks()[0];
        if (track && typeof (track as any).getCapabilities === 'function') {
          try {
            const caps = (track as any).getCapabilities();
            if (caps && 'torch' in caps) {
              setTorchSupported(true);
            }
          } catch {
            // ignore
          }
        }

        const BarcodeDetectorCtor = (window as any).BarcodeDetector;
        const nativeDetector = BarcodeDetectorCtor
          ? (() => {
              try {
                return new BarcodeDetectorCtor({ formats: ['qr_code'] });
              } catch {
                return null;
              }
            })()
          : null;

        let frameBusy = false;
        scanTimerRef.current = window.setInterval(async () => {
          if (frameBusy || busyLockRef.current) return;
          const v = videoRef.current;
          if (!v || v.readyState < 2 || !v.videoWidth || !v.videoHeight) return;

          frameBusy = true;
          try {
            if (nativeDetector) {
              try {
                const hits = await nativeDetector.detect(v);
                if (hits && hits.length > 0 && hits[0].rawValue) {
                  await handleResolvedQr(String(hits[0].rawValue));
                  return;
                }
              } catch {
                // Fallback to jsQR below
              }
            }

            const canvas = canvasRef.current;
            if (!canvas) return;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (!ctx) return;

            const maxDim = 640;
            const scale = Math.min(1, maxDim / Math.max(v.videoWidth, v.videoHeight));
            const w = Math.max(64, Math.round(v.videoWidth * scale));
            const h = Math.max(64, Math.round(v.videoHeight * scale));
            if (canvas.width !== w) canvas.width = w;
            if (canvas.height !== h) canvas.height = h;

            ctx.drawImage(v, 0, 0, w, h);
            const imgData = ctx.getImageData(0, 0, w, h);
            const code = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
            if (code?.data?.trim()) {
              await handleResolvedQr(code.data.trim());
            }
          } finally {
            frameBusy = false;
          }
        }, 150);
      } catch (err: any) {
        const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
        setCameraError(
          denied
            ? 'Bạn chưa cấp quyền truy cập Camera cho trình duyệt. Hãy cho phép quyền Camera hoặc bấm "Chụp ảnh mã QR" bên dưới.'
            : 'Không thể khởi động Camera trực tiếp. Bạn có thể bấm "Chụp ảnh mã QR" hoặc nhập mã tài sản để tra cứu.',
        );
      }
    },
    [handleResolvedQr, stopCamera],
  );

  useEffect(() => {
    if (!open) {
      stopCamera();
      setAssetData(null);
      setLookupError('');
      setScannedCode('');
      setManualCode('');
      busyLockRef.current = false;
      return;
    }
    startCamera(facingMode);
    return () => {
      stopCamera();
    };
  }, [open]);

  const handleSwitchCamera = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    startCamera(next);
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()?.[0];
    if (!track) return;
    const next = !torchOn;
    try {
      await (track as any).applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch {
      // ignore if device rejects torch toggle
    }
  };

  const handlePhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLookupError('');
    setLoadingAsset(true);
    const objUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Không thể đọc ảnh vừa chụp.'));
        el.src = objUrl;
      });
      const decoded = await decodeQrFromImageSource(img);
      setLoadingAsset(false);
      if (!decoded) {
        setLookupError('Không nhận diện được mã QR trong ảnh. Vui lòng chụp rõ nét và gần tem QR hơn.');
        return;
      }
      await handleResolvedQr(decoded);
    } catch (err: any) {
      setLoadingAsset(false);
      setLookupError(err?.message || 'Lỗi xử lý ảnh mã QR.');
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    await handleResolvedQr(manualCode.trim());
  };

  const handleScanAnother = () => {
    setAssetData(null);
    setLookupError('');
    setScannedCode('');
    setManualCode('');
    busyLockRef.current = false;
    startCamera(facingMode);
  };

  if (!open) return null;

  const isShowingResult = Boolean(assetData) || Boolean(lookupError) || loadingAsset;
  const agent = assetData?.agents?.[0] || null;
  const latestSnap = agent?.snapshots?.[0] || null;

  const cpuText =
    latestSnap?.processors?.map((p: any) => p.name).filter(Boolean).join('; ') ||
    assetData?.specsSummary?.cpu ||
    '';
  const ramText =
    latestSnap?.totalRamGb != null
      ? `${latestSnap.totalRamGb} GB`
      : assetData?.specsSummary?.ram || '';
  const diskText =
    latestSnap?.disks?.map((d: any) => `${d.model} (${d.sizeGb} GB)`).filter(Boolean).join(', ') ||
    assetData?.specsSummary?.disk ||
    '';
  const osText = latestSnap?.operatingSystem
    ? `${latestSnap.operatingSystem.productName} ${latestSnap.operatingSystem.version || ''}`.trim()
    : agent?.osSummary || assetData?.specsSummary?.os || '';
  const battery = latestSnap?.battery || null;

  const holderText = assetData?.assignedEmployee
    ? `${assetData.assignedEmployee.code ? `${assetData.assignedEmployee.code} — ` : ''}${assetData.assignedEmployee.fullName}`
    : assetData?.assignedUserName || 'Chưa cấp phát';
  const locationText = [assetData?.location?.name, assetData?.locationDetail].filter(Boolean).join(' · ') || '—';

  return createPortal(
    <div className="fixed inset-0 !m-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/75 backdrop-blur-[2px] p-0 sm:p-4 overflow-y-auto">
      <div className="w-full max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-slate-200 shadow-2xl overflow-hidden max-h-[94vh] flex flex-col">
        {/* Header */}
        <div className="px-4 py-3.5 bg-rail text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <QrCode className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold text-white truncate">
                {title || 'Quét mã QR tài sản'}
              </h2>
              <p className="text-[11px] text-white/80 truncate">
                Đưa camera vào tem QR dán trên thiết bị để xem ngay thông tin
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 shrink-0"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 overflow-y-auto space-y-4 flex-1">
          {/* Hidden canvas & photo capture input */}
          <canvas ref={canvasRef} className="hidden" />
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handlePhotoFile}
          />

          {/* CAMERA VIEWPORT (shown while scanning) */}
          {!isShowingResult && (
            <>
              <div className="relative rounded-xl overflow-hidden bg-slate-950 aspect-[4/3] sm:aspect-video flex items-center justify-center border border-slate-800">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`w-full h-full object-cover ${cameraReady ? 'opacity-100' : 'opacity-0'}`}
                />

                {/* Viewfinder Targeting Frame */}
                {cameraReady && (
                  <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4">
                    <div className="relative w-52 h-52 sm:w-56 sm:h-56 max-w-[75%] max-h-[75%]">
                      <span className="absolute top-0 left-0 w-7 h-7 border-t-4 border-l-4 border-cyan-400 rounded-tl-lg" />
                      <span className="absolute top-0 right-0 w-7 h-7 border-t-4 border-r-4 border-cyan-400 rounded-tr-lg" />
                      <span className="absolute bottom-0 left-0 w-7 h-7 border-b-4 border-l-4 border-cyan-400 rounded-bl-lg" />
                      <span className="absolute bottom-0 right-0 w-7 h-7 border-b-4 border-r-4 border-cyan-400 rounded-br-lg" />
                      <div className="absolute inset-x-2 top-1/2 -translate-y-1/2 h-0.5 bg-gradient-to-r from-transparent via-cyan-300 to-transparent shadow-[0_0_10px_#22d3ee] animate-pulse" />
                    </div>
                    <span className="mt-3 px-3 py-1 rounded-full bg-slate-950/70 text-[11px] font-medium text-white/95 border border-white/15">
                      Căn chỉnh mã QR nằm gọn trong khung ngắm
                    </span>
                  </div>
                )}

                {/* Loading / Fallback message inside viewport */}
                {!cameraReady && !cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/85 text-xs p-4 text-center">
                    <Camera className="w-7 h-7 text-cyan-300 animate-pulse" />
                    <span>Đang khởi động Camera thiết bị...</span>
                  </div>
                )}

                {cameraError && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center bg-slate-900/95">
                    <div className="w-11 h-11 rounded-full bg-amber-500/20 text-amber-300 flex items-center justify-center">
                      <Camera className="w-5 h-5" />
                    </div>
                    <p className="text-xs text-slate-200 leading-relaxed max-w-xs">{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => photoInputRef.current?.click()}
                      className="btn-primary text-xs py-2 px-4 shadow-md"
                    >
                      <Camera className="w-4 h-4" /> Chụp ảnh mã QR bằng Camera
                    </button>
                  </div>
                )}

                {/* Floating Camera Controls (Switch Cam & Torch) */}
                {cameraReady && (
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    {torchSupported && (
                      <button
                        type="button"
                        onClick={handleToggleTorch}
                        className={`p-2 rounded-full backdrop-blur-md border text-xs transition-colors ${
                          torchOn
                            ? 'bg-amber-400 text-slate-950 border-amber-300'
                            : 'bg-slate-900/65 text-white border-white/20 hover:bg-slate-900/85'
                        }`}
                        title={torchOn ? 'Tắt đèn Flash' : 'Bật đèn Flash'}
                      >
                        <Flashlight className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleSwitchCamera}
                      className="p-2 rounded-full bg-slate-900/65 hover:bg-slate-900/85 text-white border border-white/20 backdrop-blur-md"
                      title="Đổi camera Trước / Sau"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Quick Photo Capture + Manual Code Fallback */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  className="btn-secondary w-full justify-center py-2 text-xs border-sky-200 bg-sky-50/70 text-brand hover:bg-sky-100/70"
                >
                  <ImagePlus className="w-4 h-4" />
                  Chụp ảnh / Chọn ảnh tem QR từ điện thoại
                </button>

                <form onSubmit={handleManualSubmit} className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      placeholder="Hoặc nhập mã tài sản / số Serial..."
                      className="input-field pl-8 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!manualCode.trim()}
                    className="btn-primary text-xs px-3.5 shrink-0"
                  >
                    Tra cứu
                  </button>
                </form>
              </div>
            </>
          )}

          {/* LOADING STATE */}
          {loadingAsset && (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-center">
              <RefreshCw className="w-7 h-7 text-brand animate-spin" />
              <div className="text-sm font-semibold text-ink-primary">
                Đang tải thông tin thiết bị {scannedCode ? `"${scannedCode}"` : ''}...
              </div>
            </div>
          )}

          {/* ERROR STATE */}
          {!loadingAsset && lookupError && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 p-5 text-center space-y-3">
              <div className="w-11 h-11 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="text-sm font-semibold text-red-900">Không tìm thấy thiết bị</div>
              <p className="text-xs text-red-700">{lookupError}</p>
              <div className="pt-1 flex justify-center gap-2">
                <button type="button" onClick={handleScanAnother} className="btn-primary text-xs">
                  <ScanLine className="w-4 h-4" /> Quét lại mã khác
                </button>
              </div>
            </div>
          )}

          {/* RESOLVED DEVICE INFORMATION CARD */}
          {!loadingAsset && assetData && (
            <div className="space-y-3.5">
              {/* Top Device Identity Banner */}
              <div className="rounded-xl bg-gradient-to-br from-[#005879] via-[#006E96] to-[#0086b3] text-white p-4 shadow-sm space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-sky-100/90 font-semibold">
                      Mã tài sản đã quét
                    </div>
                    <div className="font-mono text-lg font-bold tracking-tight break-all">
                      {assetData.assetCode}
                    </div>
                  </div>
                  <div className="shrink-0">
                    <AssetStatusBadge status={assetData.status} />
                  </div>
                </div>

                <div className="text-sm font-semibold text-white leading-snug">{assetData.name}</div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-sky-100 pt-0.5">
                  {assetData.assetType?.name && (
                    <span className="inline-flex items-center gap-1">
                      <HardDrive className="w-3.5 h-3.5" />
                      {assetData.category?.name ? `${assetData.category.name} · ` : ''}
                      {assetData.assetType.name}
                    </span>
                  )}
                  {(assetData.manufacturer || assetData.model) && (
                    <span>• {[assetData.manufacturer, assetData.model].filter(Boolean).join(' ')}</span>
                  )}
                </div>
              </div>

              {/* Allocation & Location */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <span className="text-ink-muted inline-flex items-center gap-1.5 shrink-0">
                    <Building2 className="w-3.5 h-3.5 text-brand" /> Phòng ban sử dụng
                  </span>
                  <span className="font-semibold text-ink-primary text-right">
                    {assetData.usingDepartment?.name || 'Kho / Chưa phân bổ'}
                  </span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-ink-muted inline-flex items-center gap-1.5 shrink-0">
                    <UserCheck className="w-3.5 h-3.5 text-brand" /> Người sử dụng
                  </span>
                  <span className="font-semibold text-ink-primary text-right">{holderText}</span>
                </div>
                <div className="flex items-start justify-between gap-3">
                  <span className="text-ink-muted inline-flex items-center gap-1.5 shrink-0">
                    <MapPin className="w-3.5 h-3.5 text-brand" /> Vị trí đặt máy
                  </span>
                  <span className="font-medium text-ink-primary text-right">{locationText}</span>
                </div>
              </div>

              {/* Identification & Hardware Configuration */}
              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 px-3.5 text-xs">
                {assetData.serialNumber && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted">Số Serial (S/N)</span>
                    <span className="font-mono font-semibold text-ink-primary text-right">
                      {assetData.serialNumber}
                    </span>
                  </div>
                )}
                {assetData.hostname && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted">Hostname</span>
                    <span className="font-mono font-medium text-ink-primary text-right">
                      {assetData.hostname}
                    </span>
                  </div>
                )}
                {agent && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted inline-flex items-center gap-1">
                      <Wifi className="w-3.5 h-3.5 text-teal-600" /> Windows Agent
                    </span>
                    <div className="flex items-center gap-2">
                      {agent.lastIpAddress && (
                        <span className="font-mono text-[11px] text-ink-muted">{agent.lastIpAddress}</span>
                      )}
                      <AgentStatusBadge status={resolveAgentStatus(agent)} />
                    </div>
                  </div>
                )}
                {cpuText && (
                  <div className="py-2 flex items-start justify-between gap-3">
                    <span className="text-ink-muted inline-flex items-center gap-1 shrink-0">
                      <Cpu className="w-3.5 h-3.5 text-indigo-600" /> Vi xử lý (CPU)
                    </span>
                    <span className="font-medium text-ink-primary text-right">{cpuText}</span>
                  </div>
                )}
                {ramText && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted">Bộ nhớ RAM</span>
                    <span className="font-mono font-semibold text-indigo-700">{ramText}</span>
                  </div>
                )}
                {diskText && (
                  <div className="py-2 flex items-start justify-between gap-3">
                    <span className="text-ink-muted shrink-0">Ổ đĩa lưu trữ</span>
                    <span className="font-medium text-ink-primary text-right">{diskText}</span>
                  </div>
                )}
                {battery && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted inline-flex items-center gap-1">
                      <Battery className="w-3.5 h-3.5 text-amber-600" /> Pin Laptop
                    </span>
                    <span className="font-mono text-ink-primary text-right">
                      {battery.chargePercent != null ? `${battery.chargePercent}%` : '—'}
                      {battery.wearLevelPercent != null ? ` · Chai ${Number(battery.wearLevelPercent).toFixed(1)}%` : ''}
                    </span>
                  </div>
                )}
                {osText && (
                  <div className="py-2 flex items-start justify-between gap-3">
                    <span className="text-ink-muted shrink-0">Hệ điều hành</span>
                    <span className="font-medium text-ink-primary text-right">{osText}</span>
                  </div>
                )}
                {assetData.handoverDate && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" /> Ngày bàn giao
                    </span>
                    <span className="font-medium text-ink-primary">{formatDate(assetData.handoverDate)}</span>
                  </div>
                )}
                {assetData.purchase?.warrantyEndDate && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Hạn bảo hành
                    </span>
                    <span className="font-medium text-ink-primary">
                      {formatDate(assetData.purchase.warrantyEndDate)}
                    </span>
                  </div>
                )}
                {mode === 'auth' && assetData.purchase?.purchasePrice != null && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <span className="text-ink-muted">Nguyên giá mua</span>
                    <span className="font-mono font-semibold text-ink-primary">
                      {formatVnd(assetData.purchase.purchasePrice)}
                    </span>
                  </div>
                )}
                {agent?.lastHeartbeatAt && (
                  <div className="py-2 flex items-center justify-between gap-3 text-[11px]">
                    <span className="text-ink-muted">Đồng bộ Agent gần nhất</span>
                    <span className="text-ink-secondary">{formatDateTime(agent.lastHeartbeatAt)}</span>
                  </div>
                )}
              </div>

              {/* Mobile Quick Actions */}
              <div className="space-y-2 pt-1">
                {user ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        navigate(`/assets/${assetData.id}`);
                      }}
                      className="btn-primary w-full justify-center py-2.5 text-xs sm:text-sm font-semibold"
                    >
                      <ExternalLink className="w-4 h-4" /> Xem hồ sơ thiết bị chi tiết
                    </button>

                    <div className="grid grid-cols-2 gap-2">
                      {can('transfers.manage') && assetData.status !== 'DISPOSED' && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            navigate(`/transfers/new?assetId=${assetData.id}`);
                          }}
                          className="btn-secondary justify-center py-2 text-xs text-brand border-sky-200 bg-sky-50/70"
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" /> Bàn giao / Chuyển
                        </button>
                      )}
                      {can('maintenance.manage') && assetData.status !== 'DISPOSED' && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            navigate(`/maintenance/new?assetId=${assetData.id}`);
                          }}
                          className="btn-secondary justify-center py-2 text-xs text-amber-800 border-amber-200 bg-amber-50/70"
                        >
                          <Wrench className="w-3.5 h-3.5" /> Lập phiếu bảo trì
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(`/qr/${encodeURIComponent(assetData.assetCode)}`);
                    }}
                    className="btn-primary w-full justify-center py-2.5 text-xs sm:text-sm font-semibold"
                  >
                    <ExternalLink className="w-4 h-4" /> Mở thẻ thông tin tài sản
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleScanAnother}
                  className="btn-secondary w-full justify-center py-2 text-xs"
                >
                  <ScanLine className="w-4 h-4 text-brand" /> Quét tiếp thiết bị khác
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};
