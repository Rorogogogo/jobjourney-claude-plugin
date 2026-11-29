import { FastMCP } from "fastmcp";
import { SessionAuth } from "../types.js";
/** The parts of the API's job (`JobApi`) these tools read. */
export interface ApiJob {
    id: string;
    name: string;
    companyName?: string | null;
    location?: string | null;
    description?: string | null;
    requiredSkills?: string | null;
    jobUrl?: string | null;
    employmentTypes?: string | null;
    workArrangement?: string | null;
    salary?: string | null;
    postedDate?: string | null;
    experienceLevel?: string | null;
    experienceYears?: number | null;
    isPRRequired?: boolean;
    status: number | string;
    createdOnUtc?: string | null;
    appliedOnUtc?: string | null;
    statusUpdatedOnUtc?: string | null;
    editedOnUtc?: string | null;
    dueDate?: string | null;
    notes?: Array<{
        id: string;
        content: string;
        createdOnUtc?: string | null;
    }>;
    cvEvaluationJson?: string | null;
    coverLetterText?: string | null;
    coverLetterGeneratedOnUtc?: string | null;
    matchScore?: number | null;
}
/** The parts of the API's stored document these tools read. */
export interface ApiDocument {
    id: string;
    name: string;
    fileUrl?: string | null;
    webViewLink?: string | null;
    fileType?: string | null;
    fileSizeBytes?: number | null;
    createdOnUtc?: string | null;
    updatedOnUtc?: string | null;
    isPrimary?: boolean;
}
/** The parts of the API's profile (`/api/v2/profile`) these tools read. */
export interface ApiProfile {
    firstName?: string | null;
    lastName?: string | null;
    preferredName?: string | null;
    email?: string | null;
    phoneNumber?: string | null;
    title?: string | null;
    location?: string | null;
    city?: string | null;
    state?: string | null;
    country?: string | null;
    websiteUrl?: string | null;
    linkedinUrl?: string | null;
    githubUrl?: string | null;
    summary?: string | null;
    workAuthorization?: string | null;
    requiresSponsorship?: boolean | null;
    citizenship?: string | null;
    nationality?: string | null;
    salaryMin?: number | string | null;
    salaryMax?: number | string | null;
    salaryCurrency?: string | null;
    salaryPeriod?: string | null;
    noticePeriod?: string | null;
    availableFrom?: string | null;
    defaultHowDidYouHear?: string | null;
    gender?: string | null;
    pronouns?: string | null;
    ethnicity?: string | null;
    disabilityStatus?: string | null;
    veteranStatus?: string | null;
    skills?: Array<{
        name: string;
        level?: string | null;
    }>;
    employmentHistory?: Array<{
        company: string;
        position: string;
        location?: string | null;
        startDate?: string | null;
        endDate?: string | null;
        bulletPoints?: Array<string | null>;
    }>;
    education?: Array<{
        institution?: string | null;
        degree?: string | null;
        field?: string | null;
        startDate?: string | null;
        endDate?: string | null;
    }>;
    projects?: Array<{
        name: string;
        link?: string | null;
        bulletPoints?: Array<string | null>;
        skills?: Array<string | null>;
    }>;
}
export declare const OUTCOMES: readonly ["prepared", "submitted", "failed", "blocked", "outcome_unknown"];
export type Outcome = (typeof OUTCOMES)[number];
/** Applied or any later stage. Rejected counts: the user applied before being turned down. */
export declare function hasApplied(job: Pick<ApiJob, "status" | "appliedOnUtc">): boolean;
export declare function applyUrl(job: Pick<ApiJob, "jobUrl">): string | null;
/** Attempts recorded by `record_application_outcome`, read back from the job's notes. */
export declare function priorAttempts(job: Pick<ApiJob, "notes">): {
    noteId: string;
    idempotencyKey: string;
    outcome: string;
    recordedAt: string | null;
}[];
export declare function selectCv(cvs: ApiDocument[], cvId?: string): ApiDocument | undefined;
export declare function missingPreparation(job: ApiJob, cv: ApiDocument | undefined): string[];
/** Changes whenever the job, its notes or the selected CV change. */
export declare function contextRevision(job: ApiJob, cv: ApiDocument | undefined): string;
/** Profile facts for the form, with every unanswered question listed rather than guessed. */
export declare function profileFacts(profile: ApiProfile, includeVoluntary: boolean): {
    facts: {
        name: {
            first: string | null;
            last: string | null;
            preferred: string | null;
        };
        email: string | null;
        phone: string | null;
        headline: string | null;
        location: string | null;
        city: string | null;
        state: string | null;
        country: string | null;
        links: {
            linkedin: string | null;
            github: string | null;
            website: string | null;
        };
        summary: string | null;
        workAuthorization: string | null;
        requiresSponsorship: boolean | null;
        citizenship: string | null;
        salaryExpectation: {
            min: string | number | null;
            max: string | number | null;
            currency: string | null;
            period: string | null;
        } | null;
        noticePeriod: string | null;
        availableFrom: string | null;
        howDidYouHear: string | null;
        skills: string[];
        employment: {
            company: string;
            position: string;
            location: string | null;
            start: string | null;
            end: string | null;
            highlights: string[];
        }[];
        education: {
            institution: string | null;
            degree: string | null;
            field: string | null;
            start: string | null;
            end: string | null;
        }[];
    };
    unknown: string[];
    voluntary: {
        gender: string | null;
        pronouns: string | null;
        ethnicity: string | null;
        disabilityStatus: string | null;
        veteranStatus: string | null;
    } | undefined;
};
export interface OutcomeInput {
    job_id: string;
    outcome: Outcome;
    idempotency_key: string;
    confirmation?: "observed_confirmation" | "user_confirmed";
    observed_at?: string;
    confirmation_reference?: string;
    evidence?: string;
    details?: string;
    host?: string;
    context_revision?: string;
}
export declare function attemptNote(input: OutcomeInput, observedAt: string): string;
/** Only an observed or user-confirmed submission moves a job forward, and only from Saved or Expired. */
export declare function nextStatus(input: Pick<OutcomeInput, "outcome" | "confirmation">, current: number): number | null;
export declare function recordOutcome(input: OutcomeInput, auth: SessionAuth | undefined): Promise<{
    jobId: string;
    duplicate: boolean;
    attemptNoteId: string;
    outcome: "prepared" | "submitted" | "failed" | "blocked" | "outcome_unknown";
    status: string;
    statusChanged: boolean;
    message: string;
    previousStatus?: undefined;
    evidence?: undefined;
    verification?: undefined;
} | {
    jobId: string;
    duplicate: boolean;
    attemptNoteId: string | null;
    outcome: "prepared" | "submitted" | "failed" | "blocked" | "outcome_unknown";
    previousStatus: string;
    status: string;
    statusChanged: boolean;
    evidence: string;
    verification: string;
    message?: undefined;
}>;
export declare function registerApplicationTools(server: FastMCP<SessionAuth>): void;
