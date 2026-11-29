// TAAR 公共数据契约（与 backend/schemas.py 对齐）

export type CaseSource = 'fixture' | 'vlm' | 'manual';

export interface VehicleSpec {
  length_m: number;
  width_m: number;
  mass_kg?: number | null;
  mass_kind?: string | null;
  source?: string | null;
}

export interface Observation {
  id: string;
  vehicle?: string | null;
  field: string;
  value: unknown;
  source?: string | null;
  evidence_ids: string[];
}

export interface CandidateVehicle {
  center_xy_m: [number, number];
  heading_deg: number;
  course_deg: number;
  speed_mps?: number | null;
  speed_range_mps?: [number, number] | null;
  contact_part?: string | null;
}

export interface Candidate {
  id: string;
  parent_id?: string | null;
  t_start_s: number;
  contact_xy_m: [number, number];
  observation_ids: string[];
  assumptions: string[];
  vehicles: Record<string, CandidateVehicle>;
}

export interface Analysis {
  schema_version: string;
  vehicle_specs: Record<string, VehicleSpec>;
  observations: Observation[];
  candidates: Candidate[];
  [key: string]: unknown;
}

export interface Evidence {
  evidence_id: string;
  filename: string;
  mime_type: string;
  url: string;
}

export interface Revision {
  id: string;
  candidate_id: string;
  parent_candidate_id: string;
  vehicle_id: string;
  old_speed_mps: number | null;
  new_speed_mps: number;
  reason: string;
  created_at: string;
}

export interface CaseRecord {
  case_id: string;
  title: string;
  created_at: string;
  notes: string;
  source: CaseSource | null;
  evidence: Evidence[];
  analysis?: Analysis | null;
  revisions: Revision[];
  inference_error?: string | null;
}

export interface VehicleFrame {
  x_m: number;
  y_m: number;
  heading_deg: number;
  speed_mps: number;
  brake_decel_mps2: number;
}

export type Phase = 'approach' | 'contact' | 'post_contact';

export interface ReplayFrame {
  t_s: number;
  phase: Phase;
  vehicles: Record<string, VehicleFrame>;
}

export interface VehicleComparison {
  reference_rest_center_xy_m?: [number, number] | null;
  simulated_rest_center_xy_m?: [number, number] | null;
  rest_error_m?: number | null;
  observed_contact_part?: string | null;
  simulated_contact_part?: string | null;
  contact_part_status: '一致' | '冲突' | '材料不足';
  evidence_ids: string[];
}

export type ReplayStatus =
  | 'ready'
  | 'insufficient_data'
  | 'geometry_conflict'
  | 'unsupported_scenario';

export interface ReplayResponse {
  case_id: string;
  candidate_id: string;
  status: ReplayStatus;
  frames: ReplayFrame[];
  comparison: Record<string, VehicleComparison>;
  end_reason?: 'stopped' | 'time_limit' | null;
  missing_fields: string[];
  conflicts: string[];
  message?: string | null;
}

export interface RevisionRequest {
  vehicle_id: string;
  speed_mps: number;
  reason: string;
}

export interface InferResponse {
  case_id: string;
  source: CaseSource;
  analysis: Analysis;
}
