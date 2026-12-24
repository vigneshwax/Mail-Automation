import type { EmailTemplate } from './types.ts';

export interface TemplateContext {
  SALUTATION?: string;
  RECRUITER_NAME?: string;
  COMPANY_NAME?: string;
  JOB_ROLE?: string;
  CANDIDATE_NAME?: string;
  PHONE?: string;
  EMAIL?: string;
  COMPANY_LOCATION?: string;
  JOB_SOURCE?: string;
}

/**
 * Escapes user-provided text before inserting into HTML email templates.
 */
export function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Strips scripts, iframes, active event handlers, and unsafe URL schemes
 * from email HTML templates so arbitrary JavaScript can never execute.
 */
export function sanitizeEmailHtml(html: string): string {
  let clean = String(html ?? '');
  clean = clean.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  clean = clean.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');
  clean = clean.replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '');
  clean = clean.replace(/<embed\b[^>]*>/gi, '');
  clean = clean.replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, '');
  clean = clean.replace(/<meta\b[^>]*http-equiv\s*=[^>]*>/gi, '');
  clean = clean.replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '');
  clean = clean.replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '');
  clean = clean.replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '');
  clean = clean.replace(/(href|src)\s*=\s*(['"])\s*(javascript|vbscript|data):[^'"]*\2/gi, '$1=$2#$2');
  return clean;
}

/**
 * Renders a plain-text subject line with dynamic placeholders (no HTML escaping needed,
 * strips CR/LF to prevent email header injection).
 */
export function renderSubject(template: string, context: TemplateContext): string {
  const safeValue = (val: string | undefined) =>
    String(val ?? '')
      .replace(/[\r\n]+/g, ' ')
      .trim();

  return String(template ?? '')
    .replace(/\{\{\s*SALUTATION\s*\}\}/gi, safeValue(context.SALUTATION))
    .replace(/\{\{\s*RECRUITER_NAME\s*\}\}/gi, safeValue(context.RECRUITER_NAME))
    .replace(/\{\{\s*COMPANY_NAME\s*\}\}/gi, safeValue(context.COMPANY_NAME))
    .replace(/\{\{\s*JOB_ROLE\s*\}\}/gi, safeValue(context.JOB_ROLE))
    .replace(/\{\{\s*(?:CANDIDATE_NAME|USER_NAME)\s*\}\}/gi, safeValue(context.CANDIDATE_NAME))
    .replace(/\{\{\s*PHONE\s*\}\}/gi, safeValue(context.PHONE))
    .replace(/\{\{\s*(?:EMAIL|USER_EMAIL)\s*\}\}/gi, safeValue(context.EMAIL))
    .replace(/\{\{\s*COMPANY_LOCATION\s*\}\}/gi, safeValue(context.COMPANY_LOCATION))
    .replace(/\{\{\s*(?:JOB_SOURCE|JOB_SOURCE_URL)\s*\}\}/gi, safeValue(context.JOB_SOURCE))
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Renders an HTML email template while keeping design/layout unchanged and escaping
 * all dynamic user-provided placeholder values.
 */
export function renderEmailHtml(htmlTemplate: string, context: TemplateContext): string {
  const sanitized = sanitizeEmailHtml(htmlTemplate);
  const esc = (val: string | undefined, fallback = '') => escapeHtml((val ?? '').trim() || fallback);

  const greetingSalutation = (context.SALUTATION ?? '').trim();
  const formattedSalutation = greetingSalutation
    ? escapeHtml(greetingSalutation.endsWith('.') ? greetingSalutation : greetingSalutation)
    : '';

  return sanitized
    .replace(/\{\{\s*SALUTATION\s*\}\}/gi, formattedSalutation)
    .replace(/\{\{\s*RECRUITER_NAME\s*\}\}/gi, esc(context.RECRUITER_NAME, 'Hiring Team'))
    .replace(/\{\{\s*COMPANY_NAME\s*\}\}/gi, esc(context.COMPANY_NAME, 'your organization'))
    .replace(/\{\{\s*JOB_ROLE\s*\}\}/gi, esc(context.JOB_ROLE, 'the open role'))
    .replace(/\{\{\s*(?:CANDIDATE_NAME|USER_NAME)\s*\}\}/gi, esc(context.CANDIDATE_NAME, 'Candidate'))
    .replace(/\{\{\s*PHONE\s*\}\}/gi, esc(context.PHONE, ''))
    .replace(/\{\{\s*(?:EMAIL|USER_EMAIL)\s*\}\}/gi, esc(context.EMAIL, ''))
    .replace(/\{\{\s*COMPANY_LOCATION\s*\}\}/gi, esc(context.COMPANY_LOCATION, ''))
    .replace(/\{\{\s*(?:JOB_SOURCE|JOB_SOURCE_URL)\s*\}\}/gi, esc(context.JOB_SOURCE, ''));
}

function buildExecutiveWrapper(bodyParagraphs: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:0;background-color:#f4f6f9;font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f6f9;padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:620px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden;">
          <tr>
            <td style="background-color:#1e293b;padding:22px 32px;">
              <p style="margin:0;font-size:16px;font-weight:600;color:#ffffff;letter-spacing:0.2px;">{{CANDIDATE_NAME}}</p>
              <p style="margin:4px 0 0 0;font-size:13px;color:#cbd5e1;">Application for {{JOB_ROLE}} · {{COMPANY_NAME}}</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px;font-size:15px;line-height:1.68;color:#334155;">
${bodyParagraphs}
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin-top:28px;border-top:1px solid #e2e8f0;padding-top:18px;">
                <tr>
                  <td style="font-size:14px;line-height:1.6;color:#1e293b;">
                    <p style="margin:0 0 6px 0;color:#475569;">Warm regards,</p>
                    <p style="margin:0;font-weight:600;color:#0f172a;">{{CANDIDATE_NAME}}</p>
                    <p style="margin:2px 0 0 0;font-size:13px;color:#475569;">{{PHONE}}</p>
                    <p style="margin:2px 0 0 0;font-size:13px;color:#3730a3;">{{EMAIL}}</p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export const DEFAULT_MASTER_SUBJECT_TEMPLATE =
  'Enthusiastic HR Professional Application for HR Executive Role – {{COMPANY_NAME}}';

export const DEFAULT_MASTER_HTML_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="x-apple-disable-message-reformatting">
<title>Job Application - {{CANDIDATE_NAME}}</title>
</head>

<body style="margin:0;padding:0;width:100%;background:#f3f5f8;font-family:Arial,Helvetica,sans-serif;color:#263445;">

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;background:#f3f5f8;">
<tr>
<td align="center" valign="top" style="padding:0;">

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:700px;border-collapse:collapse;background:#ffffff;">

<!-- HEADER -->
<tr>
<td style="background:#142b49;padding:34px 5%;text-align:center;">

<p style="margin:0 0 9px;color:#e6bd69;font-size:12px;letter-spacing:2px;font-weight:bold;">
APPLICATION FOR EMPLOYMENT
</p>

<h1 style="margin:0;color:#ffffff;font-size:26px;line-height:36px;">
{{JOB_ROLE}}
</h1>

<p style="margin:10px 0 0;color:#dce5f0;font-size:15px;line-height:23px;">
{{COMPANY_NAME}}
</p>

<p style="margin:5px 0 0;color:#dce5f0;font-size:13px;">
{{COMPANY_LOCATION}}
</p>

</td>
</tr>

<!-- EMAIL BODY -->
<tr>
<td style="padding:35px 7%;text-align:left;">

<p style="margin:0 0 18px;font-size:16px;line-height:27px;">
{{SALUTATION}} {{RECRUITER_NAME}},
</p>

<p style="margin:0 0 18px;font-size:16px;line-height:27px;">
I am writing to express my interest in the <strong>{{JOB_ROLE}}</strong> position at <strong>{{COMPANY_NAME}}</strong>, {{COMPANY_LOCATION}}.
</p>

<p style="margin:0 0 18px;font-size:16px;line-height:27px;">
I hold an MBA in Human Resource Management and currently work as a Junior Executive – HR at Evolv Clothing Company, Chennai.
</p>

<p style="margin:0 0 12px;font-size:16px;line-height:27px;">
My experience includes the following HR activities:
</p>

<ul style="margin:0 0 24px;padding-left:24px;font-size:15px;line-height:27px;">

<li>
<strong>Recruitment Coordination:</strong>
Candidate sourcing, screening, interview scheduling, follow-ups and onboarding support.
</li>

<li>
<strong>Employee Onboarding:</strong>
Supported the onboarding of 50+ employees and maintained employee documentation.
</li>

<li>
<strong>HR Operations & Payroll:</strong>
Attendance verification, HRMS updates, payroll inputs and employee lifecycle documentation.
</li>

<li>
<strong>HR MIS & Reporting:</strong>
Maintained HR trackers, employee records and reports with a focus on accuracy.
</li>

</ul>

<!-- OWNERSHIP SECTION -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse;margin:0 0 24px;">

<tr>
<td style="background:#f7f8fa;border-left:4px solid #c49a45;padding:20px 22px;">

<h2 style="margin:0 0 10px;color:#142b49;font-size:19px;line-height:27px;">
Ownership, Adaptability &amp; Process Improvement
</h2>

<p style="margin:0;font-size:15px;line-height:26px;">
Although I started my career as a fresher, I was entrusted with responsibilities previously handled by an HR professional with over nine years of experience. With the support of my team, consistent hard work and a strong willingness to learn, I adapted quickly and contributed to making existing HR workflows smoother and more efficient. This experience strengthened my sense of ownership, adaptability and commitment to continuous improvement.
</p>

</td>
</tr>
</table>

<p style="margin:0 0 18px;font-size:16px;line-height:27px;">
I would welcome the opportunity to contribute my recruitment coordination, HR operations and documentation skills to your team. I am also keen to support employee induction, training coordination and other HR activities relevant to this position.
</p>

<p style="margin:0 0 18px;font-size:16px;line-height:27px;">
Please find my resume attached for your consideration. I would appreciate the opportunity to discuss how my experience, initiative and skills could support your HR team.
</p>

<p style="margin:0 0 25px;font-size:16px;line-height:27px;">
Thank you for your time and consideration. I look forward to hearing from you.
</p>

<!-- SIGNATURE -->
<p style="margin:0 0 5px;font-size:15px;line-height:24px;">
Best regards,
</p>

<p style="margin:0;color:#142b49;font-size:22px;line-height:30px;font-weight:bold;">
{{CANDIDATE_NAME}}
</p>

<p style="margin:4px 0 0;color:#68778a;font-size:14px;line-height:22px;">
MBA – Human Resource Management
</p>

</td>
</tr>

<!-- CONTACT FOOTER -->
<tr>
<td style="padding:24px 7%;background:#f7f8fa;border-top:1px solid #e5e9ef;text-align:center;">

<p style="margin:0 0 9px;font-size:14px;line-height:22px;">
<strong style="color:#142b49;">Phone:</strong>
<a href="tel:{{PHONE}}" style="color:#263445;text-decoration:none;">
{{PHONE}}
</a>
</p>

<p style="margin:0 0 9px;font-size:14px;line-height:22px;">
<strong style="color:#142b49;">Email:</strong>
<a href="mailto:{{EMAIL}}" style="color:#263445;">
{{EMAIL}}
</a>
</p>

<p style="margin:0 0 9px;font-size:14px;line-height:22px;">
<strong style="color:#142b49;">Portfolio:</strong>
<a href="https://www.vigneshhr.online" style="color:#263445;">
www.vigneshhr.online
</a>
</p>

<p style="margin:0;font-size:13px;line-height:20px;color:#68778a;">
{{COMPANY_LOCATION}}
</p>

</td>
</tr>

<!-- SOURCE FOOTER -->
<tr>
<td align="center" style="padding:14px 20px;background:#142b49;color:#dce5f0;font-size:12px;line-height:18px;">

Application via {{JOB_SOURCE}} | {{JOB_ROLE}}

</td>
</tr>

</table>
</td>
</tr>
</table>

</body>
</html>`;

export function createSystemTemplates(userId: string): Omit<EmailTemplate, 'id' | 'created_at' | 'updated_at'>[] {
  return [
    {
      user_id: userId,
      name: 'HR Executive (Default Master)',
      category: 'HR Executive',
      subject_template: DEFAULT_MASTER_SUBJECT_TEMPLATE,
      html_body: DEFAULT_MASTER_HTML_TEMPLATE,
      is_default: true,
      is_system_preset: true,
    },
    {
      user_id: userId,
      name: 'Senior HR Executive',
      category: 'Senior HR Executive',
      subject_template: 'Application: {{JOB_ROLE}} at {{COMPANY_NAME}} — {{CANDIDATE_NAME}}',
      html_body: buildExecutiveWrapper(`              <p style="margin:0 0 16px 0;">Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>
              <p style="margin:0 0 16px 0;">I am applying for the <strong>{{JOB_ROLE}}</strong> role at <strong>{{COMPANY_NAME}}</strong>.</p>
              <p style="margin:0 0 16px 0;">With progressive experience leading HR operations, workforce planning support, policy administration, onboarding programs, and management reporting, I focus on translating HR priorities into measurable operational consistency.</p>
              <p style="margin:0 0 16px 0;">Please find my resume attached. I would be glad to schedule a brief conversation at your convenience to discuss how I can support {{COMPANY_NAME}}.</p>`),
      is_default: false,
      is_system_preset: true,
    },
    {
      user_id: userId,
      name: 'HR Generalist',
      category: 'HR Generalist',
      subject_template: '{{JOB_ROLE}} Application — {{CANDIDATE_NAME}} ({{COMPANY_NAME}})',
      html_body: buildExecutiveWrapper(`              <p style="margin:0 0 16px 0;">Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>
              <p style="margin:0 0 16px 0;">I am excited to submit my application for the <strong>{{JOB_ROLE}}</strong> position at <strong>{{COMPANY_NAME}}</strong>.</p>
              <p style="margin:0 0 16px 0;">My background spans the full employee lifecycle—including talent sourcing, interview coordination, onboarding, attendance and payroll coordination, employee engagement, and HR compliance documentation.</p>
              <p style="margin:0 0 16px 0;">I have attached my resume for your consideration and look forward to hearing from you.</p>`),
      is_default: false,
      is_system_preset: true,
    },
    {
      user_id: userId,
      name: 'HR Recruiter',
      category: 'HR Recruiter',
      subject_template: 'Application for {{JOB_ROLE}} | {{CANDIDATE_NAME}}',
      html_body: buildExecutiveWrapper(`              <p style="margin:0 0 16px 0;">Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>
              <p style="margin:0 0 16px 0;">I am writing to apply for the <strong>{{JOB_ROLE}}</strong> opportunity at <strong>{{COMPANY_NAME}}</strong>.</p>
              <p style="margin:0 0 16px 0;">I specialize in structured candidate sourcing, screening, stakeholder scheduling, pipeline tracking, and offer coordination—helping teams hire efficiently while keeping candidate communication clear and timely.</p>
              <p style="margin:0 0 16px 0;">Please find my resume attached. Thank you for reviewing my application.</p>`),
      is_default: false,
      is_system_preset: true,
    },
    {
      user_id: userId,
      name: 'Talent Acquisition',
      category: 'Talent Acquisition',
      subject_template: 'Talent Acquisition Application: {{JOB_ROLE}} — {{COMPANY_NAME}}',
      html_body: buildExecutiveWrapper(`              <p style="margin:0 0 16px 0;">Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>
              <p style="margin:0 0 16px 0;">I would like to be considered for the <strong>{{JOB_ROLE}}</strong> role at <strong>{{COMPANY_NAME}}</strong>.</p>
              <p style="margin:0 0 16px 0;">I bring practical experience partnering with hiring managers across requirement intake, targeted sourcing, structured interviews, ATS pipeline hygiene, and timely offer rollout reporting.</p>
              <p style="margin:0 0 16px 0;">I have enclosed my resume for your review and would welcome the chance to connect regarding this opening.</p>`),
      is_default: false,
      is_system_preset: true,
    },
    {
      user_id: userId,
      name: 'HR Operations',
      category: 'HR Operations',
      subject_template: 'Application for {{JOB_ROLE}} — {{CANDIDATE_NAME}}',
      html_body: buildExecutiveWrapper(`              <p style="margin:0 0 16px 0;">Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>
              <p style="margin:0 0 16px 0;">I am submitting my application for the <strong>{{JOB_ROLE}}</strong> position at <strong>{{COMPANY_NAME}}</strong>.</p>
              <p style="margin:0 0 16px 0;">My core strengths include employee lifecycle administration, onboarding checklists, HRIS record accuracy, statutory documentation support, audit readiness, and recurring HR analytics reporting.</p>
              <p style="margin:0 0 16px 0;">My resume is attached for your evaluation. I look forward to the opportunity to speak with your team.</p>`),
      is_default: false,
      is_system_preset: true,
    },
    {
      user_id: userId,
      name: 'General Job Application',
      category: 'General Job Application',
      subject_template: 'Job Application: {{JOB_ROLE}} at {{COMPANY_NAME}} | {{CANDIDATE_NAME}}',
      html_body: buildExecutiveWrapper(`              <p style="margin:0 0 16px 0;">Dear {{SALUTATION}} {{RECRUITER_NAME}},</p>
              <p style="margin:0 0 16px 0;">I am writing to express my interest in the <strong>{{JOB_ROLE}}</strong> position at <strong>{{COMPANY_NAME}}</strong>.</p>
              <p style="margin:0 0 16px 0;">I am confident that my operational discipline, communication skills, and collaborative work style would enable me to add immediate value to your team. Please find my resume attached for further details regarding my experience.</p>
              <p style="margin:0 0 16px 0;">Thank you for considering my application.</p>`),
      is_default: false,
      is_system_preset: true,
    },
  ];
}
