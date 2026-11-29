"""T2 运动与物理模块。

给定案件分析与某个候选，展开碰前直线匀速运动，做几何检查，再把首次接触
时的位姿/入射速度交给 Pymunk 刚体引擎演示碰后运动，并生成停位/接触部位比对。

公共契约见 ``backend/schemas.py``。本模块只负责计算，不读写文件、不启动服务。

关键约定（来自任务书第 05/06 节）：
- 世界平面 x 沿车道前进方向、y 向左；位置为车身几何中心；角度以 +x 为 0°、逆时针为正。
- ``t = 0`` 为首次接触，``t < 0`` 为碰前；候选速度是 ``t = 0⁻`` 的入射速度。
- 碰前 ``p(t) = p(0) + v * t``，heading 不变；每步最多 1/60 s，时间升序，接触帧唯一。
- 碰后零重力、固定 1/60 s 步长、矩形刚体（有质量/转动惯量）、弹性 0.3，
  每秒施加等效 4 m/s² 的减速（沿速度反方向、最低 0、在求解后施加不影响冲量）。
"""

from __future__ import annotations

import math
from typing import Iterable

import pymunk

try:  # 作为包导入（正常路径）
    from .schemas import (
        Analysis,
        Candidate,
        ReplayFrame,
        ReplayResponse,
        VehicleComparison,
        VehicleFrame,
    )
except ImportError:  # pragma: no cover - 允许从仓库根直接运行
    from backend.schemas import (  # type: ignore[no-redef]
        Analysis,
        Candidate,
        ReplayFrame,
        ReplayResponse,
        VehicleComparison,
        VehicleFrame,
    )


# ----------------------------------------------------------------------------
# 常量（任务书“演示假设”）
# ----------------------------------------------------------------------------
DT = 1.0 / 60.0            # 固定物理步长
DECEL_MPS2 = 4.0          # 碰后等效地面阻力减速度
ELASTICITY = 0.3          # 两车形状弹性参数
STOP_SPEED_MPS = 0.05     # 两车速率均低于此值视为停稳
MAX_POST_CONTACT_S = 8.0  # 碰后最长模拟时长

_ANGLE_TOL = 1e-6         # 判断 heading/course 是否等价于 0
_GEO_TOL = 1e-6           # 几何接触/重叠判定容差
_CONTACT_POINT_TOL = 1e-3  # 实际接触边中点与候选接触参考点的一致性容差
_T_ROUND = 6              # 时间与坐标的稳定四舍五入位数
_POS_ROUND = 6

_VEHICLES = ("A", "B")


# ----------------------------------------------------------------------------
# 小工具
# ----------------------------------------------------------------------------
def _r(value: float, digits: int = _POS_ROUND) -> float:
    """稳定四舍五入（消除浮点尾差，便于前端与测试复核）。"""
    return round(float(value), digits)


def _angle_is_zero(deg: float) -> bool:
    """判断角度是否等价于 0°（0、360、-360、720 …）。"""
    m = float(deg) % 360.0
    return math.isclose(m, 0.0, abs_tol=_ANGLE_TOL) or math.isclose(
        m, 360.0, abs_tol=_ANGLE_TOL
    )


def _velocity(course_deg: float, speed_mps: float) -> tuple[float, float]:
    """速度方向由 course_deg 定义（+x 为 0°，逆时针为正）。"""
    rad = math.radians(course_deg)
    return (speed_mps * math.cos(rad), speed_mps * math.sin(rad))


def _heading_rad(heading_deg: float) -> float:
    return math.radians(heading_deg)


def _approach_times(t_start: float) -> list[float]:
    """从 t_start 到 0（不含 0）按最多 1/60 s 间隔生成时间，升序。"""
    times: list[float] = []
    i = 0
    while True:
        t = t_start + i * DT
        if t >= -_GEO_TOL:  # 到达 0 前停止；0 的接触帧单独生成
            break
        times.append(t)
        i += 1
    return times


def _rect_bounds(cx: float, cy: float, length: float, width: float, heading_deg: float):
    """轴对齐包围盒。本版场景 heading 等价 0，矩形与坐标轴平行。

    返回 (minx, maxx, miny, maxy)。对等价 0 的 heading 直接使用。
    """
    th = _heading_rad(heading_deg)
    c, s = math.cos(th), math.sin(th)
    hl, hw = length / 2.0, width / 2.0
    xs: list[float] = []
    ys: list[float] = []
    for lx, ly in ((hl, hw), (-hl, hw), (-hl, -hw), (hl, -hw)):
        xs.append(cx + lx * c - ly * s)
        ys.append(cy + lx * s + ly * c)
    return (min(xs), max(xs), min(ys), max(ys))


def _overlap_xy(b1, b2) -> tuple[float, float]:
    """两包围盒在 x、y 方向的投影重叠量（>0 表示重叠）。"""
    ox = min(b1[1], b2[1]) - max(b1[0], b2[0])
    oy = min(b1[3], b2[3]) - max(b1[2], b2[2])
    return ox, oy


def _find_candidate(analysis: Analysis, candidate_id: str) -> Candidate:
    for candidate in analysis.candidates:
        if candidate.id == candidate_id:
            return candidate
    raise KeyError(candidate_id)


def _find_observation_value(analysis: Analysis, vehicle: str, field: str):
    for obs in analysis.observations:
        if obs.vehicle == vehicle and obs.field == field:
            return obs
    return None


def _norm_part(part: str | None) -> str | None:
    if part is None:
        return None
    return str(part).strip().lower()


# ----------------------------------------------------------------------------
# 场景 / 数据校验
# ----------------------------------------------------------------------------
def _check_supported_scenario(candidate: Candidate) -> str | None:
    """返回 None 表示本版支持；否则返回不支持原因。"""
    if set(candidate.vehicles) != set(_VEHICLES):
        return "本版仅支持 A（后车）/ B（前车）两车同车道直线追尾场景"
    va = candidate.vehicles["A"]
    vb = candidate.vehicles["B"]
    for vid, veh in (("A", va), ("B", vb)):
        if not _angle_is_zero(veh.heading_deg):
            return f"{vid} 的 heading_deg={veh.heading_deg} 非本版直线追尾场景"
        if not _angle_is_zero(veh.course_deg):
            return f"{vid} 的 course_deg={veh.course_deg} 非本版直线追尾场景"
    cx_a, cy_a = va.center_xy_m[0], va.center_xy_m[1]
    cx_b, cy_b = vb.center_xy_m[0], vb.center_xy_m[1]
    # course 等价 0°：+x 为前进方向，x 更大者在前
    if not (cx_a < cx_b):
        return "需满足 A 为后车、B 为前车（A 中心 x 小于 B 中心 x）"
    return None


def _collect_missing_fields(analysis: Analysis, candidate: Candidate) -> list[str]:
    missing: list[str] = []
    for vid in _VEHICLES:
        veh = candidate.vehicles[vid]
        if veh.speed_mps is None:
            missing.append(f"candidates.{candidate.id}.vehicles.{vid}.speed_mps")
        spec = analysis.vehicle_specs.get(vid)
        if spec is None or spec.mass_kg is None:
            missing.append(f"vehicle_specs.{vid}.mass_kg")
    return missing


# ----------------------------------------------------------------------------
# 几何检查
# ----------------------------------------------------------------------------
def _geometry_check(
    analysis: Analysis,
    candidate: Candidate,
    approach_times: Iterable[float],
) -> list[str]:
    """返回冲突描述列表；空列表表示通过。

    条件：
    - t < 0 两车矩形不重叠（应严格分离）；
    - t = 0 时 A 车头与 B 车尾在接触点相遇。
    """
    va = candidate.vehicles["A"]
    vb = candidate.vehicles["B"]
    spec_a = analysis.vehicle_specs["A"]
    spec_b = analysis.vehicle_specs["B"]

    def bounds(veh, spec, t: float):
        vx, vy = _velocity(veh.course_deg, veh.speed_mps or 0.0)
        cx = veh.center_xy_m[0] + vx * t
        cy = veh.center_xy_m[1] + vy * t
        return _rect_bounds(cx, cy, spec.length_m, spec.width_m, veh.heading_deg)

    conflicts: list[str] = []

    # 横向是否重叠（同一车道应存在横向重叠，否则不可能相撞）
    b0a = bounds(va, spec_a, 0.0)
    b0b = bounds(vb, spec_b, 0.0)
    _, oy0 = _overlap_xy(b0a, b0b)
    if oy0 <= _GEO_TOL:
        conflicts.append(
            f"t=0 两车横向不重叠（横向间隙 {-oy0:.2f} m），无法构成追尾接触"
        )

    # t=0 纵向车头/车尾间隙（+x 为前进方向，A 车头=max x，B 车尾=min x）
    gap0 = b0b[0] - b0a[1]
    if gap0 > _GEO_TOL:
        conflicts.append(
            "t=0 接触处存在约 %.2f m 纵向间隙（A 车头 x=%.3f，B 车尾 x=%.3f，未接触）"
            % (gap0, b0a[1], b0b[0])
        )
    elif gap0 < -_GEO_TOL:
        conflicts.append(
            "t=0 两车已重叠（纵向重叠约 %.2f m，提前接触）" % (-gap0)
        )

    # 实际接触边中点应与候选接触参考点一致（x 必检；y 取横向重叠区中点）
    if abs(gap0) <= _GEO_TOL and oy0 > _GEO_TOL:
        contact_x = 0.5 * (b0a[1] + b0b[0])
        contact_y = 0.5 * (max(b0a[2], b0b[2]) + min(b0a[3], b0b[3]))
        cand_x = float(candidate.contact_xy_m[0])
        cand_y = float(candidate.contact_xy_m[1])
        if abs(contact_x - cand_x) > _CONTACT_POINT_TOL:
            conflicts.append(
                "t=0 实际接触边中点 x=%.3f 与候选接触参考点 x=%.3f 不一致"
                "（偏差 %.3f m）" % (contact_x, cand_x, abs(contact_x - cand_x))
            )
        if abs(contact_y - cand_y) > _CONTACT_POINT_TOL:
            conflicts.append(
                "t=0 实际接触边中点 y=%.3f 与候选接触参考点 y=%.3f 不一致"
                "（偏差 %.3f m）" % (contact_y, cand_y, abs(contact_y - cand_y))
            )

    # t<0 每个采样点都应严格分离（gap > 0）
    for t in approach_times:
        ba = bounds(va, spec_a, t)
        bb = bounds(vb, spec_b, t)
        ox, oy = _overlap_xy(ba, bb)
        gap = bb[0] - ba[1]
        if ox > _GEO_TOL and oy > _GEO_TOL:
            conflicts.append(
                "碰前 t=%.3f s 两车矩形已重叠（纵向重叠约 %.2f m）" % (_r(t), ox)
            )
            break
        if (oy > _GEO_TOL) and (gap <= _GEO_TOL):
            conflicts.append(
                "碰前 t=%.3f s 两车已接触/贴靠（纵向间隙 %.3f m），未保持分离"
                % (_r(t), gap)
            )
            break

    return conflicts


# ----------------------------------------------------------------------------
# 碰前帧
# ----------------------------------------------------------------------------
def _approach_frames(
    candidate: Candidate, times: Iterable[float]
) -> list[ReplayFrame]:
    frames: list[ReplayFrame] = []
    for t in times:
        vehicles: dict[str, VehicleFrame] = {}
        for vid in _VEHICLES:
            veh = candidate.vehicles[vid]
            vx, vy = _velocity(veh.course_deg, veh.speed_mps or 0.0)
            x = veh.center_xy_m[0] + vx * t
            y = veh.center_xy_m[1] + vy * t
            vehicles[vid] = VehicleFrame(
                x_m=_r(x),
                y_m=_r(y),
                heading_deg=_r(veh.heading_deg),
                speed_mps=_r(veh.speed_mps or 0.0),
            )
        frames.append(
            ReplayFrame(t_s=_r(t), phase="approach", vehicles=vehicles)
        )
    return frames


def _contact_frame(candidate: Candidate) -> ReplayFrame:
    vehicles: dict[str, VehicleFrame] = {}
    for vid in _VEHICLES:
        veh = candidate.vehicles[vid]
        vehicles[vid] = VehicleFrame(
            x_m=_r(veh.center_xy_m[0]),
            y_m=_r(veh.center_xy_m[1]),
            heading_deg=_r(veh.heading_deg),
            speed_mps=_r(veh.speed_mps or 0.0),
        )
    return ReplayFrame(t_s=0.0, phase="contact", vehicles=vehicles)


# ----------------------------------------------------------------------------
# Pymunk 碰后仿真
# ----------------------------------------------------------------------------
def _build_space(analysis: Analysis, candidate: Candidate):
    space = pymunk.Space()
    space.gravity = (0.0, 0.0)
    space.iterations = 20

    bodies: dict[str, pymunk.Body] = {}
    shapes: list[pymunk.Shape] = []
    for vid in _VEHICLES:
        veh = candidate.vehicles[vid]
        spec = analysis.vehicle_specs[vid]
        mass = spec.mass_kg
        if mass is None:  # 已被上游 insufficient_data 拦截，这里仅作防御
            raise ValueError(f"{vid} 缺少质量")
        moment = pymunk.moment_for_box(mass, (spec.length_m, spec.width_m))
        body = pymunk.Body(mass, moment)
        body.position = (veh.center_xy_m[0], veh.center_xy_m[1])
        body.angle = _heading_rad(veh.heading_deg)
        vx, vy = _velocity(veh.course_deg, veh.speed_mps or 0.0)
        body.velocity = (vx, vy)
        shape = pymunk.Poly.create_box(body, (spec.length_m, spec.width_m))
        shape.elasticity = ELASTICITY
        shape.friction = 0.0
        space.add(body, shape)
        bodies[vid] = body
        shapes.append(shape)
    return space, bodies


def _apply_deceleration(bodies: dict[str, pymunk.Body]) -> dict[str, float]:
    """在求解后施加等效 4 m/s² 的减速，并返回各车实际减速度。

    最后一步速率不足 4·DT 时直接钳制为 0，因此该步实际减速度可以小于
    4 m/s²；返回值让前端展示真实的制动计算，而不是另写一套界面常量。
    """
    applied: dict[str, float] = {}
    for vid, body in bodies.items():
        v = body.velocity
        speed = v.length
        if speed <= 0.0:
            applied[vid] = 0.0
            continue
        new_speed = speed - DECEL_MPS2 * DT
        if new_speed <= 0.0:
            body.velocity = (0.0, 0.0)
            new_speed = 0.0
        else:
            scale = new_speed / speed
            body.velocity = (v.x * scale, v.y * scale)
        applied[vid] = (speed - new_speed) / DT
    return applied


def _simulate_post_contact(analysis: Analysis, candidate: Candidate):
    """返回 (post_frames, end_reason)。接触帧不重复（从第 1 步开始记录）。"""
    space, bodies = _build_space(analysis, candidate)
    max_steps = int(round(MAX_POST_CONTACT_S / DT))
    frames: list[ReplayFrame] = []
    end_reason = "time_limit"

    for step in range(1, max_steps + 1):
        space.step(DT)
        applied_decel = _apply_deceleration(bodies)

        t = step * DT
        vehicles: dict[str, VehicleFrame] = {}
        speeds: list[float] = []
        for vid in _VEHICLES:
            body = bodies[vid]
            speed = body.velocity.length
            speeds.append(speed)
            vehicles[vid] = VehicleFrame(
                x_m=_r(body.position.x),
                y_m=_r(body.position.y),
                heading_deg=_r(math.degrees(body.angle)),
                speed_mps=_r(speed),
                brake_decel_mps2=_r(applied_decel[vid]),
            )
        frames.append(ReplayFrame(t_s=_r(t), phase="post_contact", vehicles=vehicles))

        if all(s < STOP_SPEED_MPS for s in speeds):
            end_reason = "stopped"
            break

    return frames, end_reason


# ----------------------------------------------------------------------------
# 比对
# ----------------------------------------------------------------------------
def _contact_status(observed: str | None, simulated: str | None) -> str:
    if observed is None:
        return "材料不足"
    if simulated is not None and _norm_part(observed) == _norm_part(simulated):
        return "一致"
    return "冲突"


def _build_comparison(
    analysis: Analysis,
    candidate: Candidate,
    frames: list[ReplayFrame],
    end_reason: str,
) -> dict[str, VehicleComparison]:
    final_positions: dict[str, tuple[float, float]] = {}
    if frames:
        last = frames[-1]
        for vid in _VEHICLES:
            if vid in last.vehicles:
                final_positions[vid] = (
                    last.vehicles[vid].x_m,
                    last.vehicles[vid].y_m,
                )

    comparison: dict[str, VehicleComparison] = {}
    for vid in _VEHICLES:
        # 参考停位（来自观测 rest_center_xy_m）
        ref_obs = _find_observation_value(analysis, vid, "rest_center_xy_m")
        reference: list[float] | None = None
        if ref_obs is not None and isinstance(ref_obs.value, (list, tuple)):
            if len(ref_obs.value) >= 2:
                reference = [float(ref_obs.value[0]), float(ref_obs.value[1])]

        # 模拟停位
        simulated: list[float] | None = None
        if vid in final_positions:
            simulated = [_r(final_positions[vid][0]), _r(final_positions[vid][1])]

        # 只有确已停稳且有参考停位时才计算欧氏偏差
        rest_error: float | None = None
        if end_reason == "stopped" and reference is not None and simulated is not None:
            rest_error = _r(
                math.hypot(simulated[0] - reference[0], simulated[1] - reference[1])
            )

        # 接触部位对照
        damage_obs = _find_observation_value(analysis, vid, "damage_area")
        observed_part = None
        evidence_ids: list[str] = []
        if damage_obs is not None:
            observed_part = damage_obs.value if damage_obs.value is not None else None
            observed_part = str(observed_part) if observed_part is not None else None
            evidence_ids = list(damage_obs.evidence_ids)

        # 实际接触面：本版几何已验证为 A 车头撞 B 车尾，
        # 因此始终由车廓推导，不采信候选自报的 contact_part。
        simulated_part = "front" if vid == "A" else "rear"

        comparison[vid] = VehicleComparison(
            reference_rest_center_xy_m=reference,
            simulated_rest_center_xy_m=simulated,
            rest_error_m=rest_error,
            observed_contact_part=observed_part,
            simulated_contact_part=simulated_part,
            contact_part_status=_contact_status(observed_part, simulated_part),  # type: ignore[arg-type]
            evidence_ids=evidence_ids,
        )
    return comparison


# ----------------------------------------------------------------------------
# 对外入口
# ----------------------------------------------------------------------------
def compute_replay(
    case_id: str, analysis: Analysis, candidate_id: str
) -> ReplayResponse:
    """把某个候选展开为碰前帧 + 接触帧 + 碰后帧，并给出比对。

    - 候选不存在：抛出 ``KeyError``。
    - 非本版同车道直线追尾：``status="unsupported_scenario"``。
    - 缺速度/质量：``status="insufficient_data"``，``missing_fields`` 给出具体路径，``frames`` 为空。
    - 几何冲突：``status="geometry_conflict"``，``conflicts`` 描述冲突位置，``frames`` 为空。
    """
    candidate = _find_candidate(analysis, candidate_id)

    # 1) 场景是否属于本版直线追尾
    unsupported_reason = _check_supported_scenario(candidate)
    if unsupported_reason is not None:
        return ReplayResponse(
            case_id=case_id,
            candidate_id=candidate_id,
            status="unsupported_scenario",
            frames=[],
            comparison={},
            missing_fields=[],
            conflicts=[],
            message=unsupported_reason,
        )

    # 2) 回放必需量（速度、质量）缺失
    missing_fields = _collect_missing_fields(analysis, candidate)
    if missing_fields:
        return ReplayResponse(
            case_id=case_id,
            candidate_id=candidate_id,
            status="insufficient_data",
            frames=[],
            comparison={},
            missing_fields=missing_fields,
            conflicts=[],
            message="缺少生成完整回放必需的参数：" + ", ".join(missing_fields),
        )

    # 3) 几何检查（碰前分离、接触点相遇）
    approach_times = _approach_times(candidate.t_start_s)
    conflicts = _geometry_check(analysis, candidate, approach_times)
    if conflicts:
        return ReplayResponse(
            case_id=case_id,
            candidate_id=candidate_id,
            status="geometry_conflict",
            frames=[],
            comparison={},
            missing_fields=[],
            conflicts=conflicts,
            message="；".join(conflicts),
        )

    # 4) 碰前帧（approach）+ 唯一接触帧
    frames = _approach_frames(candidate, approach_times)
    frames.append(_contact_frame(candidate))

    # 5) Pymunk 碰后帧
    post_frames, end_reason = _simulate_post_contact(analysis, candidate)
    frames.extend(post_frames)

    # 6) 比对
    comparison = _build_comparison(analysis, candidate, frames, end_reason)

    return ReplayResponse(
        case_id=case_id,
        candidate_id=candidate_id,
        status="ready",
        frames=frames,
        comparison=comparison,
        end_reason=end_reason,  # type: ignore[arg-type]
        missing_fields=[],
        conflicts=[],
        message=None,
    )


__all__ = ["compute_replay"]
