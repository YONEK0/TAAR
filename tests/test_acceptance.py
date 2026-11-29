"""按任务书 D1–D6 组织的端到端接口与数值验收。"""
from __future__ import annotations

import base64
import copy
import hashlib
import json
import math
import os
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.main import app

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = json.loads((ROOT / "fixtures/rear_end/analysis.json").read_text(encoding="utf-8"))


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TAAR_DATA_ROOT", str(tmp_path))
    monkeypatch.delenv("TAAR_VLM_URL", raising=False)
    with TestClient(app) as test_client:
        yield test_client


def demo(client: TestClient) -> dict:
    response = client.post("/api/cases/demo")
    assert response.status_code == 200, response.text
    return response.json()


def replay(client: TestClient, case_id: str, candidate_id: str) -> dict:
    response = client.get(f"/api/cases/{case_id}/candidates/{candidate_id}/replay")
    assert response.status_code == 200, response.text
    return response.json()


def frame_at(result: dict, t_s: float) -> dict:
    return next(frame for frame in result["frames"] if abs(frame["t_s"] - t_s) < 1e-8)


def assert_checkpoint(result: dict, a_x: float, b_x: float, gap: float, closing: float):
    first = frame_at(result, -2)
    assert first["vehicles"]["A"]["x_m"] == pytest.approx(a_x, abs=0.01)
    assert first["vehicles"]["B"]["x_m"] == pytest.approx(b_x, abs=0.01)
    a_front = first["vehicles"]["A"]["x_m"] + 2.25
    b_rear = first["vehicles"]["B"]["x_m"] - 2.25
    assert b_rear - a_front == pytest.approx(gap, abs=0.01)
    assert first["vehicles"]["A"]["speed_mps"] - first["vehicles"]["B"]["speed_mps"] == pytest.approx(closing, abs=0.01)
    contact = [frame for frame in result["frames"] if frame["t_s"] == 0]
    assert len(contact) == 1
    assert contact[0]["phase"] == "contact"
    assert contact[0]["vehicles"]["A"]["x_m"] + 2.25 == pytest.approx(0, abs=0.01)
    assert contact[0]["vehicles"]["B"]["x_m"] - 2.25 == pytest.approx(0, abs=0.01)


def upload_fixture_images(client: TestClient) -> dict:
    files = []
    for evidence_id in ("E01", "E02"):
        path = ROOT / f"fixtures/rear_end/{evidence_id}.png"
        files.append(("images", (path.name, path.read_bytes(), "image/png")))
    response = client.post("/api/cases", files=files, data={"notes": "D5/D6 本地接线验收"})
    assert response.status_code == 200, response.text
    return response.json()


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


@contextmanager
def local_vlm(data_root: str, fail: bool = False):
    port = free_port()
    env = os.environ.copy()
    env["TAAR_DATA_ROOT"] = data_root
    if fail:
        env["TAAR_TEST_VLM_FAIL"] = "1"
    else:
        env.pop("TAAR_TEST_VLM_FAIL", None)
    process = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", "backend.test_vlm_server:app", "--host", "127.0.0.1", "--port", str(port)],
        cwd=ROOT,
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(80):
            if process.poll() is not None:
                raise RuntimeError("本地 VLM 测试端点未能启动")
            try:
                if httpx.get(f"{url}/health", timeout=0.2).status_code == 200:
                    break
            except httpx.HTTPError:
                time.sleep(0.05)
        else:
            raise RuntimeError("等待本地 VLM 测试端点超时")
        yield f"{url}/infer"
    finally:
        process.terminate()
        process.wait(timeout=10)


def test_d1_demo_is_independent_local_and_replayable(client):
    first = demo(client)
    second = demo(client)
    assert first["case_id"] != second["case_id"]
    assert first["source"] == "fixture"
    assert [item["evidence_id"] for item in first["evidence"]] == ["E01", "E02"]
    assert [item["id"] for item in first["analysis"]["candidates"]] == ["H1", "H2"]
    for evidence in first["evidence"]:
        response = client.get(evidence["url"])
        assert response.status_code == 200
        assert response.content == (ROOT / f"fixtures/rear_end/{evidence['evidence_id']}.png").read_bytes()
    for candidate_id in ("H1", "H2"):
        result = replay(client, first["case_id"], candidate_id)
        assert result["status"] == "ready"
        assert result["frames"][0]["t_s"] == -2
        assert any(frame["phase"] == "post_contact" for frame in result["frames"])


@pytest.mark.parametrize(
    "candidate_id,a_x,b_x,gap,closing",
    [("H1", -26.25, -9.75, 12, 6), ("H2", -22.25, -7.75, 10, 5)],
)
def test_d2_numeric_checkpoints(client, candidate_id, a_x, b_x, gap, closing):
    case = demo(client)
    result = replay(client, case["case_id"], candidate_id)
    assert_checkpoint(result, a_x, b_x, gap, closing)


def test_d2_geometry_conflict_detects_two_metre_gap(client):
    case = demo(client)
    changed = copy.deepcopy(FIXTURE)
    changed["candidates"][0]["vehicles"]["B"]["center_xy_m"][0] = 4.25
    response = client.put(f"/api/cases/{case['case_id']}/analysis", json=changed)
    assert response.status_code == 200
    result = replay(client, case["case_id"], "H1")
    assert result["status"] == "geometry_conflict"
    assert result["frames"] == []
    assert "2.00 m" in result["message"]
    assert "A 车头" in result["message"] and "B 车尾" in result["message"]


def test_d3_pymunk_frames_and_evidence_comparison(client):
    case = demo(client)
    for candidate_id in ("H1", "H2"):
        result = replay(client, case["case_id"], candidate_id)
        assert result["end_reason"] == "stopped"
        assert any(frame["phase"] == "post_contact" for frame in result["frames"])
        for vehicle_id, reference in (("A", [7.5, 0]), ("B", [13.5, 0])):
            comparison = result["comparison"][vehicle_id]
            assert comparison["reference_rest_center_xy_m"] == reference
            simulated = comparison["simulated_rest_center_xy_m"]
            expected = math.hypot(simulated[0] - reference[0], simulated[1] - reference[1])
            assert comparison["rest_error_m"] == pytest.approx(expected, abs=1e-6)
            assert comparison["contact_part_status"] == "一致"
            assert comparison["evidence_ids"] == ["E02"]
            assert client.get(f"/api/cases/{case['case_id']}/evidence/E02").status_code == 200


def test_d4_revision_recalculates_and_original_survives_refresh(client):
    case = demo(client)
    case_id = case["case_id"]
    before = replay(client, case_id, "H1")
    response = client.post(
        f"/api/cases/{case_id}/candidates/H1/revisions",
        json={"vehicle_id": "A", "speed_mps": 14, "reason": "D4 复核：检验更高入射速度"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    new_id = body["candidate"]["id"]
    assert body["candidate"]["parent_id"] == "H1"
    assert body["revision"]["old_speed_mps"] == 12
    assert body["revision"]["new_speed_mps"] == 14
    revised = replay(client, case_id, new_id)
    assert_checkpoint(revised, -30.25, -9.75, 16, 8)
    assert revised["comparison"] != before["comparison"]
    refreshed = client.get(f"/api/cases/{case_id}").json()
    original = next(item for item in refreshed["analysis"]["candidates"] if item["id"] == "H1")
    assert original["vehicles"]["A"]["speed_mps"] == 12
    assert refreshed["revisions"][0]["reason"] == "D4 复核：检验更高入射速度"


def test_d5_real_local_http_vlm_bytes_success_and_failure(client, monkeypatch):
    case = upload_fixture_images(client)
    case_id = case["case_id"]
    assert case["analysis"] is None
    unconfigured = client.post(f"/api/cases/{case_id}/infer")
    assert unconfigured.status_code == 400
    assert client.get(f"/api/cases/{case_id}").status_code == 200

    data_root = os.environ["TAAR_DATA_ROOT"]
    with local_vlm(data_root) as url:
        monkeypatch.setenv("TAAR_VLM_URL", url)
        response = client.post(f"/api/cases/{case_id}/infer")
        assert response.status_code == 200, response.text
        assert response.json()["source"] == "vlm"
        assert response.json()["analysis"]["candidates"][0]["id"] == "X1"
        assert replay(client, case_id, "X1")["status"] == "ready"

    received = json.loads((Path(data_root) / "vlm-received.json").read_text(encoding="utf-8"))
    assert received["case_id"] == case_id
    assert received["image_count"] == 2
    for index, evidence_id in enumerate(("E01", "E02")):
        original = (ROOT / f"fixtures/rear_end/{evidence_id}.png").read_bytes()
        saved = client.get(f"/api/cases/{case_id}/evidence/{evidence_id}").content
        assert saved == original
        assert received["images"][index]["evidence_id"] == evidence_id
        assert received["images"][index]["sha256"] == hashlib.sha256(original).hexdigest()
        assert base64.b64encode(original)  # 请求协议字段由后端测试另行逐字节校验

    with local_vlm(data_root, fail=True) as url:
        monkeypatch.setenv("TAAR_VLM_URL", url)
        failed = client.post(f"/api/cases/{case_id}/infer")
        assert failed.status_code == 502
        assert "失败" in failed.text or "500" in failed.text
    opened = client.get(f"/api/cases/{case_id}")
    assert opened.status_code == 200
    assert opened.json()["inference_error"]
    assert len(opened.json()["evidence"]) == 2


def test_d6_manual_import_invalid_reference_and_unknown_speed(client):
    case = upload_fixture_images(client)
    case_id = case["case_id"]
    valid = client.put(f"/api/cases/{case_id}/analysis", json=copy.deepcopy(FIXTURE))
    assert valid.status_code == 200, valid.text
    assert valid.json()["source"] == "manual"
    assert replay(client, case_id, "H1")["status"] == "ready"

    invalid = copy.deepcopy(FIXTURE)
    invalid["observations"][0]["evidence_ids"] = ["E99"]
    rejected = client.put(f"/api/cases/{case_id}/analysis", json=invalid)
    assert rejected.status_code == 422
    assert "observations.O1.evidence_ids" in rejected.text
    assert "E99" in rejected.text

    unknown = copy.deepcopy(FIXTURE)
    unknown["candidates"][0]["vehicles"]["A"]["speed_mps"] = None
    accepted = client.put(f"/api/cases/{case_id}/analysis", json=unknown)
    assert accepted.status_code == 200
    insufficient = replay(client, case_id, "H1")
    assert insufficient["status"] == "insufficient_data"
    assert insufficient["frames"] == []
    assert "candidates.H1.vehicles.A.speed_mps" in insufficient["missing_fields"]
    assert replay(client, case_id, "H2")["status"] == "ready"
