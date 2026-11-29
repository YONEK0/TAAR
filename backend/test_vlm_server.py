"""本地 VLM 测试端点（D5 接线验证用）。

启动::

    python -m backend.test_vlm_server

监听 ``127.0.0.1:9000``，提供 ``POST /infer``：

- 接收 T1 的最小推理协议（``schema_version`` / ``case_id`` / ``images[]`` / ``notes``）。
- 把收到的图片编号与 base64 摘要（sha256）记录到 ``<data_root>/vlm-received.json``，
  便于验收时核对「模型确实收到了对应图片」。
- 返回基于内置 fixture 的合法 analysis，但候选仅保留一项且 id 固定为 ``X1``。
- 设置环境变量 ``TAAR_TEST_VLM_FAIL=1`` 时返回 HTTP 500，用于验证失败路径。
"""
from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from . import storage

FIXTURES_DIR = Path(__file__).resolve().parent.parent / "fixtures" / "rear_end"
RECEIVED_FILENAME = "vlm-received.json"

app = FastAPI(title="TAAR Test VLM Server", version="1.0")


def _received_path() -> Path:
    root = storage.get_data_root()
    root.mkdir(parents=True, exist_ok=True)
    return root / RECEIVED_FILENAME


def _record_received(payload: dict) -> list[dict]:
    images = payload.get("images") or []
    summary: list[dict] = []
    for image in images:
        data_b64 = image.get("data_base64") or ""
        try:
            raw = base64.b64decode(data_b64, validate=False)
        except Exception:
            raw = b""
        summary.append(
            {
                "evidence_id": image.get("evidence_id"),
                "mime_type": image.get("mime_type"),
                "bytes": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
                "data_base64_sha256": hashlib.sha256(data_b64.encode("ascii")).hexdigest(),
            }
        )
    record = {
        "schema_version": payload.get("schema_version"),
        "case_id": payload.get("case_id"),
        "notes": payload.get("notes", ""),
        "image_count": len(images),
        "images": summary,
    }
    _received_path().write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


def _fixture_analysis_single_candidate() -> dict:
    raw = json.loads((FIXTURES_DIR / "analysis.json").read_text(encoding="utf-8"))
    candidates = raw.get("candidates") or []
    if candidates:
        first = dict(candidates[0])
        first["id"] = "X1"
        first["parent_id"] = None
        raw["candidates"] = [first]
    else:
        raw["candidates"] = []
    return raw


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/infer")
async def infer(request: Request):
    import os

    payload = await request.json()
    if not isinstance(payload, dict):
        payload = {}
    _record_received(payload)

    if os.environ.get("TAAR_TEST_VLM_FAIL") == "1":
        return JSONResponse(status_code=500, content={"detail": "测试端点按配置返回失败"})

    return _fixture_analysis_single_candidate()


if __name__ == "__main__":  # pragma: no cover
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=9000)
