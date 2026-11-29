import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Cpu,
  FileJson,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { Analysis, CaseRecord, ReplayResponse, RevisionRequest } from '../types';
import {
  createRevision,
  getCase,
  getReplay,
  inferCase,
  putAnalysis,
  ApiError,
} from '../api';
import { sourceLabel, sourceTone } from '../utils/format';
import CandidateList from './CandidateList';
import ComparisonPanel from './ComparisonPanel';
import EvidenceModal from './EvidenceModal';
import EvidencePanel from './EvidencePanel';
import ReplayView from './ReplayView';
import RevisionForm from './RevisionForm';

interface WorkspaceProps {
  record: CaseRecord;
  onRecordChange: (record: CaseRecord) => void;
  onExit: () => void;
}

function nearestTime(frames: { t_s: number }[], target: number): number {
  let best = frames[0]?.t_s ?? 0;
  let diff = Infinity;
  for (const frame of frames) {
    const d = Math.abs(frame.t_s - target);
    if (d < diff) {
      diff = d;
      best = frame.t_s;
    }
  }
  return best;
}

function formatDate(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function Workspace({ record, onRecordChange, onExit }: WorkspaceProps) {
  const analysis = record.analysis ?? null;
  const candidates = useMemo(() => analysis?.candidates ?? [], [analysis]);
  const specs = analysis?.vehicle_specs;
  const vehicleIds = useMemo(() => {
    if (analysis) return Object.keys(analysis.vehicle_specs);
    return ['A', 'B'];
  }, [analysis]);

  const [selectedId, setSelectedId] = useState<string | null>(
    candidates[0]?.id ?? null,
  );
  const [replay, setReplay] = useState<ReplayResponse | null>(null);
  const [replayLoading, setReplayLoading] = useState(false);
  const [replayError, setReplayError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [viewTime, setViewTime] = useState(0);
  const viewTimeRef = useRef<number | null>(null);

  const [inferBusy, setInferBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [modalEvidenceId, setModalEvidenceId] = useState<string | null>(null);

  const importRef = useRef<HTMLInputElement>(null);

  // 保证选中候选始终有效
  useEffect(() => {
    if (candidates.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (!selectedId || !candidates.some((c) => c.id === selectedId)) {
      setSelectedId(candidates[0].id);
    }
  }, [candidates, selectedId]);

  // 请求回放；切换候选时按最近帧保留当前查看时刻
  useEffect(() => {
    if (!selectedId) {
      setReplay(null);
      setReplayLoading(false);
      setReplayError(null);
      return;
    }
    let cancelled = false;
    setReplayLoading(true);
    setReplayError(null);
    getReplay(record.case_id, selectedId)
      .then((res) => {
        if (cancelled) return;
        setReplay(res);
        const sorted = (res.frames ?? []).slice().sort((a, b) => a.t_s - b.t_s);
        if (sorted.length) {
          const previous = viewTimeRef.current;
          const nextTime = previous == null ? sorted[0].t_s : nearestTime(sorted, previous);
          setViewTime(nextTime);
          viewTimeRef.current = nextTime;
        } else {
          setViewTime(0);
          viewTimeRef.current = 0;
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setReplay(null);
        setReplayError(err instanceof Error ? err.message : '回放请求失败');
      })
      .finally(() => {
        if (!cancelled) setReplayLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [record.case_id, selectedId, analysis, reloadKey]);

  const handleTimeChange = useCallback((t: number) => {
    viewTimeRef.current = t;
    setViewTime(t);
  }, []);

  const reloadCase = useCallback(async () => {
    try {
      const updated = await getCase(record.case_id);
      onRecordChange(updated);
      setActionError(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : '刷新案件失败');
    }
  }, [record.case_id, onRecordChange]);

  const handleInfer = async () => {
    setActionError(null);
    setActionNotice(null);
    setInferBusy(true);
    try {
      await inferCase(record.case_id);
      const updated = await getCase(record.case_id);
      onRecordChange(updated);
      setActionNotice('模型推断完成，分析结果已更新');
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? `模型推断失败：${err.message}`
          : err instanceof Error
            ? `模型推断失败：${err.message}`
            : '模型推断失败',
      );
    } finally {
      setInferBusy(false);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setActionError(null);
    setActionNotice(null);
    setImportBusy(true);
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('JSON 解析失败，请检查文件格式');
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('分析文件顶层必须是一个 JSON 对象');
      }
      await putAnalysis(record.case_id, parsed as Analysis);
      const updated = await getCase(record.case_id);
      onRecordChange(updated);
      setActionNotice(`已导入 ${file.name} 并标记为人工导入`);
    } catch (err) {
      setActionError(
        err instanceof Error ? `导入失败：${err.message}` : '导入失败',
      );
    } finally {
      setImportBusy(false);
      if (importRef.current) importRef.current.value = '';
    }
  };

  const handleRevision = async (candidateId: string, body: RevisionRequest) => {
    setActionError(null);
    setActionNotice(null);
    const result = await createRevision(record.case_id, candidateId, body);
    const nestedCandidate = (result?.candidate as { id?: unknown } | undefined)?.id;
    const nestedRevision = (result?.revision as { candidate_id?: unknown } | undefined)?.candidate_id;
    const rawNewId = nestedRevision ?? nestedCandidate ?? result?.candidate_id ?? result?.id;
    const updated = await getCase(record.case_id);
    onRecordChange(updated);
    if (typeof rawNewId === 'string' && rawNewId) {
      setSelectedId(rawNewId);
    }
    setActionNotice(`已基于 ${candidateId} 生成复核副本并重新计算`);
  };

  const modalEvidence =
    record.evidence.find((ev) => ev.evidence_id === modalEvidenceId) ?? null;

  const pending = !analysis;
  const sourceIcon =
    record.source === 'vlm' ? Cpu : record.source === 'manual' ? FileJson : Sparkles;

  const SourceIcon = sourceIcon;

  return (
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-left">
          <button
            type="button"
            className="brand-btn"
            onClick={onExit}
            title="返回首页"
            data-testid="back-home"
          >
            <span className="brand-mark brand-mark-sm">
              <ShieldCheck size={18} strokeWidth={2.2} />
            </span>
            <span className="brand-name">TAAR</span>
          </button>
          <span className="topbar-divider" aria-hidden="true" />
          <div className="case-ident">
            <span className="case-title" data-testid="case-title">
              {record.title || '未命名案件'}
            </span>
            <span className="case-meta">
              案件编号 <code data-testid="case-id">{record.case_id}</code>
              {record.created_at ? ` · ${formatDate(record.created_at)}` : ''}
            </span>
          </div>
        </div>

        <div className="topbar-right">
          <span
            className={`source-badge ${sourceTone(record.source)}`}
            data-testid="source-badge"
          >
            <SourceIcon size={14} />
            {sourceLabel(record.source)}
          </span>
          <button
            type="button"
            className="btn btn-ghost-light"
            onClick={reloadCase}
            title="刷新案件"
            data-testid="refresh-case"
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </header>

      {(actionError || record.inference_error || actionNotice) && (
        <div className="workspace-alerts">
          {(actionError || record.inference_error) && (
            <div className="alert alert-error" role="alert" data-testid="workspace-error">
              <AlertTriangle size={17} />
              <span className="alert-text">{actionError ?? record.inference_error}</span>
              <button type="button" className="alert-action" onClick={reloadCase}>
                <RefreshCw size={14} />
                重试
              </button>
              {actionError && (
                <button
                  type="button"
                  className="alert-close"
                  onClick={() => setActionError(null)}
                  aria-label="关闭提示"
                >
                  <X size={15} />
                </button>
              )}
            </div>
          )}
          {actionNotice && !actionError && (
            <div className="alert alert-success" data-testid="workspace-notice">
              <span className="alert-text">{actionNotice}</span>
              <button
                type="button"
                className="alert-close"
                onClick={() => setActionNotice(null)}
                aria-label="关闭提示"
              >
                <X size={15} />
              </button>
            </div>
          )}
        </div>
      )}

      {record.notes && (
        <div className="case-notes" title={record.notes}>
          案件说明：{record.notes}
        </div>
      )}

      <div className="workspace-toolbar">
        <div className="toolbar-info">
          {analysis ? (
            <>
              已载入分析 · {candidates.length} 组候选 ·{' '}
              <span className="toolbar-source">{sourceLabel(record.source)}</span>
            </>
          ) : (
            '尚未获得分析结果'
          )}
        </div>
        <div className="toolbar-actions">
          <button
            type="button"
            className="btn btn-outline"
            onClick={handleInfer}
            disabled={inferBusy || importBusy}
            data-testid="infer-button"
          >
            {inferBusy ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
            {inferBusy ? '推断中…' : '模型推断'}
          </button>
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => importRef.current?.click()}
            disabled={inferBusy || importBusy}
            data-testid="import-json-button"
          >
            {importBusy ? <Loader2 size={16} className="spin" /> : <FileJson size={16} />}
            {importBusy ? '导入中…' : '导入 JSON'}
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(e) => handleImportFile(e.target.files?.[0])}
            data-testid="import-json-input"
          />
        </div>
      </div>

      {pending && (
        <div className="pending-banner" data-testid="pending-banner">
          <Camera size={20} />
          <div>
            <strong>图片已保存，待模型推断</strong>
            <span>
              可点击「模型推断」调用视觉语言模型，或使用「导入 JSON」载入符合契约的分析结果。
            </span>
          </div>
        </div>
      )}

      <div className="workspace-grid">
        <EvidencePanel
          evidence={record.evidence}
          onOpen={(id) => setModalEvidenceId(id)}
        />
        <CandidateList
          candidates={candidates}
          selectedId={selectedId}
          revisions={record.revisions}
          onSelect={(id) => setSelectedId(id)}
        />
        <ReplayView
          replay={replay}
          loading={replayLoading}
          error={replayError}
          candidate={candidates.find((c) => c.id === selectedId) ?? null}
          specs={specs}
          viewTime={viewTime}
          onTimeChange={handleTimeChange}
          onRetry={() => setReloadKey((k) => k + 1)}
        />
      </div>

      <div className="lower-grid">
        <ComparisonPanel
          replay={replay}
          evidence={record.evidence}
          onOpenEvidence={(id) => setModalEvidenceId(id)}
        />
        <RevisionForm
          candidates={candidates}
          selectedId={selectedId}
          vehicles={vehicleIds}
          onSubmit={handleRevision}
        />
      </div>

      <EvidenceModal evidence={modalEvidence} onClose={() => setModalEvidenceId(null)} />
    </div>
  );
}