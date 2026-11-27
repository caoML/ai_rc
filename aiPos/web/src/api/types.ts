export type JobStatus = "open" | "unverified" | "closed";
export type JobCategory = "research" | "application" | "infrastructure";
export type JobType = "graduate" | "internship";
export type Region = "china" | "global";

export interface Salary {
  display: string;
  evidence?: string;
  sourceUrl?: string;
}

export interface Job {
  id: string;
  companyId: string;
  title: string;
  locations: string[];
  region: Region;
  sourceType: string;
  sourceJobId?: string;
  category: JobCategory;
  type: JobType;
  degree: string | null;
  degreeEvidence?: string;
  gradYears: number[];
  graduationEvidence?: string;
  description?: string;
  bonus?: string[];
  tags: string[];
  status: JobStatus;
  lastVerifiedAt?: string;
  firstSeenAt?: string;
  deadline?: string | null;
  applyUrl: string;
  sourceUrl?: string;
  salary?: Salary | null;
}

export interface SourceSync {
  status: "success" | "error" | "pending" | "manual";
  error?: string;
  lastSuccessAt?: string;
  totalFetched?: number;
  availableTotal?: number;
  scope?: string;
  matchedJobs?: number;
  complete?: boolean;
}

export interface Company {
  id: string;
  name: string;
  region: Region;
  adapter: string;
  note: string;
  careerUrl: string;
  sync: SourceSync;
  jobCount: number;
}

export interface Category {
  id: JobCategory;
  name: string;
}

export interface SyncStatus {
  running: boolean;
  currentCompany?: string;
  completed: number;
  total: number;
  runId?: string;
  error?: string;
  detail?: { page?: number; pages?: number; fetched?: number };
  results?: { success: boolean; complete?: boolean }[];
}

export interface Meta {
  version: string;
  categories: Category[];
  companies: Company[];
  stats: {
    jobs: number;
    open: number;
    unverified: number;
    closed: number;
    companies: number;
    activeCompanies: number;
    connectedSources: number;
    successfulSources: number;
  };
  cities: string[];
  years: number[];
  lastSyncAt: string | null;
  sync: SyncStatus;
  autoSync: boolean;
  lastSyncRun: SyncStatus | null;
  syncIntervalMs: number;
  nextSyncNote: string;
}

export interface JobsResult {
  total: number;
  page: number;
  pageSize: number;
  jobs: Job[];
}

export type SortKey = "verified" | "new" | "deadline";

export interface Filters {
  q: string;
  category: string;
  type: string;
  degree: string;
  year: string;
  city: string;
  region: string;
  company: string;
  status: string;
  includeUnknown: boolean;
  sort: SortKey;
}

export const DEFAULT_FILTERS: Filters = {
  q: "",
  category: "",
  type: "",
  degree: "",
  year: "",
  city: "",
  region: "",
  company: "",
  status: "open",
  includeUnknown: true,
  sort: "verified",
};
