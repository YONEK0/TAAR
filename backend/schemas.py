"""TAAR 公共数据契约。前端契约由后端导出为 JSON Schema。"""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ContractModel(BaseModel):
    model_config = ConfigDict(extra="allow")


class VehicleSpec(ContractModel):
    length_m: float = Field(gt=0)
    width_m: float = Field(gt=0)
    mass_kg: float | None = Field(default=None, gt=0)
    mass_kind: str | None = None
    source: str | None = None


class Observation(ContractModel):
    id: str = Field(min_length=1)
    vehicle: str | None = None
    field: str
    value: Any = None
    source: str | None = None
    evidence_ids: list[str] = Field(default_factory=list)


class CandidateVehicle(ContractModel):
    center_xy_m: list[float] = Field(min_length=2, max_length=2)
    heading_deg: float = 0
    course_deg: float = 0
    speed_mps: float | None = Field(default=None, ge=0)
    speed_range_mps: list[float] | None = Field(default=None, min_length=2, max_length=2)
    contact_part: str | None = None


class Candidate(ContractModel):
    id: str = Field(min_length=1)
    parent_id: str | None = None
    t_start_s: float = Field(lt=0)
    contact_xy_m: list[float] = Field(min_length=2, max_length=2)
    observation_ids: list[str] = Field(default_factory=list)
    assumptions: list[str] = Field(default_factory=list)
    vehicles: dict[str, CandidateVehicle]


class Analysis(ContractModel):
    schema_version: str = "1.0"
    vehicle_specs: dict[str, VehicleSpec]
    observations: list[Observation] = Field(default_factory=list)
    candidates: list[Candidate] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_references(self) -> "Analysis":
        observation_ids = [item.id for item in self.observations]
        if len(observation_ids) != len(set(observation_ids)):
            raise ValueError("observations 中存在重复 id")
        candidate_ids = [item.id for item in self.candidates]
        if len(candidate_ids) != len(set(candidate_ids)):
            raise ValueError("candidates 中存在重复 id")
        known_observations = set(observation_ids)
        known_vehicles = set(self.vehicle_specs)
        for candidate in self.candidates:
            for observation_id in candidate.observation_ids:
                if observation_id not in known_observations:
                    raise ValueError(
                        f"candidates.{candidate.id}.observation_ids 引用了不存在的观测 {observation_id}"
                    )
            if set(candidate.vehicles) != known_vehicles:
                raise ValueError(
                    f"candidates.{candidate.id}.vehicles 车辆 ID 必须与 vehicle_specs 一致"
                )
        for observation in self.observations:
            if observation.vehicle is not None and observation.vehicle not in known_vehicles:
                raise ValueError(f"observations.{observation.id}.vehicle 车辆 ID 不存在")
        return self


class Evidence(ContractModel):
    evidence_id: str
    filename: str
    mime_type: str
    url: str


class Revision(ContractModel):
    id: str
    candidate_id: str
    parent_candidate_id: str
    vehicle_id: str
    old_speed_mps: float | None
    new_speed_mps: float
    reason: str = Field(min_length=1)
    created_at: str


class CaseRecord(ContractModel):
    case_id: str
    title: str
    created_at: str
    notes: str = ""
    source: Literal["fixture", "vlm", "manual"] | None = None
    evidence: list[Evidence] = Field(default_factory=list)
    analysis: Analysis | None = None
    revisions: list[Revision] = Field(default_factory=list)
    inference_error: str | None = None


class VehicleFrame(ContractModel):
    x_m: float
    y_m: float
    heading_deg: float
    speed_mps: float
    # 本帧由碰后地面阻力模型实际施加的减速度；碰前/接触帧为 0。
    brake_decel_mps2: float = Field(default=0, ge=0)


class ReplayFrame(ContractModel):
    t_s: float
    phase: Literal["approach", "contact", "post_contact"]
    vehicles: dict[str, VehicleFrame]


class VehicleComparison(ContractModel):
    reference_rest_center_xy_m: list[float] | None = None
    simulated_rest_center_xy_m: list[float] | None = None
    rest_error_m: float | None = None
    observed_contact_part: str | None = None
    simulated_contact_part: str | None = None
    contact_part_status: Literal["一致", "冲突", "材料不足"]
    evidence_ids: list[str] = Field(default_factory=list)


class ReplayResponse(ContractModel):
    case_id: str
    candidate_id: str
    status: Literal["ready", "insufficient_data", "geometry_conflict", "unsupported_scenario"]
    frames: list[ReplayFrame] = Field(default_factory=list)
    comparison: dict[str, VehicleComparison] = Field(default_factory=dict)
    end_reason: Literal["stopped", "time_limit"] | None = None
    missing_fields: list[str] = Field(default_factory=list)
    conflicts: list[str] = Field(default_factory=list)
    message: str | None = None


class RevisionRequest(ContractModel):
    vehicle_id: str
    speed_mps: float = Field(ge=0)
    reason: str = Field(min_length=1)
