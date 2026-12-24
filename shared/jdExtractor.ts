import type { ExtractedJobDetails, Salutation } from './types.ts';

const KNOWN_SKILLS = [
  'Recruitment',
  'Talent Acquisition',
  'Onboarding',
  'Employee Engagement',
  'Payroll',
  'HR Operations',
  'HRIS',
  'Performance Management',
  'Employee Relations',
  'Compliance',
  'Statutory Compliance',
  'MIS Reporting',
  'HR Analytics',
  'Excel',
  'Advanced Excel',
  'Zoho People',
  'Workday',
  'SAP SuccessFactors',
  'BambooHR',
  'Naukri',
  'LinkedIn Recruiter',
  'Boolean Search',
  'Interview Scheduling',
  'Offer Rollout',
  'Exit Formalities',
  'Attendance Management',
  'Policy Formulation',
  'Training & Development',
  'Compensation & Benefits',
  'Grievance Handling',
  'Background Verification',
  'Communication',
  'Stakeholder Management',
  'People Management',
];

function cleanLine(value: string): string {
  return value.replace(/^[\s:,\-|•*]+|[\s:,\-|•*]+$/g, '').trim();
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Deterministic rule & regex-based job description / OCR text extractor.
 * Never calls external AI services. Leaves uncertain fields blank.
 */
export function extractJobDetails(rawText: string): ExtractedJobDetails {
  const text = String(rawText ?? '').replace(/\r\n/g, '\n');
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Email address (prefer first non-noreply email)
  const emailMatches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
  const filteredEmails = emailMatches.filter(
    (e) => !/^(no-?reply|donotreply|support@example)/i.test(e)
  );
  const recruiter_email = (filteredEmails[0] ?? emailMatches[0] ?? '').toLowerCase();

  // Phone number (Indian +91 / 10-digit / international formats)
  const phoneRegex =
    /(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,5}\)?[\s.-]?)?\d{3,5}[\s.-]?\d{4,6}/g;
  const phoneCandidates = text.match(phoneRegex) ?? [];
  const validPhone =
    phoneCandidates.find((p) => {
      const digits = p.replace(/\D/g, '');
      return digits.length >= 10 && digits.length <= 13 && !/^(19|20)\d{2}/.test(digits);
    }) ?? '';
  const recruiter_phone = validPhone.trim();

  // URLs
  const urlMatches = text.match(/https?:\/\/[^\s<>()"']+/gi) ?? [];
  let job_source = '';
  let company_website = '';
  for (const rawUrl of urlMatches) {
    const trimmed = rawUrl.replace(/[.,;]+$/, '');
    if (!isValidHttpUrl(trimmed)) continue;
    const isJobBoard = /(linkedin\.com\/jobs|naukri\.com|indeed\.|glassdoor\.|internshala\.|foundit\.|monster\.|wellfound\.|jobs\.)/i.test(
      trimmed
    );
    if (isJobBoard && !job_source) {
      job_source = trimmed;
    } else if (!company_website && !/linkedin\.com|naukri\.com|indeed\.|glassdoor\./i.test(trimmed)) {
      company_website = trimmed;
    } else if (!job_source) {
      job_source = trimmed;
    }
  }

  // Company Name
  let company_name = '';
  const companyPatterns = [
    /(?:company(?:\s+name)?|organization|employer|hiring\s+for|about\s+company)\s*[:\-–]\s*([^\n]{2,70})/i,
    /^([A-Z][A-Za-z0-9&.,'() ]{2,55})\s+is\s+(?:hiring|looking\s+for|seeking)/im,
    /(?:join|at)\s+([A-Z][A-Za-z0-9&.' ]{2,45})(?:\s+as|\s+in|\s*[,.!])/i,
  ];
  for (const pattern of companyPatterns) {
    const m = text.match(pattern);
    if (m?.[1]) {
      const candidate = cleanLine(m[1]).replace(/\s+(is\s+hiring|pvt|ltd\.).*$/i, (s) =>
        /^(pvt|ltd\.?)/i.test(s.trim()) ? s : ''
      );
      if (candidate.length >= 2 && candidate.length <= 70) {
        company_name = candidate;
        break;
      }
    }
  }

  // Job Role
  let job_role = '';
  const rolePatterns = [
    /(?:job\s+title|job\s+role|position|designation|role|opening\s+for|vacancy\s+for|hiring\s+for)\s*[:\-–]\s*([^\n]{2,75})/i,
    /(?:we\s+are\s+hiring|looking\s+for|urgent\s+requirement\s+for)\s*(?:a|an)?\s*[:\-–]?\s*([^\n.,]{3,65})/i,
  ];
  for (const pattern of rolePatterns) {
    const m = text.match(pattern);
    if (m?.[1]) {
      const candidate = cleanLine(m[1]);
      if (candidate.length >= 2 && candidate.length <= 75 && !/@/.test(candidate)) {
        job_role = candidate;
        break;
      }
    }
  }
  if (!job_role) {
    const hrLine = lines.find((l) =>
      /\b(hr executive|senior hr|hr generalist|hr recruiter|talent acquisition|hr operations|hr manager|hr coordinator|hr bp|human resources)\b/i.test(
        l
      ) && l.length <= 70
    );
    if (hrLine) job_role = cleanLine(hrLine);
  }

  // Recruiter Name + Salutation
  let recruiter_name = '';
  let salutation: Salutation = '';
  const recruiterPatterns = [
    /(?:contact[ \t]+person|recruiter(?:[ \t]+name)?|hr[ \t]+contact|point[ \t]+of[ \t]+contact|poc|attn|attention|reach[ \t]+out[ \t]+to|share[ \t]+(?:your[ \t]+)?(?:resume|cv)[ \t]+(?:to|with)|apply[ \t]+to|send[ \t]+(?:your[ \t]+)?(?:resume|cv)[ \t]+to)[ \t]*[:\-–]?[ \t]*(Mr\.?|Ms\.?|Mrs\.?)?[ \t]*([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){0,2})/,
    /\b(Mr\.?|Ms\.?|Mrs\.?)[ \t]+([A-Z][a-z]+(?:[ \t]+[A-Z][a-z]+){0,2})\b/,
  ];
  for (const pattern of recruiterPatterns) {
    const m = text.match(pattern);
    if (m?.[2]) {
      const titleToken = (m[1] ?? '').toLowerCase();
      if (titleToken.startsWith('mr')) salutation = 'Mr';
      else if (titleToken.startsWith('ms') || titleToken.startsWith('mrs')) salutation = 'Ms';
      const candidate = cleanLine(m[2]);
      if (
        candidate.length >= 2 &&
        !/^(Email|Phone|Contact|Location|Company|Resume|Hiring|Team|Role|Skills|Address)$/i.test(candidate)
      ) {
        recruiter_name = candidate;
        break;
      }
    }
  }

  // Fallback recruiter name from email local part ONLY if it looks like First.Last (still editable!)
  if (!recruiter_name && recruiter_email) {
    const local = recruiter_email.split('@')[0];
    if (!/^(hr|careers|jobs|recruitment|talent|info|admin|contact|hiring|apply|hello|support)/i.test(local)) {
      const parts = local.split(/[._-]/).filter((p) => p.length >= 2 && /^[a-z]+$/i.test(p));
      if (parts.length >= 1 && parts.length <= 2) {
        recruiter_name = parts
          .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
          .join(' ');
      }
    }
  }

  // Location
  let company_location = '';
  const locPatterns = [
    /(?:location|work\s+location|job\s+location|place|city|venue)\s*[:\-–]\s*([^\n]{2,65})/i,
  ];
  for (const pattern of locPatterns) {
    const m = text.match(pattern);
    if (m?.[1]) {
      company_location = cleanLine(m[1]);
      break;
    }
  }

  // Required Skills
  const lower = text.toLowerCase();
  const required_skills = KNOWN_SKILLS.filter((skill) => {
    const escaped = skill.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
  });

  // Application instructions
  const instructionLine = lines.find((l) =>
    /(?:send|share|email|mail|forward|drop|submit)\s+(?:your\s+)?(?:updated\s+)?(?:resume|cv|profile)/i.test(l)
  );
  const application_instructions = instructionLine ?? '';

  return {
    salutation,
    recruiter_name,
    company_name,
    job_role,
    recruiter_email,
    recruiter_phone,
    company_location,
    job_source,
    company_website,
    required_skills,
    application_instructions,
  };
}
