import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Flag,
  Gauge,
  Info,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Ruler,
  SkipBack,
} from 'lucide-react';
import type { Candidate, ReplayResponse, VehicleSpec } from '../types';
import { fmtNum, gapAndClosing, phaseLabel, STATUS_LABEL } from '../utils/format';
import { nextPlaybackTime } from '../utils/playback';
import ReplayCanvas from './ReplayCanvas';
import ReplaySideCanvas from './ReplaySideCanvas';
import ReplayScene3D, { type SceneView } from './ReplayScene3D';

type ViewMode = 'top2d' | 'side2d' | SceneView;
type Dimension = '2d' | '3d';

interface ReplayViewProps {
  replay: ReplayResponse | null;
  loading: boolean;
  error: string | null;
  candidate: Candidate | null;
  specs: Record<string, VehicleSpec> | undefined;
  viewTime: number;
  onTimeChange: (t: number) => void;
  onRetry: () => void;
}

export default function ReplayView({
  replay,
  loading,
  error,
  candidate,
  specs,
  viewTime,
  onTimeChange,
  onRetry,
}: ReplayViewProps) {
  const frames = useMemo(
    () => (replay?.frames ? [...replay.frames].sort((a, b) => a.t_s - b.t_s) : []),
    [replay],
  );

  const tMin = frames.length ? frames[0].t_s : 0;
  const tMax = frames.length ? frames[frames.length - 1].t_s : 0;
  const contactTime = useMemo(() => {
    const contact = frames.find((f) => f.phase === 'contact');
    return contact ? contact.t_s : null;
  }, [frames]);

  const [playing, setPlaying] = useState(false);
  const [dimension, setDimension] = useState<Dimension>('3d');
  const [viewMode, setViewMode] = useState<ViewMode>('side');
  const [followVehicle, setFollowVehicle] = useState<'A' | 'B'>('A');
  const [viewResetToken, setViewResetToken] = useState(0);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const timeRef = useRef(viewTime);
  useEffect(() => {
    // 只有暂停、手动拖动或跳转时才允许外部时间回写播放位置。
    if (!playing) timeRef.current = viewTime;
  }, [playing, viewTime]);

  // 切换候选 / 重新载入回放时停止播放
  useEffect(() => {
    setPlaying(false);
  }, [replay]);

  useEffect(() => {
    if (!playing || frames.length === 0) return;
    const startPosition = timeRef.current;
    const startedAt = performance.now();
    const tick = () => {
      const next = nextPlaybackTime(
        startPosition,
        startedAt,
        performance.now(),
        timeRef.current,
        tMax,
      );
      timeRef.current = next;
      onTimeChange(next);
      if (next >= tMax) setPlaying(false);
    };
    // 与 WebGL 的 RAF 解耦，渲染繁忙时仍由绝对时钟单调推进。
    const timer = window.setInterval(tick, 1000 / 30);
    return () => window.clearInterval(timer);
  }, [playing, frames.length, tMax, onTimeChange]);

  const clampTime = (t: number) => Math.max(tMin, Math.min(tMax, t));
  const changePosition = (t: number) => {
    timeRef.current = t;
    onTimeChange(t);
  };

  const nearestIndex = useMemo(() => {
    if (!frames.length) return -1;
    let best = 0;
    let bestDiff = Infinity;
    for (let i = 0; i < frames.length; i += 1) {
      const diff = Math.abs(frames[i].t_s - viewTime);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = i;
      }
    }
    return best;
  }, [frames, viewTime]);

  const frame = nearestIndex >= 0 ? frames[nearestIndex] : null;
  const isReady = replay?.status === 'ready' && frames.length > 0;

  const extraPoints = useMemo(() => {
    const pts: Array<[number, number]> = [];
    if (replay) {
      for (const comp of Object.values(replay.comparison)) {
        if (comp.reference_rest_center_xy_m) pts.push(comp.reference_rest_center_xy_m);
        if (comp.simulated_rest_center_xy_m) pts.push(comp.simulated_rest_center_xy_m);
      }
    }
    return pts;
  }, [replay]);

  const gapInfo = frame ? gapAndClosing(frame, specs) : null;

  const handleJumpContact = () => {
    if (contactTime == null) return;
    setPlaying(false);
    changePosition(clampTime(contactTime));
  };

  const selectView = (mode: ViewMode) => {
    setSceneError(null);
    setViewMode(mode);
    setViewResetToken((value) => value + 1);
  };

  const selectDimension = (next: Dimension) => {
    setDimension(next);
    selectView(next === '2d' ? 'top2d' : 'side');
  };

  const followViewButton = (mode: 'front' | 'rear', label: string) => (
    <div className={`follow-view ${viewMode === mode ? 'is-active' : ''}`} key={mode}>
      <button
        type="button"
        className="view-option follow-view-main"
        aria-pressed={viewMode === mode}
        onClick={() => selectView(mode)}
        data-testid={`view-${mode}`}
      >
        {label}
      </button>
      <span className="follow-vehicle-switch" role="group" aria-label={`${label}跟随车辆`}>
        {(['A', 'B'] as const).map((id) => (
          <button
            type="button"
            key={id}
            className={followVehicle === id ? 'is-active' : ''}
            aria-pressed={followVehicle === id}
            aria-label={`${label}跟随 ${id}`}
            onClick={() => {
              setFollowVehicle(id);
              selectView(mode);
            }}
            data-testid={`follow-${mode}-${id}`}
          >
            {id}
          </button>
        ))}
      </span>
    </div>
  );

  return (
    <section className="panel replay-panel">
      <header className="panel-head">
        <div className="panel-title">
          <Gauge size={16} />
          <span>事故回放</span>
        </div>
        <span className="panel-head-note">统一时间轴 · 后端帧</span>
      </header>

      {loading && (
        <div className="replay-state" data-testid="replay-loading">
          <Loader2 size={26} className="spin" />
          <span>正在计算该候选的回放…</span>
        </div>
      )}

      {!loading && error && (
        <div className="replay-state replay-state-error" data-testid="replay-error">
          <AlertTriangle size={26} />
          <div className="replay-state-body">
            <strong>回放请求失败</strong>
            <span>{error}</span>
          </div>
          <button type="button" className="btn btn-ghost" onClick={onRetry} data-testid="replay-retry">
            <RefreshCw size={16} />
            重试
          </button>
        </div>
      )}

      {!loading && !error && replay && replay.status !== 'ready' && (
        <div className={`replay-notice notice-${replay.status}`} data-testid={`replay-status-${replay.status}`}>
          <div className="replay-notice-head">
            <AlertTriangle size={18} />
            <strong>{STATUS_LABEL[replay.status]}</strong>
            <span className="status-code">{replay.status}</span>
          </div>
          {replay.message && <p className="replay-notice-msg">{replay.message}</p>}
          {replay.missing_fields.length > 0 && (
            <div className="notice-block">
              <span className="notice-block-label">缺失字段</span>
              <ul className="notice-list">
                {replay.missing_fields.map((field) => (
                  <li key={field} className="mono">
                    {field}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {replay.conflicts.length > 0 && (
            <div className="notice-block">
              <span className="notice-block-label">冲突说明</span>
              <ul className="notice-list">
                {replay.conflicts.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="notice-foot">证据缩略图与其他候选仍可继续切换查看。</p>
        </div>
      )}

      {!loading && !error && replay && replay.status === 'ready' && (
        <>
          <div className="view-toolbar" aria-label="回放视角">
            <div className="view-primary">
              <span className="view-toolbar-label">维度</span>
              <div className="dimension-switch" role="group" aria-label="二维或三维">
                {(['2d', '3d'] as const).map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={dimension === item ? 'is-active' : ''}
                    aria-pressed={dimension === item}
                    onClick={() => selectDimension(item)}
                    data-testid={`dimension-${item}`}
                  >
                    {item.toUpperCase()}
                  </button>
                ))}
              </div>
              <span className="view-mode-note">
                {dimension === '2d'
                  ? '二维工程视图 · 真实平面坐标'
                  : '三维展示 · 车高 1.5 m 为假设 · 物理仍为二维'}
              </span>
            </div>

            <div className="view-secondary" key={dimension}>
              <span className="view-toolbar-label">视角</span>
              <div className="view-options">
                {dimension === '2d' ? (
                  <>
                    <button type="button" className={`view-option ${viewMode === 'top2d' ? 'is-active' : ''}`} aria-pressed={viewMode === 'top2d'} onClick={() => selectView('top2d')} data-testid="view-top2d">俯视</button>
                    <button type="button" className={`view-option ${viewMode === 'side2d' ? 'is-active' : ''}`} aria-pressed={viewMode === 'side2d'} onClick={() => selectView('side2d')} data-testid="view-side2d">侧视</button>
                  </>
                ) : (
                  <>
                    <button type="button" className={`view-option ${viewMode === 'top' ? 'is-active' : ''}`} aria-pressed={viewMode === 'top'} onClick={() => selectView('top')} data-testid="view-top">俯视</button>
                    <button type="button" className={`view-option ${viewMode === 'side' ? 'is-active' : ''}`} aria-pressed={viewMode === 'side'} onClick={() => selectView('side')} data-testid="view-side">侧视</button>
                    {followViewButton('front', '车前视')}
                    {followViewButton('rear', '车后视')}
                  </>
                )}
              </div>
              <span className="view-secondary-note">
                {dimension === '3d'
                  ? (viewMode === 'front' || viewMode === 'rear'
                    ? `跟随车 ${followVehicle} · 拖动调整 · 滚轮缩放`
                    : '拖动旋转 · 滚轮缩放')
                  : (viewMode === 'side2d' ? '侧视车高为展示假设' : '统一比例')}
              </span>
            </div>
          </div>
          {sceneError && <div className="scene-error" role="status">{sceneError}</div>}

          <div className="canvas-stage">
            {viewMode === 'top2d' ? (
              <ReplayCanvas
                frames={frames}
                currentIndex={nearestIndex}
                candidate={candidate}
                specs={specs}
                extraPoints={extraPoints}
              />
            ) : viewMode === 'side2d' ? (
              <ReplaySideCanvas
                frames={frames}
                currentIndex={nearestIndex}
                candidate={candidate}
                specs={specs}
                extraPoints={extraPoints}
              />
            ) : (
              <ReplayScene3D
                frames={frames}
                currentIndex={nearestIndex}
                viewTime={viewTime}
                followVehicle={followVehicle}
                candidate={candidate}
                specs={specs}
                extraPoints={extraPoints}
                view={viewMode}
                resetToken={viewResetToken}
                onUnavailable={() => {
                  setSceneError('当前浏览器无法初始化 WebGL，已回退到二维俯视。');
                  setDimension('2d');
                  setViewMode('top2d');
                }}
              />
            )}
            <div className="canvas-overlay canvas-overlay-top">
              <div className="legend">
                <span className="legend-item">
                  <i className="legend-dot dot-a" />
                  车 A
                </span>
                <span className="legend-item">
                  <i className="legend-dot dot-b" />
                  车 B
                </span>
                {frame?.phase === 'post_contact' && (
                  <span className="legend-item legend-brake">
                    <i className="legend-brake-arrow">←</i>
                    制动减速
                  </span>
                )}
              </div>
              {frame && (
                <span className={`phase-pill phase-${frame.phase}`} data-testid="phase-pill">
                  {phaseLabel(frame.phase)}
                </span>
              )}
            </div>
            {frame?.phase === 'post_contact' && (
              <div className="canvas-overlay canvas-overlay-bottom" data-testid="rigid-hint">
                <Info size={13} />
                碰后刚体示意 · 双车制动
              </div>
            )}
          </div>

          <div className="replay-controls">
            <div className="control-buttons">
              <button
                type="button"
                className="btn btn-icon"
                onClick={() => {
                  setPlaying(false);
                  changePosition(tMin);
                }}
                title="回到开始"
                data-testid="replay-restart"
              >
                <RotateCcw size={17} />
              </button>
              <button
                type="button"
                className="btn btn-icon btn-play"
                onClick={() => {
                  if (!playing && viewTime >= tMax - 0.001) changePosition(tMin);
                  setPlaying((p) => !p);
                }}
                title={playing ? '暂停' : '播放'}
                data-testid="replay-play"
              >
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button
                type="button"
                className="btn btn-icon"
                onClick={handleJumpContact}
                disabled={contactTime == null}
                title="跳到首次接触"
                data-testid="replay-jump-contact"
              >
                <Flag size={17} />
              </button>
            </div>

            <div className="timeline-wrap">
              <input
                type="range"
                className="timeline"
                min={tMin}
                max={tMax}
                step={0.01}
                value={Math.max(tMin, Math.min(tMax, viewTime))}
                onChange={(e) => {
                  setPlaying(false);
                  changePosition(Number(e.target.value));
                }}
                disabled={!isReady}
                aria-label="时间轴"
                data-testid="replay-timeline"
              />
              <div className="timeline-ends">
                <span>{tMin.toFixed(2)} s</span>
                <span>{tMax.toFixed(2)} s</span>
              </div>
            </div>
          </div>

          <div className="replay-readout">
            <div className="readout-cell">
              <Clock size={15} />
              <span className="readout-label">时间 t</span>
              <span className="readout-value" data-testid="readout-time">
                {frame ? `${frame.t_s.toFixed(2)} s` : '—'}
              </span>
            </div>
            <div className="readout-cell">
              <span className="readout-label">阶段</span>
              <span className="readout-value">{frame ? phaseLabel(frame.phase) : '—'}</span>
            </div>
            <div className="readout-cell">
              <Ruler size={15} />
              <span className="readout-label">纵向车距</span>
              <span className="readout-value" data-testid="readout-gap">
                {gapInfo ? `${fmtNum(gapInfo.gap)} m` : '未知'}
              </span>
            </div>
            <div className="readout-cell">
              <Gauge size={15} />
              <span className="readout-label">接近速度</span>
              <span className="readout-value" data-testid="readout-closing">
                {gapInfo
                  ? `${fmtNum(gapInfo.closing)} m/s · ${fmtNum(gapInfo.closing * 3.6, 1)} km/h`
                  : '未知'}
              </span>
            </div>
          </div>

          {frame && (
            <section
              className={`braking-panel braking-${frame.phase}`}
              aria-label="双车制动模拟"
              data-testid="braking-panel"
            >
              <div className="braking-head">
                <strong>制动模拟</strong>
                <span>
                  {frame.phase === 'approach' && '碰前直线匀速 · 本例未施加制动'}
                  {frame.phase === 'contact' && '首次接触 · 入射状态，尚未施加碰后减速'}
                  {frame.phase === 'post_contact' && '碰后双车制动 · 减速度来自本帧物理计算'}
                </span>
              </div>
              <div className="braking-vehicles">
                {(['A', 'B'] as const).map((id) => {
                  const vehicle = frame.vehicles[id];
                  if (!vehicle) return null;
                  const decel = vehicle.brake_decel_mps2 ?? 0;
                  const isPost = frame.phase === 'post_contact';
                  const stopped = replay.end_reason === 'stopped' && nearestIndex === frames.length - 1;
                  const braking = isPost && decel > 0 && !stopped;
                  return (
                    <div className={`braking-vehicle braking-vehicle-${id.toLowerCase()}`} key={id} data-testid={`brake-${id}`}>
                      <span className={`vehicle-mini-badge vehicle-mini-${id.toLowerCase()}`}>车 {id}</span>
                      <strong>{vehicle.speed_mps.toFixed(2)} m/s</strong>
                      <span className={`brake-state ${braking ? 'is-braking' : ''}`}>
                        {!isPost && (frame.phase === 'contact' ? '入射速度 · 无制动' : '匀速 · 0.00 m/s²')}
                        {braking && `制动中 · −${decel.toFixed(2)} m/s²`}
                        {(isPost && (stopped || vehicle.speed_mps < 0.05)) && '停稳判定 · < 0.05 m/s'}
                        {isPost && !stopped && !braking && vehicle.speed_mps >= 0.05 && '本帧无制动'}
                      </span>
                    </div>
                  );
                })}
              </div>
              {frame.phase === 'post_contact' && (
                <p className="braking-note">
                  红色箭头与车尾灯表示制动；减速度方向与该车瞬时运动方向相反，速率最低取 0。最后一步钳制停车时，实际减速度可小于 4 m/s²。
                </p>
              )}
            </section>
          )}

          {replay.end_reason && (
            <div className="end-reason" data-testid="end-reason">
              {replay.end_reason === 'stopped' ? (
                <>
                  <span className="end-dot end-dot-ok" />
                  结束原因：两车均已停稳
                </>
              ) : (
                <>
                  <span className="end-dot end-dot-warn" />
                  结束原因：到达模拟时限（碰后 8 s 仍在运动）
                </>
              )}
            </div>
          )}
          {!replay.end_reason && nearestIndex === frames.length - 1 && frame?.phase === 'post_contact' && (
            <div className="end-reason end-reason-muted">
              <SkipBack size={13} />
              当前为回放末帧
            </div>
          )}
        </>
      )}

      {!loading && !error && !replay && (
        <div className="replay-state">
          <Gauge size={26} />
          <span>选择候选方案以生成回放</span>
        </div>
      )}
    </section>
  );
}