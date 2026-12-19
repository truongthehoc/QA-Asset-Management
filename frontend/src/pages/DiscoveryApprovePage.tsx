import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle,
  Upload,
  FileText,
  Trash2,
  Paperclip,
  AlertCircle,
  HardDrive,
  Building2,
  ShoppingCart,
  Cpu,
  ShieldAlert,
  Network,
  Link2,
  PlusCircle,
  Search,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useAssetStatuses } from '../contexts/AssetStatusContext';
import { PageHeader, Badge, AgentStatusBadge } from '../components/UiPrimitives';
import { CurrencyInput, DateInputVN } from '../components/FormInputs';
import { DOC_TYPE_LABELS, formatBytes, formatDateTime, resolveAgentStatus } from '../utils/format';

interface PendingDoc {
  localId: string;
  file: File;
  docType: string;
  notes: string;
}

const ACCEPTED_EXT = '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx';
const MAX_FILE_BYTES = 15 * 1024 * 1024;

const QUICK_DOC_TYPES = [
  { key: 'PR', label: '+ Thêm file PR' },
  { key: 'PO', label: '+ Thêm file PO' },
  { key: 'HANDOVER', label: '+ Biên bản bàn giao' },
  { key: 'INVOICE', label: '+ Hóa đơn' },
  { key: 'CONTRACT', label: '+ Hợp đồng' },
  { key: 'WARRANTY', label: '+ Bảo hành' },
];

const PLACEHOLDER_SERIALS = new Set([
  '',
  'to be filled by o.e.m.',
  'to be filled by oem',
  'default string',
  'system serial number',
  'none',
  'n/a',
  'unknown',
]);

function getAssetMatchReason(asset: any, dev: any): string | null {
  if (!asset || !dev) return null;
  const devSn = String(dev.serialNumber || '').trim().toLowerCase();
  const assetSn = String(asset.serialNumber || '').trim().toLowerCase();
  if (devSn && !PLACEHOLDER_SERIALS.has(devSn) && !devSn.includes('to be filled') && assetSn === devSn) {
    return 'Trùng Serial Number';
  }
  const devHost = String(dev.hostname || '').trim().toLowerCase();
  const assetHost = String(asset.hostname || '').trim().toLowerCase();
  if (devHost && assetHost && devHost === assetHost) {
    return 'Trùng Hostname';
  }
  return null;
}

export const DiscoveryApprovePage: React.FC = () => {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { activeStatuses } = useAssetStatuses();

  const [mode, setMode] = useState<'CREATE' | 'LINK'>(
    searchParams.get('mode') === 'link' ? 'LINK' : 'CREATE',
  );
  const [device, setDevice] = useState<any>(null);
  const [existingAssets, setExistingAssets] = useState<any[]>([]);
  const [assetsLoaded, setAssetsLoaded] = useState(false);
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [assetSearch, setAssetSearch] = useState('');
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [linkReason, setLinkReason] = useState('Cài lại Windows / cài đặt lại Windows Agent');
  const [revokeOldAgents, setRevokeOldAgents] = useState(true);
  const [refreshBaseline, setRefreshBaseline] = useState(true);
  const [syncHostname, setSyncHostname] = useState(true);

  const [meta, setMeta] = useState<any>({
    departments: [],
    assetTypes: [],
    locations: [],
    suppliers: [],
    employees: [],
  });
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveStage, setSaveStage] = useState('');

  const [form, setForm] = useState({
    assetCode: '',
    name: '',
    assetTypeId: '',
    status: 'IN_USE',
    serialNumber: '',
    manufacturer: '',
    model: '',
    hostname: '',
    managingDepartmentId: '',
    usingDepartmentId: '',
    assignedEmployeeId: '',
    assignedUserName: '',
    locationId: '',
    locationDetail: '',
    handoverDate: new Date().toISOString().slice(0, 10),
    handoverBy: user?.fullName || '',
    receivedBy: '',
    notes: '',
    // Purchase & warranty
    purchaseDate: new Date().toISOString().slice(0, 10),
    inUseDate: new Date().toISOString().slice(0, 10),
    supplierId: '',
    contractNumber: '',
    invoiceNumber: '',
    purchasePrice: '',
    fundingSource: '',
    warrantyStartDate: new Date().toISOString().slice(0, 10),
    warrantyEndDate: '',
  });

  // Pending documents
  const [pendingDocs, setPendingDocs] = useState<PendingDoc[]>([]);
  const [defaultDocType, setDefaultDocType] = useState('PR');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingDocTypeRef = useRef<string>('PR');

  useEffect(() => {
    if (!id) {
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([api.get(`/discovery/devices/${id}`), api.get('/admin/meta')])
      .then(([devRes, metaRes]) => {
        const found = devRes.data || null;
        const m = metaRes.data || { departments: [], assetTypes: [], locations: [], suppliers: [] };
        setDevice(found);
        setMeta(m);

        if (found) {
          const defaultType = m.assetTypes.find((t: any) => t.code === 'PC') || m.assetTypes[0];
          const itDept = m.departments.find((d: any) => d.code === 'IT');
          const detectedHostname = (found.hostname || '').trim();
          setForm((prev) => ({
            ...prev,
            name: detectedHostname || `${found.manufacturer || ''} ${found.model || 'Thiết bị mới'}`.trim(),
            assetTypeId: defaultType?.id || '',
            serialNumber: found.serialNumber || '',
            manufacturer: found.manufacturer || found.macVendor || '',
            model: found.model || '',
            hostname: detectedHostname,
            managingDepartmentId: itDept?.id || '',
          }));

          if (found.approvalStatus === 'VERIFY_CONFLICT') {
            setMode('LINK');
          }
        }
      })
      .catch(() => {
        setErrorMsg('Không thể tải thông tin thiết bị chờ duyệt.');
      })
      .finally(() => setLoading(false));
  }, [id]);

  // Lazy-load compact assets list only when LINK mode is active
  useEffect(() => {
    if (mode !== 'LINK' || assetsLoaded) return;
    setLoadingAssets(true);
    api
      .get('/assets', { params: { compact: 'true' } })
      .then((assetsRes) => {
        const assetList: any[] = Array.isArray(assetsRes.data) ? assetsRes.data : [];
        setExistingAssets(assetList);
        setAssetsLoaded(true);
        if (device) {
          const matched = assetList.find((a) => getAssetMatchReason(a, device));
          if (matched) {
            setSelectedAssetId(matched.id);
          }
        }
      })
      .catch(() => {
        setErrorMsg('Không thể tải danh sách tài sản để liên kết.');
      })
      .finally(() => setLoadingAssets(false));
  }, [mode, assetsLoaded, device]);

  const sortedAndFilteredAssets = useMemo(() => {
    const q = assetSearch.trim().toLowerCase();
    const withMatch = existingAssets
      .filter((a) => a.status !== 'DISPOSED')
      .map((a) => ({
        asset: a,
        matchReason: getAssetMatchReason(a, device),
      }));

    const filtered = q
      ? withMatch.filter(({ asset: a }) => {
          const holder = a.assignedEmployee?.fullName || a.assignedUserName || '';
          const dept = a.usingDepartment?.name || '';
          return (
            String(a.assetCode || '').toLowerCase().includes(q) ||
            String(a.name || '').toLowerCase().includes(q) ||
            String(a.hostname || '').toLowerCase().includes(q) ||
            String(a.serialNumber || '').toLowerCase().includes(q) ||
            holder.toLowerCase().includes(q) ||
            dept.toLowerCase().includes(q)
          );
        })
      : withMatch;

    return filtered.sort((x, y) => {
      if (x.matchReason && !y.matchReason) return -1;
      if (!x.matchReason && y.matchReason) return 1;
      return 0;
    });
  }, [existingAssets, assetSearch, device]);

  const handleLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!id) return;
    setErrorMsg('');
    if (!selectedAssetId) {
      setErrorMsg('Vui lòng chọn một tài sản có sẵn để liên kết.');
      return;
    }

    setSaving(true);
    setSaveStage('Đang liên kết Agent vào tài sản...');
    try {
      await api.post(`/discovery/devices/${id}/link-asset`, {
        assetId: selectedAssetId,
        reason: linkReason.trim() || 'Cài lại Windows / liên kết lại Windows Agent',
        revokeOldAgents,
        refreshBaseline,
        syncHostname,
      });
      window.dispatchEvent(new Event('itam:refresh-badges'));
      navigate(`/assets/${selectedAssetId}`);
    } catch (err: any) {
      setErrorMsg(err.response?.data?.message || 'Không thể liên kết thiết bị vào tài sản đã chọn.');
      setSaving(false);
      setSaveStage('');
    }
  };

  useEffect(() => {
    if (activeStatuses.length > 0 && !activeStatuses.some((s) => s.code === form.status)) {
      setForm((f) => ({ ...f, status: activeStatuses[0].code }));
    }
  }, [activeStatuses]);

  const addFiles = (files: FileList | File[], docTypeOverride?: string) => {
    const arr = Array.from(files);
    if (arr.length === 0) return;

    const rejected: string[] = [];
    const nextDocs: PendingDoc[] = [];

    for (const file of arr) {
      if (file.size > MAX_FILE_BYTES) {
        rejected.push(`${file.name} (vượt quá 15MB)`);
        continue;
      }
      nextDocs.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        docType: docTypeOverride || defaultDocType,
        notes: '',
      });
    }

    if (rejected.length > 0) {
      setErrorMsg(`Một số tệp không thể thêm: ${rejected.join(', ')}`);
    } else {
      setErrorMsg('');
    }

    if (nextDocs.length > 0) {
      setPendingDocs((prev) => [...prev, ...nextDocs]);
    }
  };

  const triggerQuickPick = (docType: string) => {
    pendingDocTypeRef.current = docType;
    setDefaultDocType(docType);
    fileInputRef.current?.click();
  };

  const updatePendingDoc = (localId: string, patch: Partial<Pick<PendingDoc, 'docType' | 'notes'>>) => {
    setPendingDocs((prev) => prev.map((d) => (d.localId === localId ? { ...d, ...patch } : d)));
  };

  const removePendingDoc = (localId: string) => {
    setPendingDocs((prev) => prev.filter((d) => d.localId !== localId));
  };

  const approvedAssetIdRef = useRef<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!device) return;
    setErrorMsg('');
    setSaving(true);
    setSaveStage('Đang phê duyệt và ghi nhận tài sản...');

    try {
      let assetId = approvedAssetIdRef.current;
      if (!assetId) {
        const manualCode = form.assetCode.trim();
        const res = await api.post(`/discovery/devices/${device.id}/approve`, {
          codeMode: manualCode ? 'MANUAL' : 'AUTO',
          assetCode: manualCode || undefined,
          name: form.name,
          assetTypeId: form.assetTypeId,
          status: form.status,
          serialNumber: form.serialNumber || undefined,
          manufacturer: form.manufacturer || undefined,
          model: form.model || undefined,
          hostname: form.hostname || undefined,
          managingDepartmentId: form.managingDepartmentId || undefined,
          usingDepartmentId: form.usingDepartmentId || undefined,
          assignedEmployeeId: form.assignedEmployeeId || undefined,
          assignedUserName: form.assignedUserName || undefined,
          locationId: form.locationId || undefined,
          locationDetail: form.locationDetail || undefined,
          handoverDate: form.handoverDate || undefined,
          handoverBy: form.handoverBy || undefined,
          receivedBy: form.receivedBy || form.assignedUserName || undefined,
          notes: form.notes || undefined,
          purchase: {
            purchaseDate: form.purchaseDate || undefined,
            inUseDate: form.inUseDate || undefined,
            supplierId: form.supplierId || undefined,
            contractNumber: form.contractNumber || undefined,
            invoiceNumber: form.invoiceNumber || undefined,
            purchasePrice: form.purchasePrice ? Number(form.purchasePrice) : undefined,
            fundingSource: form.fundingSource || undefined,
            warrantyStartDate: form.warrantyStartDate || undefined,
            warrantyEndDate: form.warrantyEndDate || undefined,
          },
        });
        assetId = res.data?.id || null;
        approvedAssetIdRef.current = assetId;
      }

      if (pendingDocs.length > 0 && assetId) {
        const remaining = [...pendingDocs];
        while (remaining.length > 0) {
          const item = remaining[0];
          const doneCount = pendingDocs.length - remaining.length + 1;
          setSaveStage(`Đang tải lên hồ sơ (${doneCount}/${pendingDocs.length}): ${item.file.name}...`);
          const fd = new FormData();
          fd.append('file', item.file);
          fd.append('docType', item.docType);
          fd.append('notes', item.notes);
          try {
            await api.post(`/assets/${assetId}/documents`, fd);
            remaining.shift();
          } catch (uploadErr: any) {
            setPendingDocs(remaining);
            setErrorMsg(
              `Thiết bị đã được duyệt thành tài sản nhưng tải tệp "${item.file.name}" thất bại (${uploadErr?.response?.data?.message || 'Lỗi mạng'}). Nhấn Duyệt lại để chỉ tải các tệp còn lại.`,
            );
            return;
          }
        }
      }

      navigate(assetId ? `/assets/${assetId}` : '/discovery');
    } catch (err: any) {
      setErrorMsg(err.response?.data?.message || 'Không thể phê duyệt thiết bị. Vui lòng kiểm tra lại thông tin.');
    } finally {
      setSaving(false);
      setSaveStage('');
    }
  };

  if (loading) {
    return <div className="py-12 text-center text-sm text-ink-secondary">Đang tải thông tin thiết bị chờ duyệt...</div>;
  }

  if (!device) {
    return (
      <div className="py-12 text-center space-y-3">
        <div className="text-sm text-red-600">Không tìm thấy thiết bị chờ duyệt này.</div>
        <Link to="/discovery" className="btn-secondary inline-flex">
          <ArrowLeft className="w-4 h-4" /> Quay lại Khám phá thiết bị
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-5 pb-8">
      <div>
        <Link
          to="/discovery"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-brand mb-2"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Quay lại danh sách khám phá thiết bị
        </Link>
        <PageHeader
          className="mb-0"
          title={`Duyệt ghi nhận tài sản chính thức — ${device.hostname || device.ipAddress || 'Thiết bị mới'}`}
          subtitle="Kiểm tra thông số thu thập tự động, bổ sung thông tin bàn giao, mua sắm, chứng từ đính kèm (PR, PO, Bàn giao...) và chốt Baseline v1."
          actions={
            <>
              <Link to="/discovery" className="btn-secondary">
                Hủy
              </Link>
              <button
                type="submit"
                form={mode === 'LINK' ? 'link-asset-form' : 'approve-asset-form'}
                disabled={saving || (mode === 'LINK' && !selectedAssetId)}
                className="btn-primary"
              >
                {mode === 'LINK' ? <Link2 className="w-4 h-4" /> : <CheckCircle className="w-4 h-4" />}
                {saving
                  ? saveStage || 'Đang xử lý...'
                  : mode === 'LINK'
                    ? 'Liên kết vào tài sản đã chọn'
                    : 'Phê duyệt & Ghi nhận tài sản'}
              </button>
            </>
          }
        />
      </div>

      {errorMsg && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Auto-collected Hardware & Network Summary Banner */}
      <div className="panel p-4 bg-gradient-to-r from-[#eef8fc] via-white to-slate-50/70 border-sky-200/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <Cpu className="w-4 h-4 text-brand" />
            <span className="text-sm font-semibold text-ink-primary">Thông tin tự động thu thập từ thiết bị</span>
            <Badge
              label={
                device.source === 'AGENT'
                  ? 'Windows Agent'
                  : device.source === 'BOTH'
                    ? 'Agent + LAN'
                    : 'LAN Discovery'
              }
              cls="bg-blue-50 text-blue-700 border-blue-200"
            />
            {device.approvalStatus === 'VERIFY_CONFLICT' && (
              <Badge label="Cần xác minh trùng" cls="bg-red-50 text-red-700 border-red-200" />
            )}
          </div>
          <span className="text-xs text-ink-muted">Phát hiện gần nhất: {formatDateTime(device.lastSeenAt)}</span>
        </div>

        {device.conflictReason && (
          <div className="p-2.5 rounded-md bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{device.conflictReason}</span>
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs pt-1">
          <div>
            <span className="text-ink-muted block">Hostname</span>
            <span className="font-mono font-semibold text-ink-primary">{device.hostname || '—'}</span>
          </div>
          <div>
            <span className="text-ink-muted block">IP / MAC</span>
            <span className="font-mono text-ink-primary inline-flex items-center gap-1">
              <Network className="w-3 h-3 text-brand shrink-0" />
              {device.ipAddress || '—'}
            </span>
            {device.macAddress && <div className="font-mono text-[11px] text-ink-muted">{device.macAddress}</div>}
          </div>
          <div>
            <span className="text-ink-muted block">Hãng / Model</span>
            <span className="font-medium text-ink-primary">
              {device.manufacturer || device.macVendor || '—'} {device.model || ''}
            </span>
          </div>
          <div>
            <span className="text-ink-muted block">Serial Number</span>
            <span className="font-mono text-ink-primary">{device.serialNumber || '—'}</span>
          </div>
          <div>
            <span className="text-ink-muted block">CPU / RAM</span>
            <span className="text-ink-primary font-medium truncate block" title={device.cpuSummary || ''}>
              {device.cpuSummary || '—'}
            </span>
            {device.ramTotalGb ? <span className="text-ink-muted">RAM: {device.ramTotalGb} GB</span> : null}
          </div>
          <div>
            <span className="text-ink-muted block">Hệ điều hành</span>
            <span className="text-ink-primary">{device.osName || '—'}</span>
          </div>
        </div>
      </div>

      {/* Mode Switcher: Create New Asset vs Link to Existing Asset (Windows Reinstall) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => {
            setMode('CREATE');
            setErrorMsg('');
          }}
          className={`text-left p-4 rounded-lg border transition-all flex items-start gap-3 ${
            mode === 'CREATE'
              ? 'border-brand bg-sky-50/70 ring-2 ring-brand/15'
              : 'border-line bg-white hover:bg-slate-50/80'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              mode === 'CREATE' ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <PlusCircle className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-ink-primary">Tạo tài sản chính thức mới</div>
            <p className="text-xs text-ink-muted mt-0.5">
              Dành cho thiết bị mới chưa từng có trong danh sách tài sản. Hệ thống cấp mã tài sản mới và chốt Baseline v1.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('LINK');
            setErrorMsg('');
          }}
          className={`text-left p-4 rounded-lg border transition-all flex items-start gap-3 ${
            mode === 'LINK'
              ? 'border-brand bg-sky-50/70 ring-2 ring-brand/15'
              : 'border-line bg-white hover:bg-slate-50/80'
          }`}
        >
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
              mode === 'LINK' ? 'bg-brand text-white' : 'bg-slate-100 text-slate-600'
            }`}
          >
            <Link2 className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-ink-primary flex items-center gap-1.5 flex-wrap">
              <span>Liên kết vào tài sản có sẵn</span>
              <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                Cài lại Windows / Thay Agent
              </span>
            </div>
            <p className="text-xs text-ink-muted mt-0.5">
              Gắn Agent mới vào tài sản đã tồn tại, tự động thu hồi Agent cũ và cập nhật Baseline mà không tạo trùng tài sản.
            </p>
          </div>
        </button>
      </div>

      {mode === 'LINK' && (
        <form id="link-asset-form" onSubmit={handleLinkSubmit} className="space-y-4">
          <div className="panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-brand" />
                <h2 className="text-sm font-semibold text-ink-primary">Chọn tài sản có sẵn để liên kết Agent mới</h2>
              </div>
              <span className="text-xs text-ink-muted tabular-nums">
                {sortedAndFilteredAssets.length} tài sản khả dụng
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={assetSearch}
                onChange={(e) => setAssetSearch(e.target.value)}
                placeholder="Tìm theo mã tài sản, tên máy, hostname, serial, phòng ban, người sử dụng..."
                className="input-field pl-9"
              />
            </div>

            <div className="max-h-[340px] overflow-y-auto border border-line rounded-lg divide-y divide-slate-100">
              {loadingAssets ? (
                <div className="p-6 text-center text-sm text-ink-muted">
                  Đang tải danh sách tài sản...
                </div>
              ) : sortedAndFilteredAssets.length === 0 ? (
                <div className="py-8 text-center text-xs text-ink-muted">
                  Không tìm thấy tài sản phù hợp với từ khóa tìm kiếm.
                </div>
              ) : (
                sortedAndFilteredAssets.map(({ asset: a, matchReason }) => {
                  const isSelected = selectedAssetId === a.id;
                  const ag = a.agents?.find((x: any) => x.status !== 'REVOKED') || a.agents?.[0];
                  return (
                    <label
                      key={a.id}
                      className={`flex items-start justify-between gap-3 p-3 cursor-pointer transition-colors ${
                        isSelected ? 'bg-sky-50/80' : 'bg-white hover:bg-slate-50/80'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="radio"
                          name="targetAssetId"
                          value={a.id}
                          checked={isSelected}
                          onChange={() => setSelectedAssetId(a.id)}
                          className="mt-1 accent-brand cursor-pointer"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-brand">{a.assetCode}</span>
                            <span className="text-sm font-medium text-ink-primary">{a.name}</span>
                            {a.assetType?.name && (
                              <span className="text-[11px] text-ink-muted">· {a.assetType.name}</span>
                            )}
                            {matchReason && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <Sparkles className="w-3 h-3" /> Gợi ý: {matchReason}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-ink-muted mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                            {a.hostname && <span className="font-mono">Host: {a.hostname}</span>}
                            {a.serialNumber && <span className="font-mono">SN: {a.serialNumber}</span>}
                            <span>
                              {a.usingDepartment?.name || 'Kho / Chưa phân bổ'}
                              {a.assignedEmployee
                                ? ` · ${a.assignedEmployee.code} — ${a.assignedEmployee.fullName}`
                                : a.assignedUserName
                                  ? ` · ${a.assignedUserName}`
                                  : ''}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0">
                        {ag ? (
                          <AgentStatusBadge status={resolveAgentStatus(ag)} />
                        ) : (
                          <span className="text-[11px] text-ink-muted">Chưa có Agent</span>
                        )}
                      </div>
                    </label>
                  );
                })
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
              <div className="space-y-2.5">
                <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={revokeOldAgents}
                    onChange={(e) => setRevokeOldAgents(e.target.checked)}
                    className="mt-0.5 accent-brand rounded cursor-pointer"
                  />
                  <span>
                    <strong>Tự động thu hồi (Revoke) Agent cũ</strong> đang gắn với tài sản này (tránh trùng Agent ngoại tuyến).
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={refreshBaseline}
                    onChange={(e) => setRefreshBaseline(e.target.checked)}
                    className="mt-0.5 accent-brand rounded cursor-pointer"
                  />
                  <span>
                    <strong>Cập nhật Baseline cấu hình mới</strong> từ bản thu thập mới nhất (khuyến nghị sau khi cài lại Windows).
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs text-ink-primary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncHostname}
                    onChange={(e) => setSyncHostname(e.target.checked)}
                    className="mt-0.5 accent-brand rounded cursor-pointer"
                  />
                  <span>
                    <strong>Đồng bộ Hostname mới</strong> ({device.hostname || '—'}) vào hồ sơ tài sản.
                  </span>
                </label>
              </div>

              <div>
                <label className="label-field">Lý do liên kết / ghi chú lịch sử</label>
                <textarea
                  rows={3}
                  value={linkReason}
                  onChange={(e) => setLinkReason(e.target.value)}
                  className="input-field"
                  placeholder="VD: Cài lại Windows 11, thay ổ SSD và cài lại Windows Agent..."
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <Link to="/discovery" className="btn-secondary">
              Hủy bỏ
            </Link>
            <button type="submit" disabled={saving || !selectedAssetId} className="btn-primary px-5">
              <Link2 className="w-4 h-4" />
              {saving ? saveStage || 'Đang liên kết...' : 'Xác nhận liên kết vào tài sản đã chọn'}
            </button>
          </div>
        </form>
      )}

      {mode === 'CREATE' && (
      <form id="approve-asset-form" onSubmit={handleSubmit} className="space-y-5">
        {/* Section 1: Định danh & Thông tin thiết bị */}
        <div className="panel p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2.5 border-b border-line">
            <HardDrive className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-semibold text-ink-primary">1. Định danh & Thông tin thiết bị</h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="label-field">Mã tài sản</label>
              <input
                value={form.assetCode}
                onChange={(e) => setForm({ ...form, assetCode: e.target.value })}
                className="input-field font-mono"
                placeholder="Để trống hệ thống tự phát sinh"
              />
            </div>
            <div>
              <label className="label-field">
                Tên tài sản <span className="text-red-500">*</span>
              </label>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="input-field"
                placeholder="Nhập tên tài sản"
              />
            </div>
            <div>
              <label className="label-field">
                Loại tài sản <span className="text-red-500">*</span>
              </label>
              <select
                required
                value={form.assetTypeId}
                onChange={(e) => setForm({ ...form, assetTypeId: e.target.value })}
                className="input-field"
              >
                {meta.assetTypes.map((t: any) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-field">Trạng thái</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="input-field"
              >
                {activeStatuses.length > 0 ? (
                  activeStatuses.map((s) => (
                    <option key={s.id} value={s.code}>
                      {s.name}
                    </option>
                  ))
                ) : (
                  <>
                    <option value="IN_USE">Đang sử dụng</option>
                    <option value="UNALLOCATED">Chưa phân bổ</option>
                    <option value="MAINTENANCE">Đang sửa chữa</option>
                    <option value="BROKEN">Hư hỏng</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="label-field">Hãng sản xuất</label>
              <input
                value={form.manufacturer}
                onChange={(e) => setForm({ ...form, manufacturer: e.target.value })}
                className="input-field"
                placeholder="Nhập hãng sản xuất"
              />
            </div>
            <div>
              <label className="label-field">Model</label>
              <input
                value={form.model}
                onChange={(e) => setForm({ ...form, model: e.target.value })}
                className="input-field"
                placeholder="Nhập model thiết bị"
              />
            </div>
            <div>
              <label className="label-field">Serial Number</label>
              <input
                value={form.serialNumber}
                onChange={(e) => setForm({ ...form, serialNumber: e.target.value })}
                className="input-field font-mono"
                placeholder="Nhập số serial"
              />
            </div>
            <div>
              <label className="label-field">Hostname</label>
              <input
                value={form.hostname}
                onChange={(e) => setForm({ ...form, hostname: e.target.value })}
                className="input-field font-mono"
                placeholder="Nhập hostname"
              />
            </div>
            <div>
              <label className="label-field">Ghi chú nội bộ</label>
              <input
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="input-field"
                placeholder="Nhập ghi chú nội bộ"
              />
            </div>
          </div>
        </div>

        {/* Section 2: Phân bổ, Vị trí & Bàn giao */}
        <div className="panel p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2.5 border-b border-line">
            <Building2 className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-semibold text-ink-primary">2. Phân bổ, Vị trí & Bàn giao</h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label-field">Phòng ban quản lý</label>
              <select
                value={form.managingDepartmentId}
                onChange={(e) => setForm({ ...form, managingDepartmentId: e.target.value })}
                className="input-field"
              >
                <option value="">-- Mặc định / IT --</option>
                {meta.departments.map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-field">Phòng ban sử dụng</label>
              <select
                value={form.usingDepartmentId}
                onChange={(e) => {
                  const nextDeptId = e.target.value;
                  const currentSelected = (meta.employees || []).find((emp: any) => emp.id === form.assignedEmployeeId);
                  const keepEmp = currentSelected && (!nextDeptId || currentSelected.departmentId === nextDeptId);
                  setForm({
                    ...form,
                    usingDepartmentId: nextDeptId,
                    assignedEmployeeId: keepEmp ? form.assignedEmployeeId : '',
                    assignedUserName: keepEmp ? form.assignedUserName : '',
                  });
                }}
                className="input-field"
              >
                <option value="">-- Kho / Chưa phân bổ --</option>
                {meta.departments.map((d: any) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-field">Nhân viên sử dụng</label>
              {(() => {
                const deptEmps = (meta.employees || []).filter(
                  (emp: any) => !form.usingDepartmentId || emp.departmentId === form.usingDepartmentId,
                );
                return (
                  <select
                    value={form.assignedEmployeeId}
                    onChange={(e) => {
                      const empId = e.target.value;
                      const chosen = deptEmps.find((emp: any) => emp.id === empId);
                      setForm({
                        ...form,
                        assignedEmployeeId: empId,
                        assignedUserName: chosen ? chosen.fullName : '',
                        usingDepartmentId: form.usingDepartmentId || chosen?.departmentId || '',
                        receivedBy: form.receivedBy || (chosen ? chosen.fullName : ''),
                      });
                    }}
                    className="input-field"
                  >
                    <option value="">
                      {!form.usingDepartmentId
                        ? '-- Chọn nhân viên sử dụng --'
                        : deptEmps.length === 0
                          ? '-- Phòng ban chưa có nhân viên --'
                          : `-- Chọn nhân viên (${deptEmps.length}) --`}
                    </option>
                    {deptEmps.map((emp: any) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.code} — {emp.fullName}{emp.title ? ` (${emp.title})` : ''}
                      </option>
                    ))}
                  </select>
                );
              })()}
            </div>
            <div>
              <label className="label-field">Vị trí đặt thiết bị</label>
              <select
                value={form.locationId}
                onChange={(e) => setForm({ ...form, locationId: e.target.value })}
                className="input-field"
              >
                <option value="">-- Chọn vị trí --</option>
                {meta.locations.map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-field">Chi tiết vị trí</label>
              <input
                value={form.locationDetail}
                onChange={(e) => setForm({ ...form, locationDetail: e.target.value })}
                className="input-field"
                placeholder="Nhập chi tiết vị trí"
              />
            </div>
            <div>
              <label className="label-field">Ngày bàn giao</label>
              <DateInputVN
                value={form.handoverDate}
                onChange={(iso) => setForm({ ...form, handoverDate: iso })}
              />
            </div>
            <div>
              <label className="label-field">Người bàn giao</label>
              <input
                value={form.handoverBy}
                onChange={(e) => setForm({ ...form, handoverBy: e.target.value })}
                className="input-field"
                placeholder="Nhập tên người bàn giao"
              />
            </div>
            <div>
              <label className="label-field">Người tiếp nhận</label>
              <input
                value={form.receivedBy}
                onChange={(e) => setForm({ ...form, receivedBy: e.target.value })}
                className="input-field"
                placeholder="Nhập tên người tiếp nhận"
              />
            </div>
          </div>
        </div>

        {/* Section 3: Thông tin mua sắm & Bảo hành */}
        <div className="panel p-5 space-y-4">
          <div className="flex items-center gap-2 pb-2.5 border-b border-line">
            <ShoppingCart className="w-4 h-4 text-brand" />
            <h2 className="text-sm font-semibold text-ink-primary">3. Thông tin mua sắm & Bảo hành</h2>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="label-field">Nhà cung cấp</label>
              <select
                value={form.supplierId}
                onChange={(e) => setForm({ ...form, supplierId: e.target.value })}
                className="input-field"
              >
                <option value="">-- Chọn nhà cung cấp --</option>
                {meta.suppliers.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label-field">Giá mua (VNĐ)</label>
              <CurrencyInput
                value={form.purchasePrice}
                onChange={(val) => setForm({ ...form, purchasePrice: val })}
                placeholder="Nhập giá mua"
              />
            </div>
            <div>
              <label className="label-field">Số hợp đồng / PO</label>
              <input
                value={form.contractNumber}
                onChange={(e) => setForm({ ...form, contractNumber: e.target.value })}
                className="input-field font-mono"
                placeholder="Nhập số hợp đồng / PO"
              />
            </div>
            <div>
              <label className="label-field">Số hóa đơn</label>
              <input
                value={form.invoiceNumber}
                onChange={(e) => setForm({ ...form, invoiceNumber: e.target.value })}
                className="input-field font-mono"
                placeholder="Nhập số hóa đơn"
              />
            </div>
            <div>
              <label className="label-field">Nguồn kinh phí</label>
              <input
                value={form.fundingSource}
                onChange={(e) => setForm({ ...form, fundingSource: e.target.value })}
                className="input-field"
                placeholder="Nhập nguồn kinh phí"
              />
            </div>
            <div>
              <label className="label-field">Ngày mua</label>
              <DateInputVN
                value={form.purchaseDate}
                onChange={(iso) => setForm({ ...form, purchaseDate: iso })}
              />
            </div>
            <div>
              <label className="label-field">Bắt đầu bảo hành</label>
              <DateInputVN
                value={form.warrantyStartDate}
                onChange={(iso) => setForm({ ...form, warrantyStartDate: iso })}
              />
            </div>
            <div>
              <label className="label-field">Kết thúc bảo hành</label>
              <DateInputVN
                value={form.warrantyEndDate}
                onChange={(iso) => setForm({ ...form, warrantyEndDate: iso })}
              />
            </div>
          </div>
        </div>

        {/* Section 4: Hồ sơ mua sắm & Chứng từ đính kèm */}
        <div className="panel p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-line">
            <div className="flex items-center gap-2">
              <Paperclip className="w-4 h-4 text-brand" />
              <h2 className="text-sm font-semibold text-ink-primary">
                4. Hồ sơ mua sắm & Chứng từ đính kèm ({pendingDocs.length})
              </h2>
            </div>
            <span className="text-xs text-ink-muted">
              Hỗ trợ PDF, Ảnh (PNG/JPG/WEBP), Word, Excel — tối đa 15MB/tệp
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-ink-secondary font-medium mr-1">Chọn nhanh loại chứng từ:</span>
            {QUICK_DOC_TYPES.map((q) => (
              <button
                key={q.key}
                type="button"
                onClick={() => triggerQuickPick(q.key)}
                className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-sky-200 bg-sky-50/70 text-[#006E96] hover:bg-sky-100/80 transition-colors"
              >
                {q.label}
              </button>
            ))}
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files?.length) {
                addFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-lg border-2 border-dashed p-5 transition-colors flex flex-col sm:flex-row items-center justify-between gap-4 ${
              isDragging
                ? 'border-brand bg-brand-soft/40'
                : 'border-slate-300 bg-slate-50/60 hover:border-brand/60'
            }`}
          >
            <div className="flex items-center gap-3.5">
              <div className="w-10 h-10 rounded-lg bg-brand/10 text-brand flex items-center justify-center shrink-0">
                <Upload className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-medium text-ink-primary">
                  Kéo thả nhiều tệp vào đây hoặc chọn từ máy tính
                </div>
                <div className="text-xs text-ink-muted mt-0.5">
                  Có thể đính kèm cùng lúc PR, PO, Hóa đơn, Hợp đồng, Biên bản bàn giao...
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0 w-full sm:w-auto">
              <select
                value={defaultDocType}
                onChange={(e) => {
                  setDefaultDocType(e.target.value);
                  pendingDocTypeRef.current = e.target.value;
                }}
                className="input-field sm:w-52 flex-1 sm:flex-initial text-xs py-1.5"
                title="Loại hồ sơ mặc định khi thêm tệp"
              >
                {Object.entries(DOC_TYPE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  pendingDocTypeRef.current = defaultDocType;
                  fileInputRef.current?.click();
                }}
                className="btn-secondary whitespace-nowrap"
              >
                <Upload className="w-4 h-4" /> Chọn tệp
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_EXT}
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  addFiles(e.target.files, pendingDocTypeRef.current);
                  e.target.value = '';
                }
              }}
            />
          </div>

          {pendingDocs.length > 0 && (
            <div className="border border-line rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th-cell w-12 text-center">STT</th>
                      <th className="th-cell">Tên tệp</th>
                      <th className="th-cell w-60">Loại hồ sơ</th>
                      <th className="th-cell">Ghi chú chứng từ</th>
                      <th className="th-cell w-24 text-right">Dung lượng</th>
                      <th className="th-cell w-16 text-center">Xóa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pendingDocs.map((doc, idx) => (
                      <tr key={doc.localId}>
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="td-cell">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="w-4 h-4 text-brand shrink-0" />
                            <span
                              className="text-xs font-medium text-ink-primary truncate max-w-[260px]"
                              title={doc.file.name}
                            >
                              {doc.file.name}
                            </span>
                          </div>
                        </td>
                        <td className="td-cell">
                          <select
                            value={doc.docType}
                            onChange={(e) => updatePendingDoc(doc.localId, { docType: e.target.value })}
                            className="input-field py-1 text-xs"
                          >
                            {Object.entries(DOC_TYPE_LABELS).map(([k, v]) => (
                              <option key={k} value={k}>
                                {v}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="td-cell">
                          <input
                            value={doc.notes}
                            onChange={(e) => updatePendingDoc(doc.localId, { notes: e.target.value })}
                            className="input-field py-1 text-xs"
                            placeholder="Nhập ghi chú chứng từ"
                          />
                        </td>
                        <td className="td-cell text-right font-mono text-xs text-ink-secondary tabular-nums">
                          {formatBytes(doc.file.size)}
                        </td>
                        <td className="td-cell text-center">
                          <button
                            type="button"
                            onClick={() => removePendingDoc(doc.localId)}
                            className="p-1.5 rounded text-red-600 hover:bg-red-50 transition-colors"
                            title="Gỡ tệp này"
                            aria-label="Gỡ tệp này"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Bottom Action Bar */}
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <Link to="/discovery" className="btn-secondary">
            Hủy bỏ
          </Link>
          <button type="submit" disabled={saving} className="btn-primary px-5">
            <CheckCircle className="w-4 h-4" />
            {saving
              ? saveStage || 'Đang duyệt...'
              : `Phê duyệt & Ghi nhận tài sản${pendingDocs.length > 0 ? ` (${pendingDocs.length} hồ sơ)` : ''}`}
          </button>
        </div>
      </form>
      )}
    </div>
  );
};
