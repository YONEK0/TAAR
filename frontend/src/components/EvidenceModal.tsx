import { useEffect } from 'react';
import { ExternalLink, ImageOff, X } from 'lucide-react';
import type { Evidence } from '../types';

interface EvidenceModalProps {
  evidence: Evidence | null;
  onClose: () => void;
}

export default function EvidenceModal({ evidence, onClose }: EvidenceModalProps) {
  useEffect(() => {
    if (!evidence) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [evidence, onClose]);

  if (!evidence) return null;

  return (
    <div className="modal-backdrop" onClick={onClose} data-testid="evidence-modal">
      <div
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`证据 ${evidence.evidence_id}`}
        onClick={(e) => e.stopPropagation()}
      >
        <header className="modal-head">
          <div className="modal-title">
            <span className="evidence-tag">{evidence.evidence_id}</span>
            <span className="modal-filename" title={evidence.filename}>
              {evidence.filename}
            </span>
          </div>
          <div className="modal-actions">
            <a
              className="icon-btn"
              href={evidence.url}
              target="_blank"
              rel="noreferrer"
              title="在新标签页打开原图"
            >
              <ExternalLink size={18} />
            </a>
            <button type="button" className="icon-btn" onClick={onClose} title="关闭" data-testid="evidence-modal-close">
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="modal-body">
          <img
            src={evidence.url}
            alt={`${evidence.evidence_id} ${evidence.filename}`}
            onError={(e) => {
              const parent = e.currentTarget.parentElement;
              e.currentTarget.style.display = 'none';
              if (parent) parent.classList.add('img-broken');
            }}
          />
          <div className="img-fallback">
            <ImageOff size={28} />
            <span>原图无法加载</span>
          </div>
        </div>
        <footer className="modal-foot">
          <span>编号 {evidence.evidence_id}</span>
          <span className="dot-sep">·</span>
          <span>{evidence.filename}</span>
        </footer>
      </div>
    </div>
  );
}
