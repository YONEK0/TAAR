import {
  CircleCheck,
  CircleHelp,
  CircleX,
  Image as ImageIcon,
  MapPin,
  Ruler,
  Scale,
} from 'lucide-react';
import type { Evidence, ReplayResponse } from '../types';
import { fmtCoord, fmtNum } from '../utils/format';

interface ComparisonPanelProps {
  replay: ReplayResponse | null;
  evidence: Evidence[];
  onOpenEvidence: (evidenceId: string) => void;
}

const STATUS_META: Record<
  string,
  { icon: typeof CircleCheck; className: string; label: string }
> = {
  一致: { icon: CircleCheck, className: 'status-ok', label: '一致' },
  冲突: { icon: CircleX, className: 'status-conflict', label: '冲突' },
  材料不足: { icon: CircleHelp, className: 'status-unknown', label: '材料不足' },
};

export default function ComparisonPanel({ replay, evidence, onOpenEvidence }: ComparisonPanelProps) {
  const comparison = replay ? Object.entries(replay.comparison) : [];
  const ready = replay?.status === 'ready';

  return (
    <section className="panel comparison-panel">
      <header className="panel-head">
        <div className="panel-title">
          <Scale size={16} />
          <span>证据比对</span>
        </div>
        <span className="panel-head-note">停位 · 接触部位</span>
      </header>

      {!ready || comparison.length === 0 ? (
        <div className="panel-empty">
          <Scale size={22} />
          <span>{ready ? '暂无比对结果' : '回放不可用，暂无法比对'}</span>
        </div>
      ) : (
        <div className="comparison-grid">
          {comparison
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([vehicleId, comp]) => {
              const meta = STATUS_META[comp.contact_part_status] ?? STATUS_META['材料不足'];
              const StatusIcon = meta.icon;
              const evidenceTarget =
                comp.evidence_ids.find((id) => evidence.some((e) => e.evidence_id === id)) ??
                (evidence.some((e) => e.evidence_id === 'E02')
                  ? 'E02'
                  : comp.evidence_ids[0]);
              const canOpen = evidence.some((e) => e.evidence_id === evidenceTarget);

              return (
                <article className="comparison-card" key={vehicleId}>
                  <div className="comparison-card-head">
                    <span className={`vehicle-chip vehicle-${vehicleId}`}>车 {vehicleId}</span>
                    <span className={`status-chip ${meta.className}`} data-testid={`contact-status-${vehicleId}`}>
                      <StatusIcon size={13} />
                      接触部位{meta.label}
                    </span>
                  </div>

                  <dl className="comparison-dl">
                    <div className="comparison-row">
                      <dt>
                        <MapPin size={13} />
                        参考停位
                      </dt>
                      <dd>{fmtCoord(comp.reference_rest_center_xy_m)}</dd>
                    </div>
                    <div className="comparison-row">
                      <dt>
                        <MapPin size={13} />
                        模拟停位
                      </dt>
                      <dd>{fmtCoord(comp.simulated_rest_center_xy_m)}</dd>
                    </div>
                    <div className="comparison-row comparison-row-emph">
                      <dt>
                        <Ruler size={13} />
                        停位偏差
                      </dt>
                      <dd data-testid={`rest-error-${vehicleId}`}>
                        {comp.rest_error_m != null
                          ? `${fmtNum(comp.rest_error_m)} m`
                          : '未知 / 材料不足'}
                      </dd>
                    </div>
                    <div className="comparison-row">
                      <dt>观测受损部位</dt>
                      <dd>{comp.observed_contact_part ?? '未知'}</dd>
                    </div>
                    <div className="comparison-row">
                      <dt>模拟接触部位</dt>
                      <dd>{comp.simulated_contact_part ?? '未知'}</dd>
                    </div>
                  </dl>

                  {canOpen && (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => onOpenEvidence(evidenceTarget)}
                      data-testid={`open-evidence-${vehicleId}`}
                    >
                      <ImageIcon size={14} />
                      打开 {evidenceTarget} 核对受损部位
                    </button>
                  )}
                </article>
              );
            })}
        </div>
      )}
      {ready && comparison.length > 0 && (
        <p className="comparison-note">停位偏差取模拟停车中心与参考停车中心的平面欧氏距离。</p>
      )}
    </section>
  );
}