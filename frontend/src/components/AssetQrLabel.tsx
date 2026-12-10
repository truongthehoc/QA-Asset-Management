import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, ExternalLink, RotateCw, SlidersHorizontal } from 'lucide-react';
import { Modal } from './UiPrimitives';
import { formatDate } from '../utils/format';
import { printThermalLabel } from '../utils/print';

export type QrLabelLayout = 'auto' | 'horizontal' | 'vertical';

export interface QrLabelConfig {
  labelTitle: string;
  sizePx: number;
  fields: string[];
  paperPreset?: string;
  widthMm?: number;
  heightMm?: number;
  layout?: QrLabelLayout;
}

export interface ThermalLabelPreset {
  id: string;
  label: string;
  group: 'Brother QL-800 / QL-Series' | 'Máy in tem nhiệt khác' | 'Tùy chỉnh';
  widthMm: number;
  heightMm: number;
  defaultLayout: 'horizontal' | 'vertical';
  hint: string;
}

export const THERMAL_LABEL_PRESETS: ThermalLabelPreset[] = [
  {
    id: 'brother-62x29',
    label: 'Brother QL-800 — 62 × 29 mm (DK-11209 / Cuộn 62mm DK-22205)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 62,
    heightMm: 29,
    defaultLayout: 'horizontal',
    hint: 'Khổ tem tài sản chuẩn thông dụng nhất trên Brother QL-800 (cuộn rộng 62mm).',
  },
  {
    id: 'brother-62x40',
    label: 'Brother QL-800 — 62 × 40 mm (Cuộn liên tục 62mm DK-22205)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 62,
    heightMm: 40,
    defaultLayout: 'horizontal',
    hint: 'Cuộn liên tục 62mm cắt tự động 40mm — hiển thị thoải mái nhiều dòng thông tin.',
  },
  {
    id: 'brother-62x50',
    label: 'Brother QL-800 — 62 × 50 mm (Cuộn liên tục 62mm DK-22205)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 62,
    heightMm: 50,
    defaultLayout: 'horizontal',
    hint: 'Cuộn liên tục 62mm cắt 50mm.',
  },
  {
    id: 'brother-62x62',
    label: 'Brother QL-800 — 62 × 62 mm Tem vuông (Cuộn 62mm DK-22205)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 62,
    heightMm: 62,
    defaultLayout: 'vertical',
    hint: 'Tem vuông trên cuộn 62mm — mã QR nằm trên, thông tin nằm dưới.',
  },
  {
    id: 'brother-90x29',
    label: 'Brother QL-800 — 90 × 29 mm (DK-11201 Tem cắt sẵn 29×90)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 90,
    heightMm: 29,
    defaultLayout: 'horizontal',
    hint: 'Nhãn cắt sẵn DK-11201 (29×90mm). Bật "Xoay 90°" nếu driver máy in để hướng Dọc 29×90.',
  },
  {
    id: 'brother-90x38',
    label: 'Brother QL-800 — 90 × 38 mm (DK-11208 Tem lớn 38×90)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 90,
    heightMm: 38,
    defaultLayout: 'horizontal',
    hint: 'Nhãn cắt sẵn DK-11208 (38×90mm). Bật "Xoay 90°" nếu driver máy in để hướng Dọc 38×90.',
  },
  {
    id: 'brother-62x100',
    label: 'Brother QL-800 — 62 × 100 mm (DK-11202 Tem lớn)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 62,
    heightMm: 100,
    defaultLayout: 'vertical',
    hint: 'Nhãn lớn DK-11202 (62×100mm) bố cục dọc.',
  },
  {
    id: 'brother-54x17',
    label: 'Brother QL-800 — 54 × 17 mm (DK-11204 Tem nhỏ 17×54)',
    group: 'Brother QL-800 / QL-Series',
    widthMm: 54,
    heightMm: 17,
    defaultLayout: 'horizontal',
    hint: 'Tem nhỏ gọn gắn thiết bị ngoại vi / phụ kiện.',
  },
  {
    id: 'thermal-50x30',
    label: 'Tem nhiệt 50 × 30 mm (Xprinter / Godex / Zebra)',
    group: 'Máy in tem nhiệt khác',
    widthMm: 50,
    heightMm: 30,
    defaultLayout: 'horizontal',
    hint: 'Khổ giấy decal nhiệt 50×30mm phổ biến.',
  },
  {
    id: 'thermal-60x40',
    label: 'Tem nhiệt 60 × 40 mm (Xprinter / Godex / Zebra)',
    group: 'Máy in tem nhiệt khác',
    widthMm: 60,
    heightMm: 40,
    defaultLayout: 'horizontal',
    hint: 'Khổ giấy decal nhiệt 60×40mm.',
  },
  {
    id: 'thermal-40x30',
    label: 'Tem nhiệt 40 × 30 mm',
    group: 'Máy in tem nhiệt khác',
    widthMm: 40,
    heightMm: 30,
    defaultLayout: 'horizontal',
    hint: 'Khổ giấy decal nhiệt nhỏ 40×30mm.',
  },
  {
    id: 'custom',
    label: 'Tùy chỉnh kích thước (Nhập Rộng × Cao mm)',
    group: 'Tùy chỉnh',
    widthMm: 62,
    heightMm: 29,
    defaultLayout: 'horizontal',
    hint: 'Nhập chính xác chiều rộng và chiều cao tem theo cuộn giấy đang lắp trong máy in.',
  },
];

export const DEFAULT_QR_CONFIG: QrLabelConfig = {
  labelTitle: 'TÀI SẢN',
  sizePx: 180,
  fields: ['assetCode', 'name', 'serialNumber', 'department', 'employee'],
  paperPreset: 'brother-62x29',
  widthMm: 62,
  heightMm: 29,
  layout: 'auto',
};

export const QR_FIELD_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'assetCode', label: 'Mã tài sản' },
  { key: 'name', label: 'Tên tài sản' },
  { key: 'assetType', label: 'Loại tài sản' },
  { key: 'serialNumber', label: 'Số Serial (S/N)' },
  { key: 'department', label: 'Phòng ban sử dụng' },
  { key: 'employee', label: 'Nhân viên sử dụng' },
  { key: 'location', label: 'Vị trí đặt máy' },
  { key: 'handoverDate', label: 'Ngày bàn giao' },
  { key: 'warrantyEndDate', label: 'Hạn bảo hành' },
];

export function resolvePresetDimensions(presetId?: string, fallbackW = 62, fallbackH = 29) {
  const found = THERMAL_LABEL_PRESETS.find((p) => p.id === presetId && p.id !== 'custom');
  if (found) {
    return { widthMm: found.widthMm, heightMm: found.heightMm, preset: found };
  }
  return {
    widthMm: Math.max(15, Number(fallbackW) || 62),
    heightMm: Math.max(15, Number(fallbackH) || 29),
    preset: THERMAL_LABEL_PRESETS.find((p) => p.id === 'custom')!,
  };
}

/**
 * Pure millimeter-accurate Thermal QR Label Sticker.
 * Uses inline physical units (mm / pt / #000000) so on-screen preview and isolated thermal printer output
 * (Brother QL-800, Zebra, Xprinter, etc.) match 1:1 with zero dithering or page overflow.
 */
export const AssetQrLabel: React.FC<{
  asset: any;
  config?: QrLabelConfig;
  widthMm?: number;
  heightMm?: number;
  layout?: QrLabelLayout;
  showBorder?: boolean;
  forPrint?: boolean;
}> = ({ asset, config, widthMm, heightMm, layout, showBorder = false, forPrint = false }) => {
  const cfg = config || DEFAULT_QR_CONFIG;
  const presetDims = resolvePresetDimensions(cfg.paperPreset, cfg.widthMm, cfg.heightMm);
  const wMm = Math.max(15, Math.min(200, Number(widthMm ?? cfg.widthMm ?? presetDims.widthMm) || 62));
  const hMm = Math.max(15, Math.min(200, Number(heightMm ?? cfg.heightMm ?? presetDims.heightMm) || 29));

  const reqLayout = layout || cfg.layout || 'auto';
  const effectiveLayout: 'horizontal' | 'vertical' =
    reqLayout === 'horizontal' || reqLayout === 'vertical'
      ? reqLayout
      : wMm >= hMm * 1.15
        ? 'horizontal'
        : 'vertical';

  const fieldSet = new Set(cfg.fields && cfg.fields.length > 0 ? cfg.fields : DEFAULT_QR_CONFIG.fields);
  const qrUrl = `${window.location.origin}/qr/${encodeURIComponent(asset.assetCode || '')}`;

  const employeeName = asset.assignedEmployee
    ? `${asset.assignedEmployee.code ? `${asset.assignedEmployee.code} - ` : ''}${asset.assignedEmployee.fullName}`
    : asset.assignedUserName || '';
  const deptName = asset.usingDepartment?.name || '';
  const locText = [asset.location?.name, asset.locationDetail].filter(Boolean).join(' · ');

  const metaLines: string[] = [];
  if (fieldSet.has('assetType') && asset.assetType?.name) metaLines.push(`Loại: ${asset.assetType.name}`);
  if (fieldSet.has('serialNumber') && asset.serialNumber) metaLines.push(`SN: ${asset.serialNumber}`);
  if (fieldSet.has('department')) metaLines.push(`PB: ${deptName || 'Kho / Chưa phân bổ'}`);
  if (fieldSet.has('employee') && employeeName) metaLines.push(`NV: ${employeeName}`);
  if (fieldSet.has('location') && locText) metaLines.push(`VT: ${locText}`);
  if (fieldSet.has('handoverDate') && asset.handoverDate) metaLines.push(`BG: ${formatDate(asset.handoverDate)}`);
  if (fieldSet.has('warrantyEndDate') && asset.purchase?.warrantyEndDate) {
    metaLines.push(`BH: ${formatDate(asset.purchase.warrantyEndDate)}`);
  }

  const titleText = cfg.labelTitle?.trim() || '';

  if (effectiveLayout === 'horizontal') {
    const padY = hMm <= 20 ? 1.0 : hMm <= 32 ? 1.6 : 2.2;
    const padX = wMm <= 45 ? 1.4 : 2.2;
    const innerH = Math.max(10, hMm - padY * 2);
    const qrMm = Math.max(11, Math.min(innerH - 0.6, wMm * 0.4));
    const qrPx = Math.round(qrMm * 3.78);

    const compact = hMm <= 22 || wMm <= 45;
    const roomy = hMm >= 38;
    const titlePt = compact ? 5.8 : roomy ? 7.5 : 6.6;
    const codePt = compact ? 7.5 : roomy ? 10.5 : 9.0;
    const namePt = compact ? 6.2 : roomy ? 8.2 : 7.2;
    const metaPt = compact ? 5.6 : roomy ? 7.2 : 6.4;
    const maxMetaCount = hMm <= 20 ? 1 : hMm <= 31 ? 3 : hMm <= 42 ? 5 : 7;

    return (
      <div
        style={{
          width: `${wMm}mm`,
          height: `${hMm}mm`,
          padding: `${padY}mm ${padX}mm`,
          backgroundColor: '#ffffff',
          color: '#000000',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          gap: `${compact ? 1.5 : 2.2}mm`,
          overflow: 'hidden',
          boxSizing: 'border-box',
          border: showBorder
            ? '0.35mm solid #000000'
            : forPrint
              ? 'none'
              : '1px dashed #94a3b8',
          borderRadius: forPrint ? '0' : '4px',
          fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif",
          textAlign: 'left',
        }}
      >
        <div
          style={{
            width: `${qrMm}mm`,
            height: `${qrMm}mm`,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: '#ffffff',
          }}
        >
          <QRCodeSVG
            value={qrUrl}
            size={qrPx}
            level="M"
            bgColor="#ffffff"
            fgColor="#000000"
            style={{ width: '100%', height: '100%', display: 'block' }}
          />
        </div>

        <div
          style={{
            flex: 1,
            minWidth: 0,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            overflow: 'hidden',
          }}
        >
          {titleText && (
            <div
              style={{
                fontSize: `${titlePt}pt`,
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                lineHeight: 1.15,
                borderBottom: '0.25mm solid #000000',
                paddingBottom: '0.4mm',
                marginBottom: '0.6mm',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {titleText}
            </div>
          )}

          {fieldSet.has('assetCode') && (
            <div
              style={{
                fontFamily: "Consolas, 'Courier New', monospace",
                fontSize: `${codePt}pt`,
                fontWeight: 800,
                lineHeight: 1.15,
                color: '#000000',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {asset.assetCode}
            </div>
          )}

          {fieldSet.has('name') && asset.name && (
            <div
              style={{
                fontSize: `${namePt}pt`,
                fontWeight: 700,
                lineHeight: 1.2,
                marginTop: '0.3mm',
                color: '#000000',
                display: '-webkit-box',
                WebkitLineClamp: roomy ? 2 : 1,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {asset.name}
            </div>
          )}

          {metaLines.slice(0, maxMetaCount).map((line, i) => (
            <div
              key={i}
              style={{
                fontSize: `${metaPt}pt`,
                fontWeight: 600,
                lineHeight: 1.22,
                marginTop: i === 0 ? '0.4mm' : '0.15mm',
                color: '#000000',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {line}
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Vertical / Square Sticker Layout
  const pad = 2.2;
  const availW = Math.max(15, wMm - pad * 2);
  const availH = Math.max(15, hMm - pad * 2);
  const qrMm = Math.max(16, Math.min(availW - 4, availH * 0.5));
  const qrPx = Math.round(qrMm * 3.78);
  const maxVerticalMeta = hMm >= 80 ? 7 : hMm >= 60 ? 4 : 2;

  return (
    <div
      style={{
        width: `${wMm}mm`,
        height: `${hMm}mm`,
        padding: `${pad}mm`,
        backgroundColor: '#ffffff',
        color: '#000000',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        boxSizing: 'border-box',
        border: showBorder
          ? '0.35mm solid #000000'
          : forPrint
            ? 'none'
            : '1px dashed #94a3b8',
        borderRadius: forPrint ? '0' : '4px',
        fontFamily: "'Segoe UI', Arial, Helvetica, sans-serif",
        textAlign: 'center',
      }}
    >
      {titleText && (
        <div
          style={{
            width: '100%',
            fontSize: '7.2pt',
            fontWeight: 800,
            textTransform: 'uppercase',
            letterSpacing: '0.05em',
            lineHeight: 1.15,
            borderBottom: '0.25mm solid #000000',
            paddingBottom: '0.6mm',
            marginBottom: '1.2mm',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {titleText}
        </div>
      )}

      <div
        style={{
          width: `${qrMm}mm`,
          height: `${qrMm}mm`,
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <QRCodeSVG
          value={qrUrl}
          size={qrPx}
          level="M"
          bgColor="#ffffff"
          fgColor="#000000"
          style={{ width: '100%', height: '100%', display: 'block' }}
        />
      </div>

      <div style={{ width: '100%', marginTop: '1.2mm', overflow: 'hidden' }}>
        {fieldSet.has('assetCode') && (
          <div
            style={{
              fontFamily: "Consolas, 'Courier New', monospace",
              fontSize: '10pt',
              fontWeight: 800,
              lineHeight: 1.2,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {asset.assetCode}
          </div>
        )}
        {fieldSet.has('name') && asset.name && (
          <div
            style={{
              fontSize: '7.5pt',
              fontWeight: 700,
              lineHeight: 1.2,
              marginTop: '0.3mm',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {asset.name}
          </div>
        )}
        {metaLines.slice(0, maxVerticalMeta).map((line, i) => (
          <div
            key={i}
            style={{
              fontSize: '6.8pt',
              fontWeight: 600,
              lineHeight: 1.22,
              marginTop: '0.2mm',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {line}
          </div>
        ))}
      </div>
    </div>
  );
};

interface SavedPrintPrefs {
  presetId: string;
  widthMm: number;
  heightMm: number;
  layout: QrLabelLayout;
  rotate90: boolean;
  showBorder: boolean;
}

const PREFS_STORAGE_KEY = 'itam_qr_thermal_prefs_v1';

/**
 * Dedicated Thermal QR Label Print Dialog supporting Brother QL-800 (DK rolls) & thermal barcode printers.
 */
export const QrLabelPrintModal: React.FC<{
  open: boolean;
  onClose: () => void;
  asset: any | null;
  config?: QrLabelConfig;
}> = ({ open, onClose, asset, config }) => {
  const cfg = config || DEFAULT_QR_CONFIG;
  const defaultDims = useMemo(
    () => resolvePresetDimensions(cfg.paperPreset || 'brother-62x29', cfg.widthMm, cfg.heightMm),
    [cfg.paperPreset, cfg.widthMm, cfg.heightMm],
  );

  const loadInitialPrefs = (): SavedPrintPrefs => {
    try {
      const raw = localStorage.getItem(PREFS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.presetId && Number(parsed.widthMm) >= 15 && Number(parsed.heightMm) >= 15) {
          return {
            presetId: parsed.presetId,
            widthMm: Number(parsed.widthMm),
            heightMm: Number(parsed.heightMm),
            layout: parsed.layout || 'auto',
            rotate90: Boolean(parsed.rotate90),
            showBorder: Boolean(parsed.showBorder),
          };
        }
      }
    } catch {
      // ignore
    }
    return {
      presetId: cfg.paperPreset || 'brother-62x29',
      widthMm: defaultDims.widthMm,
      heightMm: defaultDims.heightMm,
      layout: cfg.layout || 'auto',
      rotate90: false,
      showBorder: false,
    };
  };

  const [prefs, setPrefs] = useState<SavedPrintPrefs>(loadInitialPrefs);
  const [copies, setCopies] = useState<number>(1);
  const [printing, setPrinting] = useState(false);
  const printStickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setCopies(1);
    }
  }, [open, asset?.id]);

  const updatePrefs = (patch: Partial<SavedPrintPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handlePresetChange = (presetId: string) => {
    if (presetId === 'custom') {
      updatePrefs({ presetId: 'custom' });
      return;
    }
    const found = THERMAL_LABEL_PRESETS.find((p) => p.id === presetId);
    if (found) {
      updatePrefs({
        presetId: found.id,
        widthMm: found.widthMm,
        heightMm: found.heightMm,
        layout: found.defaultLayout,
      });
    }
  };

  const activePreset = useMemo(
    () => THERMAL_LABEL_PRESETS.find((p) => p.id === prefs.presetId) || THERMAL_LABEL_PRESETS[0],
    [prefs.presetId],
  );

  const handlePrint = async () => {
    if (!asset || !printStickerRef.current || printing) return;
    setPrinting(true);
    try {
      await printThermalLabel({
        labelInnerHtml: printStickerRef.current.innerHTML,
        widthMm: prefs.widthMm,
        heightMm: prefs.heightMm,
        copies,
        rotate90: prefs.rotate90,
        documentTitle: `Tem-QR-${asset.assetCode || 'TaiSan'}`,
      });
    } finally {
      setPrinting(false);
    }
  };

  if (!asset) return null;
  const qrUrl = `${window.location.origin}/qr/${encodeURIComponent(asset.assetCode || '')}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`In tem nhãn mã QR — ${asset.assetCode}`}
      subtitle="Tối ưu chuyên dụng cho máy in nhãn Brother QL-800 (DK-22205, DK-11209, DK-11201...) và các dòng máy in tem nhiệt."
      maxWidth="max-w-xl"
    >
      <div className="space-y-4">
        {/* Printer & Roll Size Configuration */}
        <div className="rounded-lg border border-sky-200/80 bg-sky-50/45 p-3.5 space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-950">
            <SlidersHorizontal className="w-3.5 h-3.5 text-brand" />
            <span>Thiết lập khổ giấy máy in tem (tự động lưu cho các lần in sau)</span>
          </div>

          <div>
            <label className="label-field">Khổ cuộn nhãn / Máy in tem</label>
            <select
              value={prefs.presetId}
              onChange={(e) => handlePresetChange(e.target.value)}
              className="input-field text-xs font-medium"
            >
              {(['Brother QL-800 / QL-Series', 'Máy in tem nhiệt khác', 'Tùy chỉnh'] as const).map((grp) => (
                <optgroup key={grp} label={grp}>
                  {THERMAL_LABEL_PRESETS.filter((p) => p.group === grp).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <p className="text-[11px] text-ink-muted mt-1">{activePreset.hint}</p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="label-field">Rộng (mm)</label>
              <input
                type="number"
                min={15}
                max={200}
                step={1}
                value={prefs.widthMm}
                onChange={(e) =>
                  updatePrefs({
                    presetId: 'custom',
                    widthMm: Math.max(15, Math.min(200, Number(e.target.value) || 62)),
                  })
                }
                className="input-field text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="label-field">Cao (mm)</label>
              <input
                type="number"
                min={15}
                max={200}
                step={1}
                value={prefs.heightMm}
                onChange={(e) =>
                  updatePrefs({
                    presetId: 'custom',
                    heightMm: Math.max(15, Math.min(200, Number(e.target.value) || 29)),
                  })
                }
                className="input-field text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label className="label-field">Bố cục tem</label>
              <select
                value={prefs.layout}
                onChange={(e) => updatePrefs({ layout: e.target.value as QrLabelLayout })}
                className="input-field text-xs"
              >
                <option value="auto">Tự động</option>
                <option value="horizontal">Ngang (QR trái)</option>
                <option value="vertical">Dọc (QR trên)</option>
              </select>
            </div>
            <div>
              <label className="label-field">Số lượng tem</label>
              <input
                type="number"
                min={1}
                max={50}
                value={copies}
                onChange={(e) => setCopies(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                className="input-field text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer text-ink-primary">
              <input
                type="checkbox"
                checked={prefs.rotate90}
                onChange={(e) => updatePrefs({ rotate90: e.target.checked })}
              />
              <span className="inline-flex items-center gap-1">
                <RotateCw className="w-3.5 h-3.5 text-brand" />
                Xoay 90° (khớp cuộn dọc 29×90 / 38×90 trên driver Brother)
              </span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer text-ink-primary">
              <input
                type="checkbox"
                checked={prefs.showBorder}
                onChange={(e) => updatePrefs({ showBorder: e.target.checked })}
              />
              <span>In viền khung tem</span>
            </label>
          </div>
        </div>

        {/* Live 1:1 Millimeter Sticker Preview */}
        <div className="rounded-lg border border-slate-200 bg-slate-100/80 p-4 flex flex-col items-center justify-center gap-2 overflow-x-auto">
          <div className="text-[11px] font-medium text-ink-secondary">
            Xem trước đúng kích thước thực tế ({prefs.widthMm} × {prefs.heightMm} mm
            {prefs.rotate90 ? ` · Xuất trang in ${prefs.heightMm} × ${prefs.widthMm} mm xoay 90°` : ''}):
          </div>
          <div className="bg-white shadow-sm rounded p-0.5">
            <AssetQrLabel
              asset={asset}
              config={cfg}
              widthMm={prefs.widthMm}
              heightMm={prefs.heightMm}
              layout={prefs.layout}
              showBorder={prefs.showBorder}
              forPrint={false}
            />
          </div>

          {/* Hidden pure-print DOM source (no preview dashed border) */}
          <div ref={printStickerRef} className="hidden" aria-hidden="true">
            <AssetQrLabel
              asset={asset}
              config={cfg}
              widthMm={prefs.widthMm}
              heightMm={prefs.heightMm}
              layout={prefs.layout}
              showBorder={prefs.showBorder}
              forPrint={true}
            />
          </div>
        </div>

        <div className="rounded-md bg-amber-50/80 border border-amber-200 px-3 py-2 text-[11px] text-amber-950 leading-relaxed">
          <strong>Mẹo in Brother QL-800:</strong> Khi hộp thoại in hiện ra, chọn máy in <strong>Brother QL-800</strong>, mục{' '}
          <em>Lề (Margins)</em> chọn <strong>Không có (None / Mặc định)</strong> và <em>Tỷ lệ (Scale)</em> để{' '}
          <strong>100% / Mặc định</strong>. Hệ thống đã xuất riêng trang nhãn đúng khổ <strong>{prefs.rotate90 ? `${prefs.heightMm}×${prefs.widthMm}` : `${prefs.widthMm}×${prefs.heightMm}`} mm</strong> (không dính giao diện trang web).
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-line">
          <a
            href={qrUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-brand hover:underline font-medium"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Mở thẻ thông tin khi quét QR
          </a>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onClose} className="btn-secondary">
              Đóng
            </button>
            <button type="button" onClick={handlePrint} disabled={printing} className="btn-primary">
              <Printer className="w-4 h-4" />
              {printing ? 'Đang chuẩn bị tem...' : `In tem QR (${copies} tem)`}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};
