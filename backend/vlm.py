"""视觉语言模型（VLM）适配器。

职责：
- 按最小协议构造推理请求（``schema_version`` / ``case_id`` / ``images[]`` / ``notes``）。
- 每张图片携带 ``evidence_id``、``mime_type``、``data_base64``（图像原始字节的 base64）。
- 通过 ``httpx`` 实际 POST 到 ``TAAR_VLM_URL``，并把返回结果校验为 :class:`Analysis`。

错误分类（供上层转成中文接口错误，且不泄露堆栈）：
- 连接失败 / 超时 / 非 200：HTTP 502
- 返回非 JSON / 结构校验失败 / 证据引用无效：HTTP 422

测试可通过 :func:`set_transport_override` 注入 ``httpx`` 传输层（如 ``MockTransport``），
从而在不起真实服务的情况下校验实际发送的图片字节。
"""
from __future__ import annotations

import base64
from typing import Any

import httpx
from pydantic import ValidationError

from . import storage
from .schemas import Analysis, CaseRecord

# 模块级传输层覆盖，测试注入 MockTransport 用。
_transport_override: httpx.BaseTransport | None = None


class VLMError(Exception):
    """模型调用或结果校验失败。``status_code`` 为对外返回的 HTTP 状态码。"""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def set_transport_override(transport: httpx.BaseTransport | None) -> None:
    global _transport_override
    _transport_override = transport


def reset_transport_override() -> None:
    set_transport_override(None)


def _format_validation_error(exc: ValidationError) -> str:
    parts: list[str] = []
    for err in exc.errors():
        loc = ".".join(str(part) for part in err.get("loc", ()) if part != "body")
        msg = err.get("msg", "无效")
        parts.append(f"{loc or 'root'}: {msg}")
    return "；".join(parts)


def build_payload(record: CaseRecord) -> dict[str, Any]:
    """构造推理请求体。读取每张证据的原始字节并 base64 编码。"""
    images: list[dict[str, str]] = []
    for evidence in record.evidence:
        try:
            raw = storage.read_evidence_bytes(record.case_id, evidence.evidence_id)
        except storage.EvidenceNotFoundError as exc:
            raise VLMError(422, f"证据 {evidence.evidence_id} 的原图缺失，无法发送给模型") from exc
        images.append(
            {
                "evidence_id": evidence.evidence_id,
                "mime_type": evidence.mime_type,
                "data_base64": base64.b64encode(raw).decode("ascii"),
            }
        )
    return {
        "schema_version": "1.0",
        "case_id": record.case_id,
        "images": images,
        "notes": record.notes or "",
    }


def _check_evidence_refs(analysis: Analysis, record: CaseRecord) -> None:
    known = {evidence.evidence_id for evidence in record.evidence}
    problems: list[str] = []
    for observation in analysis.observations:
        for evidence_id in observation.evidence_ids:
            if evidence_id not in known:
                problems.append(f"observations.{observation.id}.evidence_ids 引用了不存在的证据 {evidence_id}")
    if problems:
        raise VLMError(422, "模型返回的证据引用无效：" + "；".join(problems))


async def run_inference(
    url: str,
    record: CaseRecord,
    *,
    timeout: float = 30.0,
) -> Analysis:
    """POST 到 ``url`` 并把响应校验为 :class:`Analysis`。失败抛 :class:`VLMError`。"""
    payload = build_payload(record)
    transport = _transport_override
    try:
        async with httpx.AsyncClient(transport=transport, timeout=timeout) as client:
            response = await client.post(url, json=payload)
    except httpx.TimeoutException as exc:
        raise VLMError(502, "模型调用超时，请稍后重试") from exc
    except httpx.RequestError as exc:
        raise VLMError(502, "无法连接模型服务，请检查服务地址或稍后重试") from exc

    if response.status_code != 200:
        raise VLMError(502, f"模型服务返回异常状态码 {response.status_code}")

    try:
        data = response.json()
    except ValueError as exc:
        raise VLMError(422, "模型返回内容不是合法 JSON") from exc

    if not isinstance(data, dict):
        raise VLMError(422, "模型返回内容必须为 JSON 对象")

    try:
        analysis = Analysis.model_validate(data)
    except ValidationError as exc:
        raise VLMError(422, "模型返回的分析结果未通过校验：" + _format_validation_error(exc)) from exc

    _check_evidence_refs(analysis, record)
    return analysis
