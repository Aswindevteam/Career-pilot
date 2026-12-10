export interface ApplicationQuestion {
  _id: string;
  question: string;
  answer: string;
  options: string[];
  portal?: string;
  jobTitle?: string;
  jobUrl?: string;
  lastSeenAt: string;
}

export interface JobProfile {
  _id?: string;
  label: string;
  role: string;
  skills: string[];
  cities: string[];
  targetCountry?: string;
  experienceYears?: number;
  postedWithinDays?: number;
  salaryMinLpa?: number;
  salaryMaxLpa?: number;
  requireVisaSponsorship?: boolean;
  resumeText?: string;
  resumeFile?: ResumeFile;
  isActive: boolean;
}

export interface ResumeFile {
  originalName: string;
  storedName: string;
  mimetype: string;
  size: number;
  uploadedAt: string;
}

export interface PortalCred {
  email: string;
  passwordEnc: string;
  enabled?: boolean;
}

export interface User {
  _id: string;
  email: string;
  name: string;
  phone?: string;
  isAdmin: boolean;
  role: string;
  skills: string[];
  cities: string[];
  jobProfiles: JobProfile[];
  avoidCompanies?: string[];
  resumeFile?: ResumeFile;
  portals: { [key: string]: PortalCred };
  settings: { minMatch: number; dailyCap: number; autoApply: boolean; linkedinConnectionAssist?: boolean };
}

export interface Job {
  _id: string;
  title: string;
  company: string;
  location: string;
  portal: string;
  url: string;
  skills: string[];
  description?: string;
  matchScore: number;
}

export interface Application {
  _id: string;
  job: Job;
  status: 'applied' | 'interview' | 'offer' | 'rejected' | 'skipped' | 'needs_external_apply' | 'email_draft' | 'saved';
  trackingType?: 'application' | 'walk_in';
  walkInStatus?: 'interested' | 'going' | 'attended' | 'not_interested';
  appliedAt?: string;
  skippedAt?: string;
  createdAt?: string;
  updatedAt?: string;
  portal: string;
  matchScore: number;
  skipReason?: string;
  missingSkills?: string[];
  emailSent?: boolean;
  emailOpened?: boolean;
  profileId?: string;
  gmailDraftId?: string;
  gmailDraftCreatedAt?: string;
}

export interface PortalStatus {
  step: string;
  error: string | null;
  ts: number;
  portal?: string;
  stale?: boolean;
}

export interface SkipAnalytics {
  total: number; applied: number; skipped: number;
  reasons: { reason: string; count: number }[];
  missingSkills: { skill: string; count: number }[];
  daily: { date: string; applied: number; skipped: number }[];
}
