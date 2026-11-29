// 后端 API 客户端。所有路径经 Vite 代理 /api -> 127.0.0.1:8000 访问。
import type {
  Analysis,
  CaseRecord,
  InferResponse,
  ReplayResponse,
  RevisionRequest,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function readDetail(res: Response): Promise<string> {
  let payload: unknown = null;
  try {
    payload = await res.json();
  } catch {
    try {
      const text = await res.text();
      if (text) return text;
    } catch {
      /* ignore */
    }
    return `HTTP ${res.status} ${res.statusText}`.trim();
  }

  if (payload && typeof payload === 'object') {
    const detail = (payload as { detail?: unknown }).detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((item) => {
          if (item && typeof item === 'object') {
            const entry = item as { loc?: unknown[]; msg?: string };
            const loc = Array.isArray(entry.loc)
              ? entry.loc.filter((p) => typeof p === 'string' || typeof p === 'number').slice(1).join('.')
              : '';
            return loc ? `${loc}: ${entry.msg ?? ''}` : (entry.msg ?? JSON.stringify(item));
          }
          return JSON.stringify(item);
        })
        .join('；');
    }
    if (detail != null) return JSON.stringify(detail);
    return JSON.stringify(payload);
  }
  return `HTTP ${res.status} ${res.statusText}`.trim();
}

async function ensureOk(res: Response): Promise<Response> {
  if (!res.ok) {
    throw new ApiError(await readDetail(res), res.status);
  }
  return res;
}

async function asJson<T>(res: Response): Promise<T> {
  await ensureOk(res);
  return (await res.json()) as T;
}

export async function createDemoCase(): Promise<CaseRecord> {
  const res = await fetch('/api/cases/demo', { method: 'POST' });
  return asJson<CaseRecord>(res);
}

export async function createCase(files: File[], notes: string): Promise<CaseRecord> {
  const form = new FormData();
  files.forEach((file) => form.append('images', file));
  if (notes) form.append('notes', notes);
  const res = await fetch('/api/cases', { method: 'POST', body: form });
  return asJson<CaseRecord>(res);
}

export async function getCase(caseId: string): Promise<CaseRecord> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}`);
  return asJson<CaseRecord>(res);
}

export async function inferCase(caseId: string): Promise<InferResponse> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/infer`, {
    method: 'POST',
  });
  return asJson<InferResponse>(res);
}

export async function putAnalysis(caseId: string, analysis: Analysis): Promise<void> {
  const res = await fetch(`/api/cases/${encodeURIComponent(caseId)}/analysis`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(analysis),
  });
  await ensureOk(res);
}

export async function getReplay(caseId: string, candidateId: string): Promise<ReplayResponse> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/candidates/${encodeURIComponent(candidateId)}/replay`,
  );
  return asJson<ReplayResponse>(res);
}

export async function createRevision(
  caseId: string,
  candidateId: string,
  body: RevisionRequest,
): Promise<Record<string, unknown>> {
  const res = await fetch(
    `/api/cases/${encodeURIComponent(caseId)}/candidates/${encodeURIComponent(candidateId)}/revisions`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  return asJson<Record<string, unknown>>(res);
}
