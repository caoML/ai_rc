declare module "@engine" {
  export interface Skill {
    name: string;
    evidence: string;
  }

  export interface EligibilityCheck {
    label: string;
    state: "met" | "unmet" | "unknown";
    evidence: string;
  }

  export interface Profile {
    experiences: string;
    degree: string;
    year: number | null;
    months: number | null;
    category: string;
    type: string;
    city: string;
    skills: Skill[];
  }

  export interface Score {
    value: number;
    dimensions: { label: string; value: number }[];
  }

  export type Group = "priority" | "confirm" | "explore" | "excluded";

  export interface Recommendation<T = unknown> {
    job: T;
    eligibility: { state: "met" | "unmet" | "unknown"; checks: EligibilityCheck[] };
    matched: { name: string; studentEvidence: string; jobEvidence: string; bonus: boolean }[];
    gaps: { name: string; jobEvidence: string }[];
    score: Score | null;
    group: Group;
  }

  export interface RecommendResult<T = unknown> {
    policyVersion: string;
    profile: Profile;
    counts: Record<Group, number>;
    scanned: number;
    results: Recommendation<T>[];
  }

  export const policyVersion: string;
  export function extractSkills(experiences: string): Skill[];
  export function validateProfile(input: unknown): Profile;
  export function recommend<T>(input: unknown, jobs: T[]): RecommendResult<T>;
}
