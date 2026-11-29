import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, CheckCircle2, GitBranch, Loader2, Send } from 'lucide-react';
import type { Candidate, RevisionRequest } from '../types';
import { fmtSpeed } from '../utils/format';

interface RevisionFormProps {
  candidates: Candidate[];
  selectedId: string | null;
  vehicles: string[];
  onSubmit: (candidateId: string, body: RevisionRequest) => Promise<void>;
}

export default function RevisionForm({
  candidates,
  selectedId,
  vehicles,
  onSubmit,
}: RevisionFormProps) {
  const [candidateId, setCandidateId] = useState(selectedId ?? candidates[0]?.id ?? '');
  const [vehicleId, setVehicleId] = useState(vehicles[0] ?? 'A');
  const [speed, setSpeed] = useState('');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // 跟随当前选中的候选，保持表单与工作区一致
  useEffect(() => {
    if (selectedId && candidates.some((c) => c.id === selectedId)) {
      setCandidateId(selectedId);
    }
  }, [selectedId, candidates]);

  // 跟随当前选中的候选，保持表单默认值一致
  const effectiveCandidate = candidates.some((c) => c.id === candidateId)
    ? candidateId
    : (selectedId ?? candidates[0]?.id ?? '');

  const chosen = candidates.find((c) => c.id === effectiveCandidate);
  const currentSpeed = chosen?.vehicles[vehicleId]?.speed_mps ?? null;

  const speedNumber = Number(speed);
  const speedValid = speed !== '' && Number.isFinite(speedNumber) && speedNumber >= 0;
  const reasonValid = reason.trim().length > 0;
  const canSubmit = Boolean(effectiveCandidate) && speedValid && reasonValid && !submitting;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setError(null);
    setDone(false);
    setSubmitting(true);
    try {
      await onSubmit(effectiveCandidate, {
        vehicle_id: vehicleId,
        speed_mps: speedNumber,
        reason: reason.trim(),
      });
      setDone(true);
      setReason('');
      setSpeed('');
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交复核失败，请重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel revision-panel">
      <header className="panel-head">
        <div className="panel-title">
          <GitBranch size={16} />
          <span>人工复核</span>
        </div>
        <span className="panel-head-note">生成候选副本</span>
      </header>

      {candidates.length === 0 ? (
        <div className="panel-empty">
          <GitBranch size={22} />
          <span>暂无可复核的候选</span>
        </div>
      ) : (
        <form className="revision-form" onSubmit={handleSubmit} data-testid="revision-form">
          <div className="form-grid">
            <label className="field">
              <span className="field-label">复核候选</span>
              <select
                className="input select"
                value={effectiveCandidate}
                onChange={(e) => setCandidateId(e.target.value)}
                data-testid="revision-candidate"
              >
                {candidates.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id}
                    {c.parent_id ? `（副本·父 ${c.parent_id}）` : ''}
                  </option>
                ))}
              </select>
            </label>

            <label className="field">
              <span className="field-label">车辆</span>
              <select
                className="input select"
                value={vehicleId}
                onChange={(e) => setVehicleId(e.target.value)}
                data-testid="revision-vehicle"
              >
                {vehicles.map((v) => (
                  <option key={v} value={v}>
                    车 {v}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="field">
            <span className="field-label">
              新入射速度（m/s）
              <span className="field-hint">当前：{fmtSpeed(currentSpeed)}</span>
            </span>
            <input
              className="input"
              type="number"
              inputMode="decimal"
              min={0}
              step={0.1}
              placeholder="例如 14"
              value={speed}
              onChange={(e) => setSpeed(e.target.value)}
              data-testid="revision-speed"
            />
          </label>

          <label className="field">
            <span className="field-label">
              修改原因 <span className="required-mark">必填</span>
            </span>
            <textarea
              className="input textarea"
              rows={2}
              placeholder="说明依据，例如：依据 EDR 记录调整后车入射速度"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              data-testid="revision-reason"
            />
          </label>

          {error && (
            <div className="inline-error" role="alert" data-testid="revision-error">
              <AlertCircle size={15} />
              {error}
            </div>
          )}
          {done && (
            <div className="inline-success" data-testid="revision-success">
              <CheckCircle2 size={15} />
              已生成复核副本并重新计算回放
            </div>
          )}

          <button
            type="submit"
            className="btn btn-primary btn-block"
            disabled={!canSubmit}
            data-testid="revision-submit"
          >
            {submitting ? <Loader2 size={17} className="spin" /> : <Send size={17} />}
            {submitting ? '正在重算…' : '提交复核并重算'}
          </button>
        </form>
      )}
    </section>
  );
}