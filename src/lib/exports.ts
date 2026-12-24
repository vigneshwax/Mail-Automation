import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { JobApplication } from '../../shared/types.ts';

function csvEscape(val: unknown): string {
  const str = String(val ?? '').replace(/\r?\n/g, ' ');
  return `"${str.replace(/"/g, '""')}"`;
}

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function exportApplicationsCsv(applications: JobApplication[], label = 'hrverse-applications') {
  const headers = [
    'Company',
    'Recruiter',
    'Salutation',
    'Job Role',
    'Recruiter Email',
    'Phone',
    'Location',
    'Email Status',
    'Application Stage',
    'Gmail Message ID',
    'Sent At',
    'Follow-up Date',
    'Created At',
    'Notes',
  ];
  const rows = applications.map((a) =>
    [
      a.company_name,
      a.recruiter_name,
      a.salutation,
      a.job_role,
      a.recruiter_email,
      a.recruiter_phone,
      a.company_location,
      a.email_status,
      a.application_stage,
      a.gmail_message_id ?? '',
      a.sent_at ?? '',
      a.follow_up_date ?? '',
      a.created_at,
      a.additional_notes,
    ]
      .map(csvEscape)
      .join(',')
  );

  const csvContent = `\uFEFF${headers.map(csvEscape).join(',')}\r\n${rows.join('\r\n')}`;
  triggerDownload(
    new Blob([csvContent], { type: 'text/csv;charset=utf-8;' }),
    `${label}-${new Date().toISOString().slice(0, 10)}.csv`
  );
}

export function exportApplicationsExcelXml(applications: JobApplication[], label = 'hrverse-applications') {
  const headers = [
    'Company',
    'Recruiter',
    'Job Role',
    'Recruiter Email',
    'Location',
    'Email Status',
    'Application Stage',
    'Gmail Message ID',
    'Sent Date',
    'Follow-up Date',
  ];

  const headerCells = headers
    .map((h) => `<Cell><Data ss:Type="String">${xmlEscape(h)}</Data></Cell>`)
    .join('');

  const dataRows = applications
    .map((a) => {
      const vals = [
        a.company_name,
        `${a.salutation ? a.salutation + ' ' : ''}${a.recruiter_name}`.trim(),
        a.job_role,
        a.recruiter_email,
        a.company_location,
        a.email_status,
        a.application_stage,
        a.gmail_message_id ?? '',
        a.sent_at ? a.sent_at.slice(0, 10) : '',
        a.follow_up_date ?? '',
      ];
      return `<Row>${vals.map((v) => `<Cell><Data ss:Type="String">${xmlEscape(v)}</Data></Cell>`).join('')}</Row>`;
    })
    .join('');

  const xml = `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Applications">
  <Table>
   <Row>${headerCells}</Row>
   ${dataRows}
  </Table>
 </Worksheet>
</Workbook>`;

  triggerDownload(
    new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' }),
    `${label}-${new Date().toISOString().slice(0, 10)}.xls`
  );
}

export function exportApplicationsPdf(applications: JobApplication[], title = 'HRVerse Application Report') {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 40, 42);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Generated: ${new Date().toLocaleDateString()} · Total records: ${applications.length}`,
    40,
    60
  );

  const sentCount = applications.filter((a) => a.email_status === 'Sent').length;
  const interviewCount = applications.filter((a) =>
    ['Interview Scheduled', 'Interview Completed'].includes(a.application_stage)
  ).length;
  const selectedCount = applications.filter((a) => a.application_stage === 'Selected').length;

  doc.text(
    `Submitted to Gmail: ${sentCount} · Interviews: ${interviewCount} · Selected: ${selectedCount}`,
    40,
    76
  );

  autoTable(doc, {
    startY: 96,
    head: [['Company', 'Recruiter', 'Role', 'Email', 'Email Status', 'Stage', 'Applied', 'Follow-up']],
    body: applications.map((a) => [
      a.company_name,
      a.recruiter_name,
      a.job_role,
      a.recruiter_email,
      a.email_status,
      a.application_stage,
      a.created_at.slice(0, 10),
      a.follow_up_date || '—',
    ]),
    styles: { fontSize: 8.5, cellPadding: 5, textColor: [30, 41, 59] },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255] },
    alternateRowStyles: { fillColor: [248, 250, 252] },
  });

  doc.save(`hrverse-report-${new Date().toISOString().slice(0, 10)}.pdf`);
}
