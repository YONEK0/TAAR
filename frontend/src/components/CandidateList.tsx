import { Check, GitBranch, ListChecks } from 'lucide-react';
import type { Candidate, Revision } from '../types';
import { fmtSpeed } from '../utils/format';

interface CandidateListProps {
  candidates: Candidate[];
  selectedId: string | null;
  revisions: Revision[];
  onSelect: (candidateId: string) => void;
}

export default function CandidateList({
  candidates,
  selectedId,
  revisions,
  onSelect,
}: CandidateListProps) {
  return (
    <section className="panel candidate-panel">
      <header className="panel-head">
        <div className="panel-title">
          <ListChecks size={16} />
          <span>候选方案</span>
        </div>
        <span className="count-badge">{candidates.length}</span>
      </header>

      {candidates.length === 0 ? (
        <div className="panel-empty">
          <ListChecks size={22} />
          <span>尚无候选参数</span>
          <span className="panel-empty-hint">请运行模型推断或导入分析 JSON</span>
        </div>
      ) : (
        <ul className="candidate-list">
          {candidates.map((candidate) => {
            const isSelected = candidate.id === selectedId;
            const revision = revisions.find((r) => r.candidate_id === candidate.id);
            const aSpeed = candidate.vehicles.A?.speed_mps ?? null;
            const bSpeed = candidate.vehicles.B?.speed_mps ?? null;
            return (
              <li key={candidate.id}>
                <button
                  type="button"
                  className={`candidate-card${isSelected ? ' is-selected' : ''}`}
                  onClick={() => onSelect(candidate.id)}
                  aria-pressed={isSelected}
                  data-testid={`candidate-card-${candidate.id}`}
                >
                  <div className="candidate-row">
                    <div className="candidate-id-wrap">
                      <span className="candidate-id">{candidate.id}</span>
                      {candidate.parent_id && (
                        <span className="chip chip-parent" title={`父候选 ${candidate.parent_id}`}>
                          <GitBranch size={11} />
                          复核副本
                        </span>
                      )}
                    </div>
                    {isSelected && (
                      <span className="candidate-selected-flag">
                        <Check size={13} />
                        当前
                      </span>
                    )}
                  </div>

                  <div className="speed-grid">
                    <div className="speed-cell speed-a">
                      <span className="speed-label">车 A 入射速度</span>
                      <span className="speed-value">{fmtSpeed(aSpeed)}</span>
                    </div>
                    <div className="speed-cell speed-b">
                      <span className="speed-label">车 B 入射速度</span>
                      <span className="speed-value">{fmtSpeed(bSpeed)}</span>
                    </div>
                  </div>

                  <div className="candidate-meta">
                    <span className="chip chip-assume">演示假设</span>
                    {candidate.parent_id && (
                      <span className="candidate-parent">
                        父候选 <strong>{candidate.parent_id}</strong>
                      </span>
                    )}
                  </div>

                  {revision && (
                    <p className="candidate-revision" title={revision.reason}>
                      复核：车 {revision.vehicle_id} {revision.old_speed_mps ?? '未知'} →{' '}
                      {revision.new_speed_mps} m/s
                    </p>
                  )}

                  {candidate.assumptions.length > 0 && (
                    <ul className="assumption-list">
                      {candidate.assumptions.map((text, i) => (
                        <li key={i}>{text}</li>
                      ))}
                    </ul>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
