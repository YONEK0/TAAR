import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowLeft, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import type { CaseRecord } from './types';
import { createCase, createDemoCase, getCase } from './api';
import Home from './components/Home';
import Workspace from './components/Workspace';

const STORAGE_KEY = 'taar.case_id';

type Phase = 'idle' | 'loading' | 'ready' | 'error';

export default function App() {
  const [caseId, setCaseId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [record, setRecord] = useState<CaseRecord | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const recordRef = useRef<CaseRecord | null>(record);
  recordRef.current = record;

  const persist = (id: string | null) => {
    try {
      if (id) localStorage.setItem(STORAGE_KEY, id);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* localStorage 不可用时忽略 */
    }
  };

  // 按 caseId 载入（含刷新恢复）
  useEffect(() => {
    if (!caseId) {
      setPhase('idle');
      return;
    }
    if (recordRef.current && recordRef.current.case_id === caseId) {
      setPhase('ready');
      return;
    }
    let cancelled = false;
    setPhase('loading');
    setError(null);
    getCase(caseId)
      .then((data) => {
        if (cancelled) return;
        setRecord(data);
        setPhase('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : '载入案件失败');
        setPhase('error');
      });
    return () => {
      cancelled = true;
    };
  }, [caseId, reloadToken]);

  const adopt = (data: CaseRecord) => {
    setRecord(data);
    setError(null);
    setPhase('ready');
    setCaseId(data.case_id);
    persist(data.case_id);
  };

  const handleDemo = async () => {
    const data = await createDemoCase();
    adopt(data);
  };

  const handleUpload = async (files: File[], notes: string) => {
    const data = await createCase(files, notes);
    adopt(data);
  };

  const handleExit = () => {
    persist(null);
    setCaseId(null);
    setRecord(null);
    setPhase('idle');
    setError(null);
  };

  if (!caseId) {
    return <Home onDemo={handleDemo} onUpload={handleUpload} />;
  }

  if (phase === 'loading' || phase === 'idle') {
    return (
      <div className="screen-state">
        <div className="screen-state-card">
          <span className="brand-mark">
            <ShieldCheck size={22} strokeWidth={2.2} />
          </span>
          <Loader2 size={26} className="spin" />
          <span>正在载入案件…</span>
        </div>
      </div>
    );
  }

  if (phase === 'error' || !record) {
    return (
      <div className="screen-state">
        <div className="screen-state-card">
          <AlertTriangle size={30} className="text-warn" />
          <strong>案件载入失败</strong>
          <span className="screen-state-msg">{error ?? '未知错误'}</span>
          <div className="screen-state-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setReloadToken((t) => t + 1)}
              data-testid="case-retry"
            >
              <RefreshCw size={16} />
              重试
            </button>
            <button type="button" className="btn btn-outline" onClick={handleExit}>
              <ArrowLeft size={16} />
              返回首页
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Workspace key={record.case_id} record={record} onRecordChange={setRecord} onExit={handleExit} />
  );
}