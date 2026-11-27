export type FrameworkType = "tech" | "soft";

export interface LevelDef {
  type: FrameworkType;
  level: number;
  name: string;
  can_do: string;
}

export interface Job {
  id: string;
  name: string;
  description: string;
}

export interface Meta {
  jobs: Job[];
  frameworks: Record<FrameworkType, LevelDef[]>;
  grades: string[];
  max_questions: number;
  max_material_chars: number;
}

export interface Experience {
  title: string;
  type: string;
  period?: string;
  description: string;
}

export interface Material {
  content: string;
  summary: string;
  sources: string;
  created_at: string;
  experiences: Experience[];
}

export type Stage = "materials" | "interview" | "done";

export interface Session {
  id: string;
  school: string;
  major: string;
  grade: string;
  target_job_id: string;
  stage: Stage;
  created_at: string;
  job: Job;
  material: Material | null;
}

export interface ProfileInput {
  school: string;
  major: string;
  grade: string;
  target_job_id: string;
}

/** SSE 进度事件：stage=done 为最后一条，带 result */
export interface ProgressEvent<T = unknown> {
  stage: string;
  message?: string;
  detail?: string;
  result?: T;
}
