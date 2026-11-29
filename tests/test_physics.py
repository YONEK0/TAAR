"""T2 运动与物理模块数值测试。

覆盖任务书第 05 节检查点、几何冲突、缺项、修订速度与 Pymunk 碰后/比对。
运行：``python -m pytest tests/test_physics.py -v``（在仓库根目录）。
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from backend.schemas import Analysis
from backend.physics import compute_replay

FIXTURE = Path(__file__).resolve().parents[1] / "fixtures" / "rear_end" / "analysis.json"
CASE_ID = "rear_end_demo"
HALF_LEN = 4.5 / 2.0  # 两车车长均为 4.5 m


def load_analysis() -> Analysis:
    with FIXTURE.open("r", encoding="utf-8") as fh:
        return Analysis.model_validate(json.load(fh))


def get_candidate(analysis: Analysis, candidate_id: str):
    for candidate in analysis.candidates:
        if candidate.id == candidate_id:
            return candidate
    raise AssertionError(f"未找到候选 {candidate_id}")


def frame_at(response, t_target: float, tol: float = 1e-9):
    for frame in response.frames:
        if abs(frame.t_s - t_target) <= tol:
            return frame
    raise AssertionError(f"未找到 t={t_target} 的帧")


def net_gap(frame) -> float:
    """纵向净车距 = B 车尾 x − A 车头 x。"""
    return (frame.vehicles["B"].x_m - HALF_LEN) - (
        frame.vehicles["A"].x_m + HALF_LEN
    )


# ---------------------------------------------------------------------------
# 1) 碰前数值检查点（第 05 节）
# ---------------------------------------------------------------------------
@pytest.mark.parametrize(
    "candidate_id, a_x, b_x, gap, approach",
    [
        ("H1", -26.25, -9.75, 12.0, 6.0),
        ("H2", -22.25, -7.75, 10.0, 5.0),
    ],
)
def test_precontact_numbers(candidate_id, a_x, b_x, gap, approach):
    analysis = load_analysis()
    response = compute_replay(CASE_ID, analysis, candidate_id)
    assert response.status == "ready"

    frame = frame_at(response, -2.0)
    assert frame.phase == "approach"
    assert frame.vehicles["A"].x_m == pytest.approx(a_x, abs=0.01)
    assert frame.vehicles["B"].x_m == pytest.approx(b_x, abs=0.01)
    assert net_gap(frame) == pytest.approx(gap, abs=0.01)
    assert (
        frame.vehicles["A"].speed_mps - frame.vehicles["B"].speed_mps
    ) == pytest.approx(approach, abs=0.01)


# ---------------------------------------------------------------------------
# 2) 首次接触帧唯一，且 t=0 时 A 车头与 B 车尾在接触点相遇
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("candidate_id", ["H1", "H2"])
def test_contact_frame_unique_and_touching(candidate_id):
    analysis = load_analysis()
    response = compute_replay(CASE_ID, analysis, candidate_id)
    assert response.status == "ready"

    contact_frames = [f for f in response.frames if f.t_s == pytest.approx(0.0)]
    assert len(contact_frames) == 1, "接触帧必须唯一"
    contact = contact_frames[0]
    assert contact.phase == "contact"

    a_front = contact.vehicles["A"].x_m + HALF_LEN
    b_rear = contact.vehicles["B"].x_m - HALF_LEN
    assert a_front == pytest.approx(0.0, abs=1e-6)
    assert b_rear == pytest.approx(0.0, abs=1e-6)
    assert a_front == pytest.approx(b_rear, abs=1e-6)


def test_frames_time_ascending_and_interval():
    """碰前帧时间升序，相邻间隔不超过 1/60 s（含微小舍入容差）。"""
    analysis = load_analysis()
    response = compute_replay(CASE_ID, analysis, "H1")
    approach = [f for f in response.frames if f.phase == "approach"]
    assert approach, "应存在碰前帧"
    times = [f.t_s for f in approach]
    assert times == sorted(times)
    for earlier, later in zip(times, times[1:]):
        assert later - earlier <= (1.0 / 60.0) + 1e-6


# ---------------------------------------------------------------------------
# 3) 几何冲突：B 中心 x 由 2.25 改为 4.25，应检出约 2 m 间隙
# ---------------------------------------------------------------------------
def test_geometry_conflict_two_meter_gap():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["B"]["center_xy_m"] = [4.25, 0]
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "geometry_conflict"
    assert response.frames == []
    joined = " ".join(response.conflicts)
    assert "2.00" in joined or "2 m" in joined
    assert "间隙" in joined


def test_geometry_conflict_early_overlap():
    """A 速度低于 B 速度时，碰前轨迹应检出提前重叠。"""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["A"]["speed_mps"] = 3
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "geometry_conflict"
    assert any("重叠" in c for c in response.conflicts)
    assert response.frames == []


# ---------------------------------------------------------------------------
# 4) 未知速度 → insufficient_data，给出具体缺项路径，frames 为空
# ---------------------------------------------------------------------------
def test_insufficient_unknown_speed():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["A"]["speed_mps"] = None
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "insufficient_data"
    assert response.frames == []
    assert "candidates.H1.vehicles.A.speed_mps" in response.missing_fields


def test_insufficient_unknown_mass():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    data["vehicle_specs"]["B"]["mass_kg"] = None
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "insufficient_data"
    assert "vehicle_specs.B.mass_kg" in response.missing_fields
    assert response.frames == []


# ---------------------------------------------------------------------------
# 5) 复核：H1 的 A 入射速度改为 14，−2 s 时 A 中心 x=−30.25、净距 16
# ---------------------------------------------------------------------------
def test_revision_h1_a_speed_14():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["A"]["speed_mps"] = 14
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "ready"
    frame = frame_at(response, -2.0)
    assert frame.vehicles["A"].x_m == pytest.approx(-30.25, abs=0.01)
    assert net_gap(frame) == pytest.approx(16.0, abs=0.01)


# ---------------------------------------------------------------------------
# 6) Pymunk 碰后帧与比对
# ---------------------------------------------------------------------------
@pytest.mark.parametrize("candidate_id", ["H1", "H2"])
def test_pymunk_post_contact_and_comparison(candidate_id):
    analysis = load_analysis()
    response = compute_replay(CASE_ID, analysis, candidate_id)

    assert response.status == "ready"
    assert response.end_reason in {"stopped", "time_limit"}

    post = [f for f in response.frames if f.phase == "post_contact"]
    assert post, "应存在碰后帧"
    # 每帧都按 A/B 输出 x/y/heading/speed
    for frame in post:
        for vid in ("A", "B"):
            veh = frame.vehicles[vid]
            assert isinstance(veh.x_m, float)
            assert isinstance(veh.y_m, float)
            assert isinstance(veh.heading_deg, float)
            assert veh.speed_mps >= 0.0

    # 碰后首帧：A 减速、B 加速（追尾动量传递），速度相对接触帧发生变化
    contact = frame_at(response, 0.0)
    assert post[0].vehicles["A"].speed_mps != pytest.approx(
        contact.vehicles["A"].speed_mps, abs=1e-6
    )

    # 比对：分 A/B，接触部位与 fixture 的 front/rear 一致，带回 E02
    assert set(response.comparison) == {"A", "B"}
    comp_a = response.comparison["A"]
    comp_b = response.comparison["B"]
    assert comp_a.contact_part_status == "一致"
    assert comp_b.contact_part_status == "一致"
    assert comp_a.observed_contact_part == "front"
    assert comp_b.observed_contact_part == "rear"
    assert "E02" in comp_a.evidence_ids
    assert "E02" in comp_b.evidence_ids

    # 参考停位来自观测
    assert comp_a.reference_rest_center_xy_m == [7.5, 0.0]
    assert comp_b.reference_rest_center_xy_m == [13.5, 0.0]

    # 确已停稳时才有欧氏偏差
    if response.end_reason == "stopped":
        assert comp_a.rest_error_m is not None
        assert comp_b.rest_error_m is not None
        assert comp_a.rest_error_m >= 0.0
    else:
        assert comp_a.rest_error_m is None


def test_brake_deceleration_is_explicit_for_both_vehicles():
    """碰前不制动；碰后首帧两车均实际施加 4 m/s² 地面阻力减速。"""
    response = compute_replay(CASE_ID, load_analysis(), "H1")
    assert response.status == "ready"

    for frame in response.frames:
        if frame.phase in {"approach", "contact"}:
            assert frame.vehicles["A"].brake_decel_mps2 == 0.0
            assert frame.vehicles["B"].brake_decel_mps2 == 0.0

    first_post = next(frame for frame in response.frames if frame.phase == "post_contact")
    assert first_post.vehicles["A"].brake_decel_mps2 == pytest.approx(4.0)
    assert first_post.vehicles["B"].brake_decel_mps2 == pytest.approx(4.0)

    # 用户指出的 t≈0.38 s 片段：两车均已分离，速率因制动逐步下降。
    frame = frame_at(response, 0.383333)
    previous = frame_at(response, 0.366667)
    for vid in ("A", "B"):
        assert frame.vehicles[vid].brake_decel_mps2 == pytest.approx(4.0)
        assert previous.vehicles[vid].speed_mps - frame.vehicles[vid].speed_mps == pytest.approx(
            4.0 / 60.0, abs=1e-5
        )


def test_comparison_contact_part_uses_geometry_not_self_report():
    """接触面始终由车廓推导（A=front、B=rear），候选自报不应覆盖实际接触面。"""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["A"]["contact_part"] = "rear"   # 自报与几何不符
            candidate["vehicles"]["B"]["contact_part"] = "front"  # 自报与几何不符
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "ready"
    assert response.comparison["A"].simulated_contact_part == "front"
    assert response.comparison["B"].simulated_contact_part == "rear"
    # 观测的 damage_area 为 A:front、B:rear，与几何推导一致
    assert response.comparison["A"].contact_part_status == "一致"
    assert response.comparison["B"].contact_part_status == "一致"


@pytest.mark.parametrize(
    "contact_xy, axis",
    [
        ([1.0, 0.0], "x"),
        ([0.0, 0.5], "y"),
    ],
)
def test_geometry_conflict_contact_reference_mismatch(contact_xy, axis):
    """实际接触边中点与 candidate.contact_xy_m 不一致时应报几何冲突。"""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["contact_xy_m"] = contact_xy
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "geometry_conflict"
    assert response.frames == []
    joined = " ".join(response.conflicts)
    assert "接触" in joined and "不一致" in joined
    assert f" {axis}=" in joined or f"{axis}=" in joined


def test_geometry_contact_reference_consistent_passes():
    """候选接触参考点与几何接触边中点一致时不应误报冲突。"""
    analysis = load_analysis()
    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "ready"
    assert response.frames


def test_unsupported_scenario_nonzero_heading():
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["A"]["heading_deg"] = 90
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "unsupported_scenario"
    assert response.frames == []


def test_contact_equivalent_360_is_supported():
    """heading/course 取 360（等价 0）时应按本版场景处理。"""
    data = json.loads(FIXTURE.read_text(encoding="utf-8"))
    for candidate in data["candidates"]:
        if candidate["id"] == "H1":
            candidate["vehicles"]["A"]["heading_deg"] = 360
            candidate["vehicles"]["A"]["course_deg"] = 360
            candidate["vehicles"]["B"]["heading_deg"] = 360
            candidate["vehicles"]["B"]["course_deg"] = 360
    analysis = Analysis.model_validate(data)

    response = compute_replay(CASE_ID, analysis, "H1")
    assert response.status == "ready"


def test_unknown_candidate_raises_keyerror():
    analysis = load_analysis()
    with pytest.raises(KeyError):
        compute_replay(CASE_ID, analysis, "does-not-exist")
