import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Radar,
  CheckCircle,
  XCircle,
  RefreshCw,
  Plus,
  Play,
  ShieldAlert,
  Cpu,
  Terminal,
  RotateCcw,
  Pencil,
  Trash2,
  Link2,
} from 'lucide-react';
import { api } from '../api/client';
import { useAuth } from '../contexts/AuthContext';
import { useDialog } from '../contexts/DialogContext';
import { PageHeader, Modal, AgentStatusBadge, Badge } from '../components/UiPrimitives';
import { formatDateTime, formatRelativeTime } from '../utils/format';

export const DiscoveryPage: React.FC = () => {
  const { can } = useAuth();
  const { prompt, confirm } = useDialog();
  const [tab, setTab] = useState<'pending' | 'all' | 'agents' | 'networks'>('pending');
  const [devices, setDevices] = useState<any[]>([]);
  const [agents, setAgents] = useState<any[]>([]);
  const [networks, setNetworks] = useState<any[]>([]);
  const [scans, setScans] = useState<any[]>([]);
  const [lanScanEnabled, setLanScanEnabled] = useState(false);
  const [agentsLoaded, setAgentsLoaded] = useState(false);
  const [networksLoaded, setNetworksLoaded] = useState(false);
  const [loadingTab, setLoadingTab] = useState(false);
  const [loading, setLoading] = useState(true);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingNetwork, setSavingNetwork] = useState(false);
  const [bulkIgnoring, setBulkIgnoring] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Add / Edit Network Modal
  const [netModalOpen, setNetModalOpen] = useState(false);
  const [editingNetwork, setEditingNetwork] = useState<any>(null);
  const [netForm, setNetForm] = useState({ name: '', cidr: '', vlan: '', description: '' });
  const [netFormErr, setNetFormErr] = useState('');

  const loadAgents = async (silent = false) => {
    if (!silent) setLoadingTab(true);
    try {
      const agRes = await api.get('/agents');
      setAgents(agRes.data);
      setAgentsLoaded(true);
    } catch (err: any) {
      if (!silent) {
        setFeedback({
          type: 'err',
          text: err?.response?.data?.message || 'Không thể tải danh sách Agent.',
        });
      }
    } finally {
      if (!silent) setLoadingTab(false);
    }
  };

  const loadNetworksAndScans = async (silent = false) => {
    if (!silent) setLoadingTab(true);
    try {
      const [netRes, scanRes] = await Promise.all([
        api.get('/discovery/networks'),
        api.get('/discovery/scans'),
      ]);
      setNetworks(netRes.data);
      setScans(scanRes.data);
      setNetworksLoaded(true);
    } catch (err: any) {
      if (!silent) {
        setFeedback({
          type: 'err',
          text: err?.response?.data?.message || 'Không thể tải danh sách dải mạng LAN.',
        });
      }
    } finally {
      if (!silent) setLoadingTab(false);
    }
  };

  const loadAll = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [devRes, cfgRes] = await Promise.all([
        api.get('/discovery/devices'),
        api.get('/discovery/config'),
      ]);
      setDevices(devRes.data);
      const isLanEnabled = Boolean(cfgRes.data?.lanScanEnabled);
      setLanScanEnabled(isLanEnabled);

      const extraTasks: Promise<any>[] = [];
      if (tab === 'agents' || agentsLoaded) {
        extraTasks.push(loadAgents(true));
      }
      if (isLanEnabled && (tab === 'networks' || networksLoaded)) {
        extraTasks.push(loadNetworksAndScans(true));
      }
      if (extraTasks.length > 0) {
        await Promise.all(extraTasks);
      }
    } catch (err: any) {
      if (!silent) {
        setFeedback({
          type: 'err',
          text: err?.response?.data?.message || 'Không thể tải dữ liệu khám phá thiết bị. Vui lòng thử lại.',
        });
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const onRealtime = () => loadAll(true);
    window.addEventListener('itam:realtime-update', onRealtime);
    return () => window.removeEventListener('itam:realtime-update', onRealtime);
  }, []);

  useEffect(() => {
    if (tab === 'agents' && !agentsLoaded) {
      loadAgents();
    } else if (tab === 'networks' && lanScanEnabled && !networksLoaded) {
      loadNetworksAndScans();
    }
  }, [tab, lanScanEnabled, agentsLoaded, networksLoaded]);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 3000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  const handleIgnore = async (dev: any) => {
    const reason = await prompt({
      title: 'Bỏ qua thiết bị phát hiện',
      message: `Nhập lý do bỏ qua thiết bị "${dev.hostname || dev.ipAddress || ''}" khỏi danh sách quản lý:`,
      defaultValue: 'Thiết bị cá nhân / không thuộc diện quản lý',
      inputLabel: 'Lý do bỏ qua',
      confirmLabel: 'Xác nhận bỏ qua',
      tone: 'warning',
    });
    if (reason === null) return;
    setBusyId(dev.id);
    try {
      await api.patch(`/discovery/devices/${dev.id}/ignore`, { reason });
      setSelectedIds((prev) => prev.filter((id) => id !== dev.id));
      setFeedback({ type: 'ok', text: `Đã bỏ qua thiết bị "${dev.hostname || dev.ipAddress || ''}".` });
      window.dispatchEvent(new Event('itam:refresh-badges'));
      loadAll(true);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.message || 'Không thể bỏ qua thiết bị.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleBulkIgnore = async (ignoreAll: boolean) => {
    const count = ignoreAll ? pendingDevices.length : selectedIds.length;
    if (count === 0) return;
    const reason = await prompt({
      title: ignoreAll ? `Bỏ qua tất cả (${count} thiết bị)` : `Bỏ qua ${count} thiết bị đã chọn`,
      message: ignoreAll
        ? `Xác nhận bỏ qua toàn bộ ${count} thiết bị đang chờ duyệt khỏi danh sách quản lý? (Có thể khôi phục lại trong tab "Tất cả thiết bị phát hiện")`
        : `Xác nhận bỏ qua ${count} thiết bị đã chọn khỏi danh sách quản lý?`,
      defaultValue: 'Thiết bị không thuộc diện quản lý / bỏ qua hàng loạt',
      inputLabel: 'Lý do bỏ qua',
      confirmLabel: ignoreAll ? `Bỏ qua tất cả (${count})` : `Bỏ qua ${count} thiết bị`,
      tone: 'warning',
    });
    if (reason === null) return;
    setBulkIgnoring(true);
    try {
      const res = await api.post('/discovery/devices/bulk-ignore', {
        ids: ignoreAll ? undefined : selectedIds,
        ignoreAll,
        reason,
      });
      setSelectedIds([]);
      setFeedback({
        type: 'ok',
        text: `Đã bỏ qua ${res.data?.ignoredCount ?? count} thiết bị.`,
      });
      window.dispatchEvent(new Event('itam:refresh-badges'));
      loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.response?.data?.message || 'Không thể bỏ qua hàng loạt.' });
    } finally {
      setBulkIgnoring(false);
    }
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleRestore = async (dev: any) => {
    setBusyId(dev.id);
    try {
      await api.patch(`/discovery/devices/${dev.id}/restore`);
      setFeedback({ type: 'ok', text: `Đã khôi phục thiết bị "${dev.hostname || dev.ipAddress || ''}" về danh sách chờ duyệt.` });
      window.dispatchEvent(new Event('itam:refresh-badges'));
      loadAll(true);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.message || 'Không thể khôi phục thiết bị.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleRunScan = async (networkId: string) => {
    setScanningId(networkId);
    setFeedback(null);
    try {
      const res = await api.post(`/discovery/networks/${networkId}/scan`, { mode: 'ARP_PROBE' }, { timeout: 90000 });
      setFeedback({
        type: 'ok',
        text: `Hoàn tất quét ${res.data.network?.cidr}: phát hiện ${res.data.hostsAlive} host phản hồi, ${res.data.newDevicesFound} thiết bị mới.`,
      });
      loadAll();
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.response?.data?.message || 'Quét mạng thất bại.' });
    } finally {
      setScanningId(null);
    }
  };

  const openCreateNetwork = () => {
    setEditingNetwork(null);
    setNetForm({ name: '', cidr: '', vlan: '', description: '' });
    setNetFormErr('');
    setNetModalOpen(true);
  };

  const openEditNetwork = (net: any) => {
    setEditingNetwork(net);
    setNetForm({
      name: net.name || '',
      cidr: net.cidr || '',
      vlan: net.vlan || '',
      description: net.description || '',
    });
    setNetFormErr('');
    setNetModalOpen(true);
  };

  const handleSaveNetwork = async (e: React.FormEvent) => {
    e.preventDefault();
    setNetFormErr('');
    setSavingNetwork(true);
    try {
      if (editingNetwork) {
        await api.patch(`/discovery/networks/${editingNetwork.id}`, netForm);
        setFeedback({ type: 'ok', text: `Đã cập nhật dải mạng "${netForm.name.trim()}" (${netForm.cidr.trim()}).` });
      } else {
        await api.post('/discovery/networks', netForm);
        setFeedback({ type: 'ok', text: `Đã thêm dải mạng "${netForm.name.trim()}" (${netForm.cidr.trim()}).` });
      }
      setNetModalOpen(false);
      setEditingNetwork(null);
      setNetForm({ name: '', cidr: '', vlan: '', description: '' });
      loadAll(true);
    } catch (err: any) {
      setNetFormErr(err.response?.data?.message || 'Không thể lưu dải mạng.');
    } finally {
      setSavingNetwork(false);
    }
  };

  const handleDeleteNetwork = async (net: any) => {
    const ok = await confirm({
      title: 'Xóa dải mạng LAN',
      message: `Xác nhận xóa dải mạng "${net.name}" (${net.cidr})? Lịch sử quét gắn với dải mạng này cũng sẽ bị xóa.`,
      confirmLabel: 'Xóa dải mạng',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api.delete(`/discovery/networks/${net.id}`);
      setFeedback({ type: 'ok', text: `Đã xóa dải mạng "${net.name}" (${net.cidr}).` });
      loadAll(true);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err.response?.data?.message || 'Không thể xóa dải mạng.' });
    }
  };

  const handleRevokeAgent = async (agent: any) => {
    const reason = await prompt({
      title: 'Thu hồi Windows Agent',
      message: `Xác nhận thu hồi chứng chỉ kết nối của Agent ${agent.agentUid}?`,
      defaultValue: 'Máy thanh lý / cài đặt lại Agent',
      inputLabel: 'Lý do thu hồi',
      confirmLabel: 'Thu hồi Agent',
      tone: 'danger',
      required: true,
    });
    if (!reason) return;
    setBusyId(agent.id);
    try {
      await api.patch(`/agents/${agent.id}/revoke`, { reason });
      setFeedback({ type: 'ok', text: `Đã thu hồi Agent ${agent.agentUid}.` });
      loadAll(true);
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.message || 'Không thể thu hồi Agent.' });
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncCommand = async (agent: any) => {
    setBusyId(`sync-${agent.id}`);
    try {
      await api.post(`/agents/${agent.id}/commands`, { commandType: 'SYNC_INVENTORY' });
      setFeedback({ type: 'ok', text: `Đã gửi lệnh đồng bộ cấu hình cho Agent ${agent.agentUid}.` });
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.response?.data?.message || 'Không thể gửi lệnh đồng bộ.' });
    } finally {
      setBusyId(null);
    }
  };

  const pendingDevices = devices.filter((d) => ['PENDING', 'VERIFY_CONFLICT'].includes(d.approvalStatus));

  useEffect(() => {
    if (!lanScanEnabled && tab === 'networks') {
      setTab('pending');
    }
  }, [lanScanEnabled, tab]);

  const visibleTabs = [
    { id: 'pending', label: `Thiết bị chờ duyệt (${pendingDevices.length})` },
    { id: 'all', label: `Tất cả thiết bị phát hiện (${devices.length})` },
    { id: 'agents', label: `Agent đã đăng ký${agentsLoaded ? ` (${agents.length})` : ''}` },
    ...(lanScanEnabled ? [{ id: 'networks', label: `Quét mạng LAN${networksLoaded ? ` (${networks.length})` : ''}` }] : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Khám phá thiết bị & Kiểm duyệt"
        subtitle={
          lanScanEnabled
            ? 'Thiết bị đăng ký từ Windows Agent hoặc phát hiện qua LAN Discovery phải qua bước IT kiểm duyệt trước khi trở thành tài sản chính thức.'
            : 'Thiết bị đăng ký tự động từ Windows Agent phải qua bước IT kiểm duyệt trước khi trở thành tài sản chính thức.'
        }
        actions={
          <button onClick={() => loadAll()} className="btn-secondary">
            <RefreshCw className="w-4 h-4" />
            Tải lại
          </button>
        }
      />

      {feedback && (
        <div
          className={`p-3 rounded-md border text-sm ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-700'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-line overflow-x-auto">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as any)}
            className={`px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-secondary hover:text-ink-primary'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Pending & All Discovered Devices */}
      {(tab === 'pending' || tab === 'all') && (() => {
        const list = tab === 'pending' ? pendingDevices : devices;
        const selectableIds = list
          .filter((d) => ['PENDING', 'VERIFY_CONFLICT'].includes(d.approvalStatus))
          .map((d) => d.id);
        const selectedInList = selectedIds.filter((id) => selectableIds.includes(id));
        const allSelected = selectableIds.length > 0 && selectedInList.length === selectableIds.length;
        const showSelectCol = can('discovery.approve') && selectableIds.length > 0;

        const toggleSelectAll = () => {
          if (allSelected) {
            setSelectedIds((prev) => prev.filter((id) => !selectableIds.includes(id)));
          } else {
            setSelectedIds(Array.from(new Set([...selectedIds, ...selectableIds])));
          }
        };

        return (
          <div className="panel overflow-hidden">
            {can('discovery.approve') && pendingDevices.length > 0 && (
              <div className="px-4 py-2.5 border-b border-line bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3 text-xs text-ink-secondary">
                  {selectedInList.length > 0 ? (
                    <>
                      <span>
                        Đã chọn <strong className="text-brand font-mono">{selectedInList.length}</strong> / {selectableIds.length} thiết bị chờ duyệt
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedIds([])}
                        className="text-ink-muted hover:text-ink-primary underline"
                      >
                        Bỏ chọn
                      </button>
                    </>
                  ) : (
                    <span>Chọn từng thiết bị bằng ô kiểm để bỏ qua hàng loạt, hoặc dùng nút Bỏ qua tất cả.</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {selectedInList.length > 0 && (
                    <button
                      type="button"
                      disabled={bulkIgnoring}
                      onClick={() => handleBulkIgnore(false)}
                      className="btn-secondary text-amber-800 border-amber-300 bg-amber-50 hover:bg-amber-100 px-3 py-1.5 text-xs"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      Bỏ qua đã chọn ({selectedInList.length})
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={bulkIgnoring}
                    onClick={() => handleBulkIgnore(true)}
                    className="btn-secondary text-red-600 border-red-200 hover:bg-red-50 px-3 py-1.5 text-xs"
                  >
                    <XCircle className="w-3.5 h-3.5" />
                    {bulkIgnoring ? 'Đang xử lý...' : `Bỏ qua tất cả (${pendingDevices.length})`}
                  </button>
                </div>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    {showSelectCol && (
                      <th className="th-cell w-10 text-center">
                        <input
                          type="checkbox"
                          checked={allSelected}
                          onChange={toggleSelectAll}
                          aria-label="Chọn tất cả thiết bị chờ duyệt"
                          className="w-4 h-4 accent-brand cursor-pointer rounded"
                        />
                      </th>
                    )}
                    <th className="th-cell w-12 text-center">STT</th>
                    <th className="th-cell">Thiết bị / Hostname</th>
                    <th className="th-cell">Nguồn</th>
                    <th className="th-cell">Mạng (IP / MAC)</th>
                    <th className="th-cell">Cấu hình thu thập</th>
                    <th className="th-cell">Trạng thái</th>
                    <th className="th-cell">Phát hiện gần nhất</th>
                    <th className="th-cell text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={showSelectCol ? 9 : 8} className="td-cell text-center text-ink-muted py-10">
                        Đang tải danh sách thiết bị phát hiện...
                      </td>
                    </tr>
                  ) : list.length === 0 ? (
                    <tr>
                      <td colSpan={showSelectCol ? 9 : 8} className="td-cell text-center text-ink-muted py-10">
                        Không có thiết bị nào trong danh sách này.
                      </td>
                    </tr>
                  ) : (
                    list.map((dev, idx) => {
                      const isSelectable = ['PENDING', 'VERIFY_CONFLICT'].includes(dev.approvalStatus);
                      const isChecked = isSelectable && selectedIds.includes(dev.id);
                      return (
                        <tr key={dev.id} className={`hover:bg-slate-50/70 ${isChecked ? 'bg-sky-50/50' : ''}`}>
                          {showSelectCol && (
                            <td className="td-cell text-center">
                              {isSelectable ? (
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectId(dev.id)}
                                  aria-label={`Chọn ${dev.hostname || dev.ipAddress}`}
                                  className="w-4 h-4 accent-brand cursor-pointer rounded"
                                />
                              ) : (
                                <span className="text-ink-muted/40">—</span>
                              )}
                            </td>
                          )}
                          <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                      <td className="td-cell">
                        <div className="font-medium text-ink-primary">{dev.hostname || 'Chưa phân giải tên'}</div>
                        <div className="text-xs text-ink-muted">
                          {dev.manufacturer || dev.macVendor || '—'} {dev.model || ''}
                        </div>
                        {dev.serialNumber && (
                          <div className="font-mono text-[11px] text-ink-secondary mt-0.5">SN: {dev.serialNumber}</div>
                        )}
                        {dev.conflictReason && (
                          <div className="mt-1 text-xs text-red-700 bg-red-50 border border-red-200 px-2 py-1 rounded flex items-center gap-1">
                            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                            {dev.conflictReason}
                          </div>
                        )}
                      </td>
                      <td className="td-cell">
                        <Badge
                          label={dev.source === 'AGENT' ? 'Windows Agent' : dev.source === 'BOTH' ? 'Agent + LAN' : 'LAN (Chưa cài Agent)'}
                          cls={
                            dev.source === 'LAN_DISCOVERY'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-blue-50 text-blue-700 border-blue-200'
                          }
                        />
                      </td>
                      <td className="td-cell font-mono text-xs">
                        <div>{dev.ipAddress || '—'}</div>
                        <div className="text-ink-muted">{dev.macAddress || '—'}</div>
                      </td>
                      <td className="td-cell text-xs">
                        {dev.cpuSummary ? (
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1 text-ink-primary">
                              <Cpu className="w-3.5 h-3.5 text-slate-400" /> {dev.cpuSummary}
                            </div>
                            <div className="text-ink-secondary">
                              RAM: {dev.ramTotalGb || '—'} GB • {dev.osName || '—'}
                            </div>
                          </div>
                        ) : (
                          <span className="text-ink-muted italic">Chưa cài Windows Agent (chỉ có thông tin mạng)</span>
                        )}
                      </td>
                      <td className="td-cell">
                        {dev.approvalStatus === 'PENDING' && <Badge label="Chờ duyệt" cls="bg-amber-50 text-amber-800 border-amber-200" />}
                        {dev.approvalStatus === 'VERIFY_CONFLICT' && <Badge label="Cần xác minh trùng" cls="bg-red-50 text-red-700 border-red-200" />}
                        {dev.approvalStatus === 'APPROVED' && (
                          <div>
                            <Link to={`/assets/${dev.asset?.id}`} className="text-xs font-semibold text-emerald-700 hover:underline block">
                              Đã duyệt: {dev.asset?.name || dev.asset?.assetCode}
                            </Link>
                            {dev.asset?.name && dev.asset?.assetCode && (
                              <div className="font-mono text-[11px] text-ink-muted">{dev.asset.assetCode}</div>
                            )}
                          </div>
                        )}
                        {dev.approvalStatus === 'IGNORED' && (
                          <div>
                            <Badge label="Đã bỏ qua" cls="bg-slate-100 text-slate-600 border-slate-200" />
                            {dev.ignoreReason && <div className="text-[11px] text-ink-muted mt-0.5">{dev.ignoreReason}</div>}
                          </div>
                        )}
                      </td>
                      <td className="td-cell text-xs text-ink-secondary">{formatRelativeTime(dev.lastSeenAt)}</td>
                      <td className="td-cell text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {['PENDING', 'VERIFY_CONFLICT'].includes(dev.approvalStatus) && can('discovery.approve') && (
                            <>
                              <Link to={`/discovery/approve/${dev.id}`} className="btn-primary px-2.5 py-1.5 text-xs">
                                <CheckCircle className="w-3.5 h-3.5" /> Duyệt
                              </Link>
                              <Link
                                to={`/discovery/approve/${dev.id}?mode=link`}
                                className="btn-secondary text-brand border-sky-200 bg-sky-50 hover:bg-sky-100 px-2.5 py-1.5 text-xs"
                                title="Gắn Agent này vào tài sản đã tồn tại (VD: sau khi cài lại Windows)"
                              >
                                <Link2 className="w-3.5 h-3.5" /> Gắn TS có sẵn
                              </Link>
                              <button
                                disabled={busyId === dev.id}
                                onClick={() => handleIgnore(dev)}
                                className="btn-secondary px-2.5 py-1.5 text-xs"
                              >
                                <XCircle className="w-3.5 h-3.5" /> Bỏ qua
                              </button>
                            </>
                          )}
                          {dev.approvalStatus === 'IGNORED' && can('discovery.approve') && (
                            <button
                              disabled={busyId === dev.id}
                              onClick={() => handleRestore(dev)}
                              className="btn-secondary px-2.5 py-1.5 text-xs"
                            >
                              <RotateCcw className="w-3.5 h-3.5" /> Khôi phục
                            </button>
                          )}
                        </div>
                      </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {/* Registered Agents Tab */}
      {tab === 'agents' && (
        <div className="panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th className="th-cell w-12 text-center">STT</th>
                  <th className="th-cell">Agent UID / Hostname</th>
                  <th className="th-cell">Tài sản liên kết</th>
                  <th className="th-cell">Trạng thái</th>
                  <th className="th-cell">Phiên bản</th>
                  <th className="th-cell">IP / Hệ điều hành</th>
                  <th className="th-cell">Heartbeat gần nhất</th>
                  <th className="th-cell text-right">Điều khiển</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="td-cell text-center text-ink-muted py-10">
                      Đang tải danh sách Windows Agent...
                    </td>
                  </tr>
                ) : agents.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="td-cell text-center text-ink-muted py-10">
                      Chưa có Windows Agent nào đăng ký kết nối.
                    </td>
                  </tr>
                ) : (
                  agents.map((ag, idx) => (
                    <tr key={ag.id} className="hover:bg-slate-50/70">
                      <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                      <td className="td-cell">
                        <div className="font-mono text-xs font-semibold text-ink-primary">{ag.agentUid}</div>
                        <div className="text-xs text-ink-secondary">{ag.hostname}</div>
                      </td>
                      <td className="td-cell">
                        {ag.asset ? (
                          <div>
                            <Link to={`/assets/${ag.asset.id}`} className="text-xs font-semibold text-brand hover:underline block">
                              {ag.asset.name || ag.asset.assetCode}
                            </Link>
                            {ag.asset.name && (
                              <div className="font-mono text-[11px] text-ink-muted">{ag.asset.assetCode}</div>
                            )}
                          </div>
                        ) : (
                          <Badge label="Chưa duyệt tài sản" cls="bg-amber-50 text-amber-800 border-amber-200" />
                        )}
                      </td>
                      <td className="td-cell">
                        <AgentStatusBadge status={ag.computedStatus || ag.status} />
                      </td>
                      <td className="td-cell font-mono text-xs">v{ag.agentVersion}</td>
                      <td className="td-cell text-xs">
                        <div className="font-mono">{ag.lastIpAddress || '—'}</div>
                        <div className="text-ink-muted">{ag.osSummary || '—'}</div>
                      </td>
                      <td className="td-cell text-xs text-ink-secondary">{formatRelativeTime(ag.lastHeartbeatAt)}</td>
                      <td className="td-cell text-right">
                        {ag.status !== 'REVOKED' && can('admin.settings') && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              disabled={busyId === `sync-${ag.id}`}
                              onClick={() => handleSyncCommand(ag)}
                              className="btn-secondary px-2 py-1 text-xs"
                              title="Gửi lệnh đồng bộ cấu hình"
                            >
                              <Terminal className="w-3.5 h-3.5" /> Đồng bộ
                            </button>
                            <button
                              disabled={busyId === ag.id}
                              onClick={() => handleRevokeAgent(ag)}
                              className="btn-secondary text-red-600 hover:bg-red-50 px-2 py-1 text-xs"
                            >
                              Thu hồi
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* LAN Discovery Networks & Scan History Tab */}
      {tab === 'networks' && (
        <div className="space-y-4">
          <div className="panel overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-ink-primary">Danh sách dải mạng khai báo (LAN Discovery)</h2>
                <p className="text-xs text-ink-muted">LAN Discovery hỗ trợ phát hiện thiết bị và tìm máy chưa cài Windows Agent.</p>
              </div>
              {can('discovery.scan') && (
                <button onClick={openCreateNetwork} className="btn-primary text-xs">
                  <Plus className="w-3.5 h-3.5" /> Thêm dải mạng
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th-cell w-12 text-center">STT</th>
                    <th className="th-cell">Tên khu vực / Mạng</th>
                    <th className="th-cell">Dải CIDR</th>
                    <th className="th-cell">VLAN</th>
                    <th className="th-cell">Mô tả</th>
                    <th className="th-cell text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="td-cell text-center text-ink-muted py-10">
                        Đang tải danh sách dải mạng...
                      </td>
                    </tr>
                  ) : networks.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="td-cell text-center text-ink-muted py-10">
                        Chưa khai báo dải mạng LAN nào.
                      </td>
                    </tr>
                  ) : (
                    networks.map((n, idx) => (
                      <tr key={n.id} className="hover:bg-slate-50/70">
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell font-medium">{n.name}</td>
                        <td className="td-cell font-mono text-xs">{n.cidr}</td>
                        <td className="td-cell text-xs font-medium">{n.vlan || '—'}</td>
                        <td className="td-cell text-xs text-ink-secondary">{n.description || '—'}</td>
                        <td className="td-cell text-right">
                          {can('discovery.scan') && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                disabled={scanningId === n.id}
                                onClick={() => handleRunScan(n.id)}
                                className="btn-primary px-2.5 py-1.5 text-xs"
                              >
                                <Play className="w-3.5 h-3.5" />
                                {scanningId === n.id ? 'Đang quét...' : 'Quét ngay'}
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditNetwork(n)}
                                className="btn-secondary px-2 py-1.5 text-xs"
                                title="Chỉnh sửa dải mạng"
                                aria-label="Chỉnh sửa dải mạng"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteNetwork(n)}
                                className="btn-secondary text-red-600 hover:bg-red-50 px-2 py-1.5 text-xs"
                                title="Xóa dải mạng"
                                aria-label="Xóa dải mạng"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="panel overflow-hidden">
            <div className="px-4 py-3 border-b border-line">
              <h2 className="text-sm font-semibold text-ink-primary">Lịch sử quét mạng</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th className="th-cell w-12 text-center">STT</th>
                    <th className="th-cell">Dải mạng</th>
                    <th className="th-cell">Hình thức</th>
                    <th className="th-cell">Người thực hiện</th>
                    <th className="th-cell">Host phản hồi / Mới</th>
                    <th className="th-cell">Thời điểm</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={6} className="td-cell text-center text-ink-muted py-10">
                        Đang tải lịch sử quét mạng...
                      </td>
                    </tr>
                  ) : scans.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="td-cell text-center text-ink-muted py-10">
                        Chưa có lượt quét mạng nào được thực hiện.
                      </td>
                    </tr>
                  ) : (
                    scans.map((s, idx) => (
                      <tr key={s.id}>
                        <td className="td-cell text-center font-mono text-xs text-ink-muted tabular-nums">{idx + 1}</td>
                        <td className="td-cell text-xs">
                          <span className="font-medium">{s.network?.name}</span>{' '}
                          <span className="font-mono text-ink-muted">({s.network?.cidr})</span>
                        </td>
                        <td className="td-cell text-xs">{s.triggerType === 'MANUAL' ? 'Quét thủ công' : 'Định kỳ'}</td>
                        <td className="td-cell text-xs">{s.triggeredBy || '—'}</td>
                        <td className="td-cell text-xs tabular-nums">
                          {s.hostsAlive} phản hồi / <strong className="text-brand">{s.newDevicesFound} mới</strong>
                        </td>
                        <td className="td-cell text-xs text-ink-secondary">{formatDateTime(s.startedAt)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Network Modal */}
      <Modal
        open={netModalOpen}
        onClose={() => setNetModalOpen(false)}
        title={editingNetwork ? 'Chỉnh sửa dải mạng LAN Discovery' : 'Khai báo dải mạng LAN Discovery'}
        maxWidth="max-w-lg"
      >
        <form onSubmit={handleSaveNetwork} className="space-y-3.5">
          {netFormErr && (
            <div className="p-3 rounded-md bg-red-50 border border-red-200 text-red-700 text-xs">
              {netFormErr}
            </div>
          )}
          <div>
            <label className="label-field">Tên khu vực / VLAN <span className="text-red-500">*</span></label>
            <input required value={netForm.name} onChange={(e) => setNetForm({ ...netForm, name: e.target.value })} className="input-field" placeholder="VD: Mạng Văn phòng Tầng 3" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-field">Dải IP (CIDR) <span className="text-red-500">*</span></label>
              <input
                required
                value={netForm.cidr}
                onChange={(e) => setNetForm({ ...netForm, cidr: e.target.value })}
                className="input-field font-mono"
                placeholder="VD: 10.30.11.0/24"
              />
              <p className="text-[11px] text-ink-muted mt-1">
                Định dạng <code className="font-mono">IP/Prefix</code> (VD: <code className="font-mono">10.30.11.0/24</code> quét từ .1 đến .254).
              </p>
            </div>
            <div>
              <label className="label-field">VLAN</label>
              <input value={netForm.vlan} onChange={(e) => setNetForm({ ...netForm, vlan: e.target.value })} className="input-field" placeholder="VD: VLAN 11" />
            </div>
          </div>
          <div>
            <label className="label-field">Mô tả</label>
            <input value={netForm.description} onChange={(e) => setNetForm({ ...netForm, description: e.target.value })} className="input-field" placeholder="Ghi chú phạm vi phòng ban / khu vực" />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-line">
            <button type="button" onClick={() => setNetModalOpen(false)} className="btn-secondary">Hủy</button>
            <button type="submit" disabled={savingNetwork} className="btn-primary">
              {savingNetwork ? 'Đang lưu...' : editingNetwork ? 'Lưu thay đổi' : 'Lưu dải mạng'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
