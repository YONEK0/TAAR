import { ImageOff, Images } from 'lucide-react';
import type { Evidence } from '../types';

interface EvidencePanelProps {
  evidence: Evidence[];
  onOpen: (evidenceId: string) => void;
}

export default function EvidencePanel({ evidence, onOpen }: EvidencePanelProps) {
  return (
    <aside className="panel evidence-panel">
      <header className="panel-head">
        <div className="panel-title">
          <Images size={16} />
          <span>现场证据</span>
        </div>
        <span className="count-badge">{evidence.length}</span>
      </header>

      {evidence.length === 0 ? (
        <div className="panel-empty">
          <ImageOff size={22} />
          <span>本案暂无图片证据</span>
        </div>
      ) : (
        <ul className="evidence-grid">
          {evidence.map((ev) => (
            <li key={ev.evidence_id}>
              <button
                type="button"
                className="evidence-thumb"
                onClick={() => onOpen(ev.evidence_id)}
                title={`${ev.evidence_id} · ${ev.filename}`}
                data-testid={`evidence-thumb-${ev.evidence_id}`}
              >
                <span className="evidence-thumb-imgwrap">
                  <img
                    src={ev.url}
                    alt={`${ev.evidence_id} ${ev.filename}`}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                      e.currentTarget.parentElement?.classList.add('is-broken');
                    }}
                  />
                  <span className="evidence-thumb-fallback">
                    <ImageOff size={18} />
                  </span>
                  <span className="evidence-thumb-tag">{ev.evidence_id}</span>
                </span>
                <span className="evidence-thumb-name" title={ev.filename}>
                  {ev.filename}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="panel-hint">点击缩略图查看原图</p>
    </aside>
  );
}
