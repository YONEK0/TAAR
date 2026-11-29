"""TAAR Demo 后端接口测试（pytest + FastAPI TestClient）。

覆盖：健康检查、内置演示案件、图片上传、人工导入（含无效证据）、
复核版本、未配置模型、以及用 MockTransport 校验 VLM 实际收到的图片字节。
存储根通过 ``TAAR_DATA_ROOT`` 指向 ``tmp_path``，避免污染真实 ``data/cases``。
"""
from __future__ import annotations

import base64
import importlib
import json
import os
import sys
from pathlib import Path

import httpx
import pytest

# 保证从仓库根可直接 import backend 包。
_PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(_PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(_PROJECT_ROOT))

from fastapi.testclient import TestClient  # noqa: E402

from backend import vlm  # noqa: E402
from backend.main import app  # noqa: E402

FIXTURES_ANALYSIS = _PROJECT_ROOT / "fixtures" / "rear_end" / "analysis.json"


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TAAR_DATA_ROOT", str(tmp_path / "data"))
    monkeypatch.delenv("TAAR_VLM_URL", raising=False)
    monkeypatch.delenv("TAAR_TEST_VLM_FAIL", raising=False)
    vlm.reset_transport_override()
    with TestClient(app) as test_client:
        yield test_client
    vlm.reset_transport_override()


def _fixture_analysis_dict() -> dict:
    return json.loads(FIXTURES_ANALYSIS.read_text(encoding="utf-8"))


def _create_upload_case(client: TestClient, notes: str = "现场补充说明"):
    files = [
        ("images", ("front.png", b"\x89PNG-front-bytes", "image/png")),
        ("images", ("rear.png", b"\x89PNG-rear-bytes", "image/png")),
    ]
    response = client.post("/api/cases", files=files, data={"notes": notes})
    assert response.status_code == 200, response.text
    return response.json()


# --------------------------------------------------------------------------- #
# 健康检查
# --------------------------------------------------------------------------- #
def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


# --------------------------------------------------------------------------- #
# 内置演示案件
# --------------------------------------------------------------------------- #
def test_demo_case_creation_and_evidence(client, tmp_path):
    response = client.post("/api/cases/demo")
    assert response.status_code == 200, response.text
    record = response.json()

    assert record["case_id"].startswith("demo-")
    assert record["title"] == "直线追尾 · 双候选"
    assert record["source"] == "fixture"
    assert [e["evidence_id"] for e in record["evidence"]] == ["E01", "E02"]
    for evidence in record["evidence"]:
        assert evidence["url"] == f"/api/cases/{record['case_id']}/evidence/{evidence['evidence_id']}"

    candidates = [c["id"] for c in record["analysis"]["candidates"]]
    assert candidates == ["H1", "H2"]

    # 证据可原样取回。
    for evidence in record["evidence"]:
        ev = client.get(evidence["url"])
        assert ev.status_code == 200
        assert ev.headers["content-type"].startswith("image/")
        assert len(ev.content) > 0

    # 刷新可恢复：案件 JSON 已落盘且可再次读取。
    case_json = tmp_path / "data" / "cases" / record["case_id"] / "case.json"
    assert case_json.exists()
    again = client.get(f"/api/cases/{record['case_id']}")
    assert again.status_code == 200
    assert again.json()["case_id"] == record["case_id"]
    assert [c["id"] for c in again.json()["analysis"]["candidates"]] == ["H1", "H2"]

    # 每次创建独立案件。
    second = client.post("/api/cases/demo").json()
    assert second["case_id"] != record["case_id"]


def test_demo_infer_returns_builtin(client):
    case_id = client.post("/api/cases/demo").json()["case_id"]
    response = client.post(f"/api/cases/{case_id}/infer")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["case_id"] == case_id
    assert body["source"] == "fixture"
    assert [c["id"] for c in body["analysis"]["candidates"]] == ["H1", "H2"]


# --------------------------------------------------------------------------- #
# 上传案件
# --------------------------------------------------------------------------- #
def test_upload_case(client):
    record = _create_upload_case(client)

    assert record["case_id"].startswith("case-")
    assert record["source"] is None
    assert record["analysis"] is None
    assert record["notes"] == "现场补充说明"
    assert [e["evidence_id"] for e in record["evidence"]] == ["E01", "E02"]
    assert record["evidence"][0]["mime_type"] == "image/png"

    # 原图字节与上传内容完全一致，MIME 保留。
    first = client.get(record["evidence"][0]["url"])
    assert first.status_code == 200
    assert first.content == b"\x89PNG-front-bytes"
    assert first.headers["content-type"] == "image/png"

    # 未配置模型时推断返回明确错误，但案件仍可打开。
    infer = client.post(f"/api/cases/{record['case_id']}/infer")
    assert infer.status_code == 400
    assert "TAAR_VLM_URL" in infer.json()["detail"]
    still = client.get(f"/api/cases/{record['case_id']}")
    assert still.status_code == 200
    assert still.json()["analysis"] is None


def test_upload_requires_image(client):
    response = client.post("/api/cases", files=[], data={"notes": "no image"})
    assert response.status_code == 422
    assert "errors" in response.json()


# --------------------------------------------------------------------------- #
# 人工导入分析
# --------------------------------------------------------------------------- #
def test_manual_analysis_valid(client):
    record = _create_upload_case(client)
    analysis = _fixture_analysis_dict()  # 引用 E01/E02，与上传案件证据一致

    response = client.put(f"/api/cases/{record['case_id']}/analysis", json=analysis)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["source"] == "manual"
    assert body["case_id"] == record["case_id"]
    assert [c["id"] for c in body["analysis"]["candidates"]] == ["H1", "H2"]

    reloaded = client.get(f"/api/cases/{record['case_id']}").json()
    assert reloaded["source"] == "manual"
    assert reloaded["analysis"]["candidates"][0]["id"] == "H1"


def test_manual_analysis_invalid_evidence(client):
    record = _create_upload_case(client)
    analysis = _fixture_analysis_dict()
    analysis["observations"][0]["evidence_ids"] = ["E99"]  # 本案不存在

    response = client.put(f"/api/cases/{record['case_id']}/analysis", json=analysis)
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert "observations.O1.evidence_ids" in detail
    assert "E99" in detail

    # 未写入。
    reloaded = client.get(f"/api/cases/{record['case_id']}").json()
    assert reloaded["analysis"] is None


def test_manual_analysis_pydantic_error(client):
    record = _create_upload_case(client)
    analysis = _fixture_analysis_dict()
    analysis["vehicle_specs"]["A"]["length_m"] = -1  # 违约：gt=0

    response = client.put(f"/api/cases/{record['case_id']}/analysis", json=analysis)
    assert response.status_code == 422
    assert "vehicle_specs.A.length_m" in response.json()["detail"]


# --------------------------------------------------------------------------- #
# 复核版本
# --------------------------------------------------------------------------- #
def test_revision_creates_new_candidate(client):
    case_id = client.post("/api/cases/demo").json()["case_id"]

    response = client.post(
        f"/api/cases/{case_id}/candidates/H1/revisions",
        json={"vehicle_id": "A", "speed_mps": 14, "reason": "综合刹车痕迹修正入射速度"},
    )
    assert response.status_code == 200, response.text
    body = response.json()

    new_candidate = body["candidate"]
    revision = body["revision"]
    assert new_candidate["id"] == "H1-R1"
    assert new_candidate["parent_id"] == "H1"
    assert new_candidate["vehicles"]["A"]["speed_mps"] == 14
    assert revision["parent_candidate_id"] == "H1"
    assert revision["old_speed_mps"] == 12
    assert revision["new_speed_mps"] == 14
    assert "刹车痕迹" in revision["reason"]

    reloaded = client.get(f"/api/cases/{case_id}").json()
    ids = [c["id"] for c in reloaded["analysis"]["candidates"]]
    assert ids == ["H1", "H2", "H1-R1"]
    # 原候选保留 12 m/s。
    original = next(c for c in reloaded["analysis"]["candidates"] if c["id"] == "H1")
    assert original["vehicles"]["A"]["speed_mps"] == 12
    assert len(reloaded["revisions"]) == 1

    # 再次复核同一父候选应得到唯一新 ID。
    second = client.post(
        f"/api/cases/{case_id}/candidates/H1/revisions",
        json={"vehicle_id": "B", "speed_mps": 3, "reason": "前车减速估计修正"},
    ).json()
    assert second["candidate"]["id"] == "H1-R2"


def test_revision_invalid_vehicle(client):
    case_id = client.post("/api/cases/demo").json()["case_id"]
    response = client.post(
        f"/api/cases/{case_id}/candidates/H1/revisions",
        json={"vehicle_id": "Z", "speed_mps": 5, "reason": "xx"},
    )
    assert response.status_code == 422
    assert "Z" in response.json()["detail"]


def test_revision_negative_speed_rejected(client):
    case_id = client.post("/api/cases/demo").json()["case_id"]
    response = client.post(
        f"/api/cases/{case_id}/candidates/H1/revisions",
        json={"vehicle_id": "A", "speed_mps": -1, "reason": "xx"},
    )
    assert response.status_code == 422
    assert "errors" in response.json()


# --------------------------------------------------------------------------- #
# VLM 接线（MockTransport 校验实际发送的图片字节）
# --------------------------------------------------------------------------- #
def test_vlm_infer_with_mock_transport(client, monkeypatch):
    record = _create_upload_case(client)
    monkeypatch.setenv("TAAR_VLM_URL", "http://test-vlm.local/infer")

    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["payload"] = json.loads(request.content.decode("utf-8"))
        analysis = _fixture_analysis_dict()
        analysis["candidates"] = [dict(analysis["candidates"][0], id="X1")]
        return httpx.Response(200, json=analysis)

    monkeypatch.setattr(vlm, "_transport_override", httpx.MockTransport(handler))

    response = client.post(f"/api/cases/{record['case_id']}/infer")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["source"] == "vlm"
    assert [c["id"] for c in body["analysis"]["candidates"]] == ["X1"]

    payload = captured["payload"]
    assert payload["case_id"] == record["case_id"]
    assert payload["schema_version"] == "1.0"
    assert payload["notes"] == "现场补充说明"
    assert [img["evidence_id"] for img in payload["images"]] == ["E01", "E02"]
    # 实际发送的 base64 必须等于上传的原始字节。
    decoded = base64.b64decode(payload["images"][0]["data_base64"])
    assert decoded == b"\x89PNG-front-bytes"
    assert payload["images"][0]["mime_type"] == "image/png"

    reloaded = client.get(f"/api/cases/{record['case_id']}").json()
    assert reloaded["source"] == "vlm"
    assert reloaded["inference_error"] is None


def test_vlm_failure_keeps_case_openable(client, monkeypatch):
    record = _create_upload_case(client)
    monkeypatch.setenv("TAAR_VLM_URL", "http://test-vlm.local/infer")
    monkeypatch.setattr(
        vlm, "_transport_override", httpx.MockTransport(lambda request: httpx.Response(500, text="boom"))
    )

    response = client.post(f"/api/cases/{record['case_id']}/infer")
    assert response.status_code == 502
    assert "模型服务" in response.json()["detail"]

    reloaded = client.get(f"/api/cases/{record['case_id']}").json()
    assert reloaded["analysis"] is None
    assert reloaded["inference_error"]  # 记录失败原因
    assert len(reloaded["evidence"]) == 2  # 原图仍保留

    # 原图仍可访问。
    ev = client.get(reloaded["evidence"][0]["url"])
    assert ev.status_code == 200


def test_vlm_invalid_response_rejected(client, monkeypatch):
    record = _create_upload_case(client)
    monkeypatch.setenv("TAAR_VLM_URL", "http://test-vlm.local/infer")
    monkeypatch.setattr(
        vlm,
        "_transport_override",
        httpx.MockTransport(lambda request: httpx.Response(200, json={"not": "analysis"})),
    )

    response = client.post(f"/api/cases/{record['case_id']}/infer")
    assert response.status_code == 422
    reloaded = client.get(f"/api/cases/{record['case_id']}").json()
    assert reloaded["analysis"] is None
    assert reloaded["inference_error"]


# --------------------------------------------------------------------------- #
# 回放（依赖物理模块，未合入则跳过）
# --------------------------------------------------------------------------- #
def _physics_available() -> bool:
    try:
        importlib.import_module("backend.physics")
        return True
    except Exception:
        return False


@pytest.mark.skipif(not _physics_available(), reason="物理模块 backend.physics 尚未合入")
def test_replay_returns_response(client):
    case_id = client.post("/api/cases/demo").json()["case_id"]
    response = client.get(f"/api/cases/{case_id}/candidates/H1/replay")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["candidate_id"] == "H1"
    assert "status" in body


def test_replay_unknown_candidate(client):
    case_id = client.post("/api/cases/demo").json()["case_id"]
    response = client.get(f"/api/cases/{case_id}/candidates/NOPE/replay")
    # 候选不存在 -> 404（物理模块是否就绪都应先做存在性校验）。
    assert response.status_code == 404


def test_unknown_case_404(client):
    response = client.get("/api/cases/does-not-exist")
    assert response.status_code == 404
