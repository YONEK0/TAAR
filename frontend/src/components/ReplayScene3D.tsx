import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Candidate, ReplayFrame, VehicleFrame, VehicleSpec } from '../types';
import { computeBounds, worldToThree, type Bounds } from '../utils/geometry';

export type SceneView = 'top' | 'side' | 'front' | 'rear';

interface ReplayScene3DProps {
  frames: ReplayFrame[];
  currentIndex: number;
  viewTime: number;
  followVehicle: 'A' | 'B';
  candidate: Candidate | null;
  specs: Record<string, VehicleSpec> | undefined;
  extraPoints: Array<[number, number]>;
  view: SceneView;
  resetToken: number;
  onUnavailable: () => void;
}

interface VehicleObject {
  group: THREE.Group;
  brakeLights: THREE.Mesh[];
  brakeArrow: THREE.ArrowHelper;
}

interface SceneHandle {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  vehicles: Record<string, VehicleObject>;
  progressLines: Record<string, THREE.Line>;
  bounds: Bounds;
}

const COLORS: Record<string, number> = { A: 0x2563eb, B: 0xea7317 };
const DISPLAY_HEIGHT_M = 1.5;

export default function ReplayScene3D({
  frames,
  currentIndex,
  viewTime,
  followVehicle,
  candidate,
  specs,
  extraPoints,
  view,
  resetToken,
  onUnavailable,
}: ReplayScene3DProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<SceneHandle | null>(null);
  const unavailableRef = useRef(onUnavailable);
  unavailableRef.current = onUnavailable;

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      unavailableRef.current();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.dataset.testid = 'replay-canvas-3d';
    renderer.domElement.setAttribute('aria-label', '三维事故回放画布');
    wrap.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#e7edef');
    scene.fog = new THREE.Fog('#e7edef', 100, 420);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 3;
    controls.maxDistance = 260;
    controls.maxPolarAngle = Math.PI / 2.02;
    controls.screenSpacePanning = false;

    scene.add(new THREE.HemisphereLight(0xf4fbff, 0x526158, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(18, 36, 22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.left = -70;
    sun.shadow.camera.right = 70;
    sun.shadow.camera.top = 70;
    sun.shadow.camera.bottom = -70;
    scene.add(sun);

    const bounds = computeBounds(frames, specs, [
      ...extraPoints,
      ...(candidate ? [candidate.contact_xy_m] : []),
    ]);
    const worldWidth = Math.max(bounds.maxX - bounds.minX + 24, 36);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    buildGround(scene, bounds, worldWidth, centerX);
    buildTrajectories(scene, frames);
    if (candidate) buildContact(scene, candidate.contact_xy_m);
    for (const [x, y] of extraPoints) buildRestMarker(scene, x, y);

    const vehicles: Record<string, VehicleObject> = {};
    const progressLines: Record<string, THREE.Line> = {};
    for (const id of new Set(frames.flatMap((frame) => Object.keys(frame.vehicles)))) {
      vehicles[id] = buildVehicle(scene, id, specs?.[id]);
      const material = new THREE.LineBasicMaterial({ color: COLORS[id] ?? 0x64748b });
      const line = new THREE.Line(new THREE.BufferGeometry(), material);
      line.frustumCulled = false;
      scene.add(line);
      progressLines[id] = line;
    }

    const handle: SceneHandle = {
      scene,
      camera,
      renderer,
      controls,
      vehicles,
      progressLines,
      bounds,
    };
    handleRef.current = handle;
    updateFrame(handle, frames, currentIndex, viewTime);

    const resize = () => {
      const width = Math.max(1, wrap.clientWidth);
      const height = Math.max(1, wrap.clientHeight);
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();
    applyView(handle, view, frames, viewTime, followVehicle);
    const observer = new ResizeObserver(resize);
    observer.observe(wrap);

    let raf = 0;
    const render = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(render);
    };
    render();

    const contextLost = (event: Event) => {
      event.preventDefault();
      unavailableRef.current();
    };
    renderer.domElement.addEventListener('webglcontextlost', contextLost);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      controls.dispose();
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Sprite) {
          object.geometry?.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (material instanceof THREE.SpriteMaterial) material.map?.dispose();
            material.dispose();
          }
        }
      });
      renderer.dispose();
      renderer.domElement.remove();
      handleRef.current = null;
    };
    // 仅候选回放变化时重建场景；时间帧移动由下面的轻量更新处理。
  }, [frames, candidate, specs, extraPoints]);

  useEffect(() => {
    const handle = handleRef.current;
    if (!handle) return;
    updateFrame(handle, frames, currentIndex, viewTime);
    updateFollowCamera(handle, view, followVehicle, frames, viewTime);
  }, [frames, currentIndex, viewTime, view, followVehicle]);

  useEffect(() => {
    if (handleRef.current) applyView(handleRef.current, view, frames, viewTime, followVehicle);
  }, [view, resetToken, followVehicle, frames]);

  return (
    <div
      className="scene-3d-wrap"
      ref={wrapRef}
      data-testid="replay-3d"
      data-view={view}
      data-follow={followVehicle}
      aria-label={`三维回放 · ${view} · 跟随 ${followVehicle}`}
    />
  );
}

function vector(x: number, y: number, height = 0): THREE.Vector3 {
  return new THREE.Vector3(...worldToThree(x, y, height));
}

function buildGround(scene: THREE.Scene, bounds: Bounds, worldWidth: number, centerX: number) {
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(worldWidth + 30, 44),
    new THREE.MeshStandardMaterial({ color: 0xb8c8c0, roughness: 1 }),
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.set(centerX, -0.06, 0);
  grass.receiveShadow = true;
  scene.add(grass);

  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(worldWidth, 7.2),
    new THREE.MeshStandardMaterial({ color: 0x536168, roughness: 0.96 }),
  );
  road.rotation.x = -Math.PI / 2;
  road.position.set(centerX, 0, 0);
  road.receiveShadow = true;
  scene.add(road);

  const edgeMaterial = new THREE.MeshStandardMaterial({ color: 0xe6ece9, roughness: 0.8 });
  for (const z of [-3.42, 3.42]) {
    const edge = new THREE.Mesh(new THREE.BoxGeometry(worldWidth, 0.035, 0.08), edgeMaterial);
    edge.position.set(centerX, 0.035, z);
    scene.add(edge);
  }

  const dashMaterial = new THREE.MeshStandardMaterial({ color: 0xdbe4df, roughness: 0.9 });
  for (let x = bounds.minX - 10; x < bounds.maxX + 10; x += 4) {
    const dash = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.025, 0.07), dashMaterial);
    dash.position.set(x, 0.025, 2.35);
    scene.add(dash);
  }

  const grid = new THREE.GridHelper(Math.max(worldWidth, 40), Math.round(Math.max(worldWidth, 40)), 0x8da29c, 0x9fb1aa);
  grid.position.set(centerX, -0.02, 0);
  const materials = Array.isArray(grid.material) ? grid.material : [grid.material];
  for (const material of materials) {
    material.transparent = true;
    material.opacity = 0.24;
  }
  scene.add(grid);

  const xArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), vector(0, 0, 0.08), 3, 0xf8fafc, 0.5, 0.25);
  scene.add(xArrow);
}

function buildTrajectories(scene: THREE.Scene, frames: ReplayFrame[]) {
  const ids = new Set(frames.flatMap((frame) => Object.keys(frame.vehicles)));
  for (const id of ids) {
    const points = frames
      .map((frame) => frame.vehicles[id])
      .filter(Boolean)
      .map((vehicle) => vector(vehicle.x_m, vehicle.y_m, 0.07));
    if (points.length < 2) continue;
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineDashedMaterial({
        color: COLORS[id] ?? 0x64748b,
        transparent: true,
        opacity: 0.45,
        dashSize: 0.35,
        gapSize: 0.22,
      }),
    );
    line.computeLineDistances();
    scene.add(line);
  }
}

function buildVehicle(scene: THREE.Scene, id: string, spec: VehicleSpec | undefined): VehicleObject {
  const length = spec?.length_m ?? 4.5;
  const width = spec?.width_m ?? 1.8;
  const color = COLORS[id] ?? 0x64748b;
  const group = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.BoxGeometry(length, 0.68, width),
    new THREE.MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.18 }),
  );
  body.position.y = 0.58;
  body.castShadow = true;
  body.receiveShadow = true;
  group.add(body);

  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(length * 0.52, 0.62, width * 0.82),
    new THREE.MeshStandardMaterial({ color: 0xb9d8e2, roughness: 0.22, metalness: 0.28 }),
  );
  cabin.position.set(-length * 0.04, 1.17, 0);
  cabin.castShadow = true;
  group.add(cabin);

  const wheelMaterial = new THREE.MeshStandardMaterial({ color: 0x172126, roughness: 0.92 });
  for (const x of [-length * 0.31, length * 0.31]) {
    for (const z of [-width * 0.51, width * 0.51]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 0.2, 16), wheelMaterial);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, 0.32, z);
      wheel.castShadow = true;
      group.add(wheel);
    }
  }

  const brakeLights: THREE.Mesh[] = [];
  for (const z of [-width * 0.32, width * 0.32]) {
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.2, 0.25),
      new THREE.MeshStandardMaterial({ color: 0xff3333, emissive: 0xff1111, emissiveIntensity: 2.5 }),
    );
    lamp.position.set(-length / 2 - 0.035, 0.66, z);
    lamp.visible = false;
    group.add(lamp);
    brakeLights.push(lamp);
  }

  const label = makeLabel(id, `#${color.toString(16).padStart(6, '0')}`);
  label.position.set(0, DISPLAY_HEIGHT_M + 0.7, 0);
  group.add(label);
  scene.add(group);

  const brakeArrow = new THREE.ArrowHelper(
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(),
    2.2,
    0xef2626,
    0.55,
    0.32,
  );
  brakeArrow.visible = false;
  scene.add(brakeArrow);
  return { group, brakeLights, brakeArrow };
}

function makeLabel(text: string, background: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = background;
  ctx.fillRect(8, 6, 112, 52);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(8, 6, 112, 52);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 33);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(1.2, 0.6, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function buildContact(scene: THREE.Scene, contact: [number, number]) {
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.55, 0.065, 10, 36),
    new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0x991b1b, emissiveIntensity: 0.7 }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.copy(vector(contact[0], contact[1], 0.1));
  scene.add(ring);
  const pole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 1.2, 10),
    new THREE.MeshStandardMaterial({ color: 0xef4444 }),
  );
  pole.position.copy(vector(contact[0], contact[1], 0.65));
  scene.add(pole);
}

function buildRestMarker(scene: THREE.Scene, x: number, y: number) {
  const marker = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.2, 0.045, 20),
    new THREE.MeshStandardMaterial({ color: 0x14b8a6, transparent: true, opacity: 0.8 }),
  );
  marker.position.copy(vector(x, y, 0.08));
  scene.add(marker);
}

interface FrameSegment {
  before: ReplayFrame;
  after: ReplayFrame;
  alpha: number;
  vehicles: Record<string, VehicleFrame>;
}

/** 三维显示按连续时间插值，避免 nearestIndex 在相邻帧间切换造成的位置跳变。 */
function getFrameSegment(frames: ReplayFrame[], viewTime: number): FrameSegment | null {
  if (!frames.length) return null;
  const nextIndex = frames.findIndex((frame) => frame.t_s >= viewTime);
  if (nextIndex <= 0) {
    return { before: frames[0], after: frames[0], alpha: 0, vehicles: frames[0].vehicles };
  }
  if (nextIndex < 0) {
    const last = frames[frames.length - 1];
    return { before: last, after: last, alpha: 0, vehicles: last.vehicles };
  }

  const before = frames[nextIndex - 1];
  const after = frames[nextIndex];
  const span = Math.max(after.t_s - before.t_s, 1e-9);
  const alpha = Math.max(0, Math.min(1, (viewTime - before.t_s) / span));
  const vehicles: Record<string, VehicleFrame> = {};
  for (const id of new Set([...Object.keys(before.vehicles), ...Object.keys(after.vehicles)])) {
    const a = before.vehicles[id];
    const b = after.vehicles[id];
    if (!a || !b) continue;
    const headingDelta = ((b.heading_deg - a.heading_deg + 540) % 360) - 180;
    vehicles[id] = {
      x_m: THREE.MathUtils.lerp(a.x_m, b.x_m, alpha),
      y_m: THREE.MathUtils.lerp(a.y_m, b.y_m, alpha),
      heading_deg: a.heading_deg + headingDelta * alpha,
      speed_mps: THREE.MathUtils.lerp(a.speed_mps, b.speed_mps, alpha),
      brake_decel_mps2: THREE.MathUtils.lerp(
        a.brake_decel_mps2 ?? 0,
        b.brake_decel_mps2 ?? 0,
        alpha,
      ),
    };
  }
  return { before, after, alpha, vehicles };
}

function updateFrame(
  handle: SceneHandle,
  frames: ReplayFrame[],
  currentIndex: number,
  viewTime: number,
) {
  const segment = getFrameSegment(frames, viewTime);
  if (!segment) return;
  for (const [id, object] of Object.entries(handle.vehicles)) {
    const vehicle = segment.vehicles[id];
    if (!vehicle) continue;
    object.group.position.copy(vector(vehicle.x_m, vehicle.y_m, 0));
    object.group.rotation.y = THREE.MathUtils.degToRad(vehicle.heading_deg);
    updateBraking(object, id, vehicle, segment);

    const points = frames
      .slice(0, currentIndex + 1)
      .map((item) => item.vehicles[id])
      .filter(Boolean)
      .map((item) => vector(item.x_m, item.y_m, 0.095));
    const currentPoint = vector(vehicle.x_m, vehicle.y_m, 0.095);
    if (points.length === 0 || points[points.length - 1].distanceToSquared(currentPoint) > 1e-10) {
      points.push(currentPoint);
    }
    handle.progressLines[id]?.geometry.setFromPoints(points);
  }
}

function updateBraking(object: VehicleObject, id: string, vehicle: VehicleFrame, segment: FrameSegment) {
  const braking = (vehicle.brake_decel_mps2 ?? 0) > 0;
  for (const lamp of object.brakeLights) lamp.visible = braking;
  const a = segment.before.vehicles[id];
  const b = segment.after.vehicles[id];
  const dx = a && b ? b.x_m - a.x_m : 0;
  const dy = a && b ? b.y_m - a.y_m : 0;
  object.brakeArrow.visible = braking && Math.hypot(dx, dy) > 1e-7;
  if (!object.brakeArrow.visible) return;

  const direction = new THREE.Vector3(-dx, 0, dy).normalize();
  object.brakeArrow.position.copy(vector(vehicle.x_m, vehicle.y_m, DISPLAY_HEIGHT_M + 0.35));
  object.brakeArrow.setDirection(direction);
}

function applyView(
  handle: SceneHandle,
  view: SceneView,
  frames: ReplayFrame[],
  viewTime: number,
  followVehicle: 'A' | 'B',
) {
  const vehicles = getFrameSegment(frames, viewTime)?.vehicles ?? {};
  const a = vehicles.A;
  const b = vehicles.B;
  const focusX = a && b ? (a.x_m + b.x_m) / 2 : a?.x_m ?? b?.x_m ?? 0;
  const focusY = a && b ? (a.y_m + b.y_m) / 2 : a?.y_m ?? b?.y_m ?? 0;
  const separation = a && b ? Math.hypot(a.x_m - b.x_m, a.y_m - b.y_m) : 4.5;
  const target = vector(focusX, focusY, 0.65);
  const distance = Math.max(12, separation * 2.1);

  handle.camera.up.set(0, 1, 0);
  if (view === 'side') {
    handle.camera.position.copy(target).add(new THREE.Vector3(0, Math.max(2.2, separation * 0.1), distance));
  } else if (view === 'front' || view === 'rear') {
    const followed = vehicles[followVehicle] ?? a ?? b;
    if (!followed) return;
    const heading = THREE.MathUtils.degToRad(followed.heading_deg);
    const forward = new THREE.Vector3(Math.cos(heading), 0, -Math.sin(heading));
    const followTarget = vector(followed.x_m, followed.y_m, 0.78);
    const offset = forward.multiplyScalar(view === 'front' ? 10 : -10);
    // 轻微侧偏和抬高避免同车道另一辆车恰好遮住被跟随车辆。
    const lateral = new THREE.Vector3(-Math.sin(heading), 0, -Math.cos(heading)).multiplyScalar(3.5);
    offset.add(lateral);
    offset.y = 2.4;
    handle.camera.position.copy(followTarget).add(offset);
    handle.controls.target.copy(followTarget);
    handle.camera.lookAt(followTarget);
    handle.controls.update();
    return;
  } else {
    const spanX = handle.bounds.maxX - handle.bounds.minX;
    const spanY = handle.bounds.maxY - handle.bounds.minY;
    const center = vector(
      (handle.bounds.minX + handle.bounds.maxX) / 2,
      (handle.bounds.minY + handle.bounds.maxY) / 2,
      0,
    );
    const fitHeight = Math.max(spanY, spanX / Math.max(handle.camera.aspect, 0.2));
    const topDistance = (fitHeight / (2 * Math.tan(THREE.MathUtils.degToRad(handle.camera.fov / 2)))) * 1.2;
    handle.camera.up.set(0, 0, -1);
    handle.camera.position.copy(center).add(new THREE.Vector3(0, Math.max(12, topDistance), 0));
    handle.controls.target.copy(center);
    handle.camera.lookAt(center);
    handle.controls.update();
    return;
  }

  handle.controls.target.copy(target);
  handle.camera.lookAt(target);
  handle.controls.update();
}

/** 前后视保留用户调整好的相对角度，只让相机目标平滑跟随所选车辆。 */
function updateFollowCamera(
  handle: SceneHandle,
  view: SceneView,
  followVehicle: 'A' | 'B',
  frames: ReplayFrame[],
  viewTime: number,
) {
  if (view !== 'front' && view !== 'rear') return;
  const followed = getFrameSegment(frames, viewTime)?.vehicles[followVehicle];
  if (!followed) return;
  const target = vector(followed.x_m, followed.y_m, 0.78);
  const offset = handle.camera.position.clone().sub(handle.controls.target);
  handle.controls.target.copy(target);
  handle.camera.position.copy(target).add(offset);
  handle.camera.lookAt(target);
}
