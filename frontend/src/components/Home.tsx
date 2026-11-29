import { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Camera,
  FileText,
  FolderOpen,
  Loader2,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';

interface HomeProps {
  onDemo: () => Promise<void>;
  onUpload: (files: File[], notes: string) => Promise<void>;
}

export default function Home({ onDemo, onUpload }: HomeProps) {
  const [busy, setBusy] = useState<'demo' | 'upload' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [notes, setNotes] = useState('');
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = (incoming: FileList | null) => {
    if (!incoming) return;
    const picked = Array.from(incoming).filter((f) => f.type.startsWith('image/'));
    if (picked.length) setFiles((prev) => [...prev, ...picked]);
  };

  const handleDemo = async () => {
    setError(null);
    setBusy('demo');
    try {
      await onDemo();
    } catch (err) {
      setError(err instanceof Error ? err.message : '载入示例失败，请重试');
      setBusy(null);
    }
  };

  const handleUpload = async () => {
    if (!files.length || busy) return;
    setError(null);
    setBusy('upload');
    try {
      await onUpload(files, notes.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : '上传失败，请重试');
      setBusy(null);
    }
  };

  return (
    <div className="home">
      <header className="home-hero">
        <div className="home-hero-inner">
          <div className="brand-lockup">
            <div className="brand-mark">
              <ShieldCheck size={22} strokeWidth={2.2} />
            </div>
            <div>
              <div className="brand-name">TAAR</div>
              <div className="brand-sub">交通事故重建系统 · Traffic Accident Analysis &amp; Reconstruction</div>
            </div>
          </div>
          <h1 className="home-title">交通事故重建工作台</h1>
          <p className="home-lede">
            从事故现场的碰后照片与实测记录出发，反推碰前运动的候选参数，用二维刚体演示碰后过程，
            再逐条比对停位与受损部位，供交警与保险查勘人员复核。
          </p>
        </div>
        <div className="home-hero-glow" aria-hidden="true" />
      </header>

      <main className="home-main">
        {error && (
          <div className="alert alert-error" role="alert" data-testid="home-error">
            <AlertCircle size={18} />
            <span>{error}</span>
          </div>
        )}

        <div className="entry-grid">
          <section className="entry-card entry-card-demo">
            <div className="entry-head">
              <span className="entry-icon">
                <Sparkles size={20} />
              </span>
              <div>
                <h2>载入追尾示例</h2>
                <p className="entry-sub">直线追尾 · 双候选</p>
              </div>
            </div>
            <p className="entry-desc">
              使用内置的双车同车道追尾案例（E01 现场俯视、E02 车损），无需外部模型即可完整演示
              载入、切换候选、回放与证据复核。
            </p>
            <ul className="entry-points">
              <li>预设候选 H1 / H2，均以真实计算链路回放</li>
              <li>含参考停位与接触部位证据，可反复对照</li>
            </ul>
            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleDemo}
              disabled={busy !== null}
              data-testid="load-demo"
            >
              {busy === 'demo' ? (
                <Loader2 size={18} className="spin" />
              ) : (
                <FolderOpen size={18} />
              )}
              {busy === 'demo' ? '正在载入示例…' : '载入追尾示例'}
            </button>
          </section>

          <section className="entry-card entry-card-upload">
            <div className="entry-head">
              <span className="entry-icon entry-icon-orange">
                <Camera size={20} />
              </span>
              <div>
                <h2>上传照片</h2>
                <p className="entry-sub">已有现场 / 车损照片</p>
              </div>
            </div>

            <div
              className={`dropzone${dragging ? ' is-dragging' : ''}`}
              onClick={() => inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click();
              }}
              data-testid="upload-dropzone"
            >
              <Upload size={22} />
              <span className="dropzone-title">点击或拖拽上传事故照片</span>
              <span className="dropzone-hint">支持多张图片（JPG / PNG）</span>
              <input
                ref={inputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
                data-testid="upload-input"
              />
            </div>

            {files.length > 0 && (
              <ul className="file-list" data-testid="upload-file-list">
                {files.map((file, idx) => (
                  <li key={`${file.name}-${idx}`} className="file-chip">
                    <FileText size={14} />
                    <span className="file-name" title={file.name}>
                      {file.name}
                    </span>
                    <span className="file-size">{formatSize(file.size)}</span>
                    <button
                      type="button"
                      className="file-remove"
                      aria-label={`移除 ${file.name}`}
                      onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <X size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <label className="field">
              <span className="field-label">案件说明（可选）</span>
              <textarea
                className="input textarea"
                rows={2}
                placeholder="例如：城市干道同车道追尾，天气晴，记录两车最终停位…"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                data-testid="upload-notes"
              />
            </label>

            <button
              type="button"
              className="btn btn-primary btn-block"
              onClick={handleUpload}
              disabled={!files.length || busy !== null}
              data-testid="upload-submit"
            >
              {busy === 'upload' ? <Loader2 size={18} className="spin" /> : <ArrowRight size={18} />}
              {busy === 'upload' ? '正在上传…' : '创建案件并保存图片'}
            </button>
          </section>
        </div>

        <p className="home-footnote">
          未配置推理模型时，上传照片后可先保存证据；案件页提供「模型推断」与「导入 JSON」两个入口。
        </p>
      </main>
    </div>
  );
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
