import {
  Gender,
  JobSeekerDocumentStatus,
  JobSeekerDocumentType,
  Prisma,
} from '@prisma/client';

export interface CreateUserInput {
  full_name: string;
  email: string;
  phone: string;
  password_hash: string;
  no_password?: boolean;
  email_verified_at?: Date;
  gender?: Gender;
}

export type UpdateUserInput = Partial<CreateUserInput>;

export interface JobSeekerInput {
  bio?: string;
  avatar_url?: string;
  location?: Prisma.InputJsonValue;
  website?: string;
  birth_date?: Date;
}

export interface SocialLinkInput {
  platform: string;
  url: string;
}

export interface DocumentInput {
  type: JobSeekerDocumentType;
  url: string;
  name?: string;
  storage_key: string;
  document_version_id: string;
}

export interface UpdateDocumentInput {
  status?: JobSeekerDocumentStatus;
  extracted_text?: string | null;
  processing_error?: string | null;
  page_count?: number | null;
  storage_key?: string;
  url?: string;
  name?: string;
  created_at?: Date;
  apply_json?: Prisma.InputJsonValue | null;
  resume_facts?: Prisma.InputJsonValue | null;
}

export interface PreferenceInput {
  email_notifications: boolean;
  push_notifications: boolean;
  ai_recommendations: boolean;
  roles: string[];
  preferred_job_types: string[];
  preferred_industries: string[];
  preferred_locations: string[];
  work_setup: string[];
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string | null;
  salary_period: string;
  things_to_avoid: string | null;
  avoid_companies: string[];
  avoid_words: string[];
  source: string;
  seniority_levels: string[];
  start_timeline: string | null;
  salary_text: string | null;
  company_size: string | null;
  work_language: string | null;
  seniority: string | null;
  years_experience: string | null;
  availability: string | null;
  employment_status: string | null;
  willing_to_relocate: boolean;
  visa_sponsorship_required: boolean;
  relocation_note: string | null;
  sponsorship_note: string | null;
  linkedin_url: string | null;
  github_url: string | null;
  portfolio_url: string | null;
  work_authorization: string[];
  auto_apply_consent: boolean;
}
