import { findCurrency } from './currency.js';
/**
 * Branded HTML Email Template Generator for Pype-ERM Organizations
 * Renders high-compatibility, responsive, and beautifully designed emails
 * dynamically customized with the organization's name, logo, primary color,
 * address, contact numbers, and login URL.
 */

export interface OrganizationBrandInfo {
  name: string;
  logo?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  brandColor?: string | null;
  portalUrl?: string | null;
  fromName?: string | null;
  studentSupport?: StudentSupport | null;
}

/** Contacts from "Student Portal Content", shown only on mails sent to students. */
export interface StudentSupport {
  academicEmail?: string;
  financeEmail?: string;
  generalEmail?: string;
  supportPhone?: string;
  terms?: { title?: string; body?: string }[];
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const supportContacts = (support?: StudentSupport | null) =>
  ([
    ['Academic queries', support?.academicEmail, 'mailto:'],
    ['Finance & billing', support?.financeEmail, 'mailto:'],
    ['General office', support?.generalEmail, 'mailto:'],
    ['Phone support', support?.supportPhone, 'tel:']
  ] as const).filter(([, value]) => Boolean(value)).map(([label, value, scheme]) => ({
    label,
    value: value as string,
    href: scheme + (scheme === 'tel:' ? (value as string).replace(/[^+0-9]/g, '') : value)
  }));

const supportText = (support?: StudentSupport | null) => {
  const contacts = supportContacts(support).map(c => `${c.label}: ${c.value}`).join('\n');
  return contacts ? `\n\nNeed help?\n${contacts}` : '';
};

export interface EmailDetailItem {
  label: string;
  value: string;
  highlight?: boolean;
}

export interface EmailActionButton {
  label: string;
  url: string;
}

export interface BrandedEmailOptions {
  support?: StudentSupport | null;
  appendixHtml?: string;
  org: OrganizationBrandInfo;
  title: string;
  subtitle?: string;
  recipientName?: string;
  badgeText?: string;
  badgeType?: 'success' | 'info' | 'warning' | 'primary';
  contentHtml?: string;
  details?: EmailDetailItem[];
  actionButton?: EmailActionButton;
  secondaryNote?: string;
}

/**
 * Resolves a logo to an address a mail client can load.
 * Uploads live in a private bucket, so they go through the public /api/v1/uploads proxy.
 * Embedded data: images are kept as they are; the sender turns them into inline attachments.
 */
export function resolveLogoUrl(logoPath?: string | null): string | null {
  if (!logoPath) return null;
  if (logoPath.startsWith('data:image/')) return logoPath;

  const publicBase = (process.env.BACKEND_PUBLIC_URL || process.env.API_URL || process.env.FRONTEND_URL || 'https://pypeerm.com')
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/, '');

  const isAbsolute = /^https?:\/\//i.test(logoPath);
  const url = new URL(logoPath, 'http://localhost');
  const isS3 = url.hostname.endsWith('amazonaws.com') && url.hostname.includes('s3');
  const isUpload = url.pathname.startsWith('/uploads/') || url.pathname.startsWith('/api/v1/uploads/');
  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';

  if (isS3 || (isUpload && (!isAbsolute || isLocal))) {
    return `${publicBase}/api/v1/uploads/${url.pathname.split('/').pop()}`;
  }
  return isAbsolute ? logoPath : `${publicBase}${url.pathname}`;
}

/**
 * Generates full responsive HTML for a branded institutional email
 */
export function renderBrandedEmailHtml(options: BrandedEmailOptions): string {
  const {
    org,
    title,
    subtitle,
    recipientName,
    badgeText,
    badgeType = 'primary',
    contentHtml = '',
    details = [],
    actionButton,
    secondaryNote,
    support,
    appendixHtml
  } = options;

  const orgName = org.name || 'Educational Institution';
  const brandColor = org.brandColor || '#1e40af'; // Default indigo-800
  const portalUrl = org.portalUrl || process.env.FRONTEND_URL || 'http://localhost:5173';
  const logoUrl = resolveLogoUrl(org.logo);
  const year = new Date().getFullYear();

  // Badge styles
  const badgeColors = {
    primary: { bg: '#eff6ff', border: '#bfdbfe', text: brandColor },
    success: { bg: '#ecfdf5', border: '#a7f3d0', text: '#047857' },
    warning: { bg: '#fffbeb', border: '#fde68a', text: '#b45309' },
    info: { bg: '#f0f9ff', border: '#bae6fd', text: '#0369a1' },
  }[badgeType];

  // Details block
  let detailsHtml = '';
  if (details && details.length > 0) {
    const rows = details.map((item, idx) => `
      <tr style="border-bottom: ${idx < details.length - 1 ? '1px solid #f1f5f9' : 'none'};">
        <td style="padding: 10px 14px; font-size: 13px; color: #64748b; font-weight: 500; width: 40%; vertical-align: top;">
          ${item.label}
        </td>
        <td style="padding: 10px 14px; font-size: 13px; color: ${item.highlight ? brandColor : '#0f172a'}; font-weight: ${item.highlight ? '700' : '600'}; width: 60%; vertical-align: top;">
          ${item.value}
        </td>
      </tr>
    `).join('');

    detailsHtml = `
      <div style="margin: 24px 0; border: 1px solid #e2e8f0; border-radius: 10px; background-color: #f8fafc; overflow: hidden;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse: collapse;">
          <tbody>
            ${rows}
          </tbody>
        </table>
      </div>
    `;
  }

  // Action button
  let buttonHtml = '';
  if (actionButton) {
    buttonHtml = `
      <div style="margin: 32px 0 20px 0; text-align: center;">
        <a href="${actionButton.url}" target="_blank" style="display: inline-block; background-color: ${brandColor}; color: #ffffff; text-decoration: none; font-size: 14px; font-weight: 600; padding: 13px 32px; border-radius: 8px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1);">
          ${actionButton.label} &rarr;
        </a>
      </div>
    `;
  }

  // Secondary note
  const noteHtml = secondaryNote ? `
    <div style="margin: 20px 0; padding: 12px 16px; background-color: #f8fafc; border-left: 4px solid ${brandColor}; border-radius: 4px; font-size: 12px; color: #64748b; line-height: 1.5;">
      ${secondaryNote}
    </div>
  ` : '';

  // Clean address lines
  const formattedAddress = (org.address || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join(' &bull; ');

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    body { margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; -webkit-font-smoothing: antialiased; }
    table { border-collapse: collapse; }
    img { border: 0; outline: none; text-decoration: none; }
    @media only screen and (max-width: 620px) {
      .container { width: 100% !important; padding: 12px !important; }
      .content-card { padding: 20px !important; }
      .header-pad { padding: 20px !important; }
    }
  </style>
</head>
<body style="margin: 0; padding: 30px 10px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #334155;">

  <center>
    <table role="presentation" class="container" width="600" cellspacing="0" cellpadding="0" style="max-width: 600px; width: 100%; margin: 0 auto;">
      
      <!-- HEADER / BRANDING -->
      <tr>
        <td class="header-pad" style="padding: 24px 32px; background-color: #ffffff; border-top-left-radius: 14px; border-top-right-radius: 14px; border-top: 5px solid ${brandColor}; border-left: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
            <tr>
              <td align="left" style="vertical-align: middle;">
                ${logoUrl ? `
                  <img src="${logoUrl}" alt="${orgName}" style="max-height: 52px; max-width: 200px; height: auto; display: block; object-fit: contain;">
                ` : `
                  <div style="display: inline-block; background-color: ${brandColor}; color: #ffffff; font-size: 20px; font-weight: 700; width: 44px; height: 44px; line-height: 44px; text-align: center; border-radius: 10px; letter-spacing: -0.5px;">
                    ${(orgName.trim().charAt(0) || 'P').toUpperCase()}
                  </div>
                  <div style="display: inline-block; vertical-align: middle; margin-left: 12px; font-size: 18px; font-weight: 700; color: #0f172a; letter-spacing: -0.3px;">
                    ${orgName}
                  </div>
                `}
              </td>
              ${org.portalUrl ? `
                <td align="right" style="vertical-align: middle;">
                  <a href="${portalUrl}" target="_blank" style="font-size: 12px; color: ${brandColor}; text-decoration: none; font-weight: 600;">
                    Visit Portal &rarr;
                  </a>
                </td>
              ` : ''}
            </tr>
          </table>
        </td>
      </tr>

      <!-- BODY CARD -->
      <tr>
        <td class="content-card" style="padding: 36px 32px; background-color: #ffffff; border-left: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #e2e8f0; border-bottom-left-radius: 14px; border-bottom-right-radius: 14px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          
          ${badgeText ? `
            <div style="margin-bottom: 16px;">
              <span style="display: inline-block; background-color: ${badgeColors.bg}; border: 1px solid ${badgeColors.border}; color: ${badgeColors.text}; padding: 4px 10px; border-radius: 6px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">
                ${badgeText}
              </span>
            </div>
          ` : ''}

          <h1 style="margin: 0 0 8px 0; font-size: 22px; font-weight: 700; color: #0f172a; line-height: 1.3;">
            ${title}
          </h1>

          ${subtitle ? `
            <p style="margin: 0 0 24px 0; font-size: 14px; color: #64748b; line-height: 1.5;">
              ${subtitle}
            </p>
          ` : `<div style="height: 16px;"></div>`}

          ${recipientName ? `
            <p style="margin: 0 0 16px 0; font-size: 15px; color: #334155; line-height: 1.6;">
              Dear <strong>${recipientName}</strong>,
            </p>
          ` : ''}

          ${contentHtml ? `
            <div style="font-size: 14px; color: #475569; line-height: 1.6;">
              ${contentHtml}
            </div>
          ` : ''}

          ${detailsHtml}

          ${buttonHtml}

          ${noteHtml}

          ${appendixHtml || ''}

          ${supportContacts(support).length ? `
            <div style="margin-top: 24px; font-size: 13px; color: #475569; line-height: 1.8;">
              <strong style="color: #0f172a;">Need help?</strong>
              ${supportContacts(support).map(c => `<br>${c.label}: <a href="${escapeHtml(c.href)}" style="color: ${brandColor}; text-decoration: none; font-weight: 600;">${escapeHtml(c.value)}</a>`).join('')}
            </div>
          ` : ''}

          <div style="margin-top: 32px; padding-top: 20px; border-top: 1px solid #f1f5f9; font-size: 13px; color: #475569;">
            Warm regards,<br>
            <strong style="color: #0f172a;">${org.fromName || orgName}</strong>
          </div>

        </td>
      </tr>

      <!-- FOOTER -->
      <tr>
        <td style="padding: 24px 16px; text-align: center; font-size: 12px; color: #94a3b8; line-height: 1.6;">
          
          <div style="font-weight: 600; color: #64748b; margin-bottom: 4px;">
            ${orgName}
          </div>

          ${formattedAddress ? `
            <div style="margin-bottom: 6px; font-size: 11px;">
              ${formattedAddress}
            </div>
          ` : ''}

          <div style="margin-bottom: 12px; font-size: 11px;">
            ${org.email ? `Email: <a href="mailto:${org.email}" style="color: #64748b; text-decoration: underline;">${org.email}</a>` : ''}
            ${org.phone ? ` &bull; Tel: <a href="tel:${org.phone}" style="color: #64748b; text-decoration: none;">${org.phone}</a>` : ''}
          </div>

          <div style="font-size: 10px; color: #cbd5e1; margin-top: 10px;">
            This is an automated communication from ${orgName}. Please do not reply directly to this email unless directed.<br>
            &copy; ${year} ${orgName}. All rights reserved.
          </div>

        </td>
      </tr>

    </table>
  </center>

</body>
</html>
  `.trim();
}

/**
 * Builds Student/Staff Account Credentials Email
 */
export function buildCredentialsEmail(options: {
  org: OrganizationBrandInfo;
  recipientName: string;
  email: string;
  password: string;
  userId?: string;
  loginUrl?: string;
  roleTitle?: string;
}): { subject: string; text: string; html: string } {
  const { org, recipientName, email, password, userId, loginUrl, roleTitle = 'Student' } = options;
  const orgName = org.name || 'Our Institution';
  const portalUrl = loginUrl || org.portalUrl || process.env.FRONTEND_URL || 'http://localhost:5173';

  const details: EmailDetailItem[] = [
    { label: 'Portal URL', value: portalUrl },
    { label: 'Username / Email', value: email, highlight: true },
    { label: 'Temporary Password', value: password, highlight: true }
  ];

  if (userId) {
    details.unshift({ label: 'Student / User ID', value: userId });
  }

  const subject = `Welcome to ${orgName} - Your ${roleTitle} Portal Credentials`;

  const text = `Dear ${recipientName},\n\nWelcome to ${orgName}! Your ${roleTitle.toLowerCase()} account has been successfully configured.\n\nLogin Details:\nPortal: ${portalUrl}\nEmail: ${email}\nPassword: ${password}${userId ? `\nUser ID: ${userId}` : ''}\n\nPlease sign in and change your password upon your first login.\n\nWarm regards,\n${orgName}`;

  const support = roleTitle === 'Student' ? org.studentSupport : null;
  const help = supportText(support);

  const html = renderBrandedEmailHtml({
    org,
    title: `Welcome to ${orgName}`,
    subtitle: `Your ${roleTitle.toLowerCase()} account has been created and is ready to use.`,
    recipientName,
    badgeText: `${roleTitle} Account Ready`,
    badgeType: 'success',
    contentHtml: `<p>We are delighted to welcome you. Your official portal credentials have been provisioned below. You can use these credentials to access your academic dashboard, track courses, view schedules, and manage fee installments.</p>`,
    details,
    actionButton: {
      label: 'Sign In to Your Account',
      url: portalUrl
    },
    secondaryNote: '<strong>Security Tip:</strong> For your protection, please do not share these credentials with anyone. We recommend changing your password after signing in for the first time.',
    support
  });

  return { subject, text: text + help, html };
}

/**
 * Builds Student Admission Confirmation Email
 */
export function buildAdmissionEmail(options: {
  org: OrganizationBrandInfo;
  recipientName: string;
  programName: string;
  admissionNo: string;
  sessionName?: string;
  loginUrl?: string;
}): { subject: string; text: string; html: string } {
  const { org, recipientName, programName, admissionNo, sessionName, loginUrl } = options;
  const orgName = org.name || 'Our Institution';
  const portalUrl = loginUrl || org.portalUrl || process.env.FRONTEND_URL || 'http://localhost:5173';

  const details: EmailDetailItem[] = [
    { label: 'Admission Number', value: admissionNo, highlight: true },
    { label: 'Enrolled Program', value: programName },
  ];

  if (sessionName) {
    details.push({ label: 'Academic Session', value: sessionName });
  }

  const subject = `Admission Confirmed - ${programName} | ${orgName}`;

  const text = `Dear ${recipientName},\n\nCongratulations! Your admission for ${programName} has been officially approved and confirmed.\n\nAdmission Number: ${admissionNo}\nProgram: ${programName}\n\nWarm regards,\n${orgName}`;

  const support = org.studentSupport;
  const help = supportText(support);

  const html = renderBrandedEmailHtml({
    org,
    title: 'Congratulations on Your Admission!',
    subtitle: `Your enrollment for ${programName} is officially confirmed.`,
    recipientName,
    badgeText: 'Admission Confirmed',
    badgeType: 'success',
    contentHtml: `<p>Congratulations! We are thrilled to inform you that your application and admission documents have been verified and approved.</p>`,
    details,
    actionButton: {
      label: 'Open Student Portal',
      url: portalUrl
    },
    secondaryNote: 'Keep this email for your records. Your Admission Number will be required for all future official correspondence, examinations, and fee payments.',
    support
  });

  return { subject, text: text + help, html };
}

/**
 * Builds Fee Payment Receipt Email
 */
export function buildFeeReceiptEmail(options: {
  org: OrganizationBrandInfo;
  recipientName: string;
  amount: string | number;
  receiptNo: string;
  paymentDate?: string;
  paymentMode?: string;
  balanceAmount?: string | number;
  currencyCode?: string;
}): { subject: string; text: string; html: string } {
  const cur = findCurrency(options.currencyCode);
  const { org, recipientName, amount, receiptNo, paymentDate = new Date().toLocaleDateString(), paymentMode = 'Online', balanceAmount } = options;
  const orgName = org.name || 'Our Institution';

  const formattedAmount = typeof amount === 'number' ? `${cur.symbol}${amount.toLocaleString(cur.locale)}` : (amount.toString().startsWith(cur.symbol.trim()) ? amount.toString() : `${cur.symbol}${amount}`);

  const details: EmailDetailItem[] = [
    { label: 'Receipt Number', value: receiptNo },
    { label: 'Amount Paid', value: formattedAmount, highlight: true },
    { label: 'Payment Date', value: paymentDate },
    { label: 'Payment Method', value: paymentMode },
  ];

  if (balanceAmount !== undefined && balanceAmount !== null) {
    const formattedBal = typeof balanceAmount === 'number' ? `${cur.symbol}${balanceAmount.toLocaleString(cur.locale)}` : `${cur.symbol}${balanceAmount}`;
    details.push({ label: 'Remaining Balance', value: formattedBal });
  }

  const subject = `Fee Payment Receipt #${receiptNo} - ${orgName}`;

  const text = `Dear ${recipientName},\n\nThank you! We have received your payment of ${formattedAmount} against Receipt #${receiptNo}.\n\nDate: ${paymentDate}\nMode: ${paymentMode}\n\nWarm regards,\n${orgName}`;

  const support = org.studentSupport;
  const help = supportText(support);

  const html = renderBrandedEmailHtml({
    org,
    title: 'Payment Received Successfully',
    subtitle: `Receipt #${receiptNo} has been generated for your recent transaction.`,
    recipientName,
    badgeText: 'Payment Receipt',
    badgeType: 'success',
    contentHtml: `<p>Thank you for your timely payment. Your transaction has been recorded in the financial ledger, and the summary of this installment is detailed below.</p>`,
    details,
    secondaryNote: 'This is an official computer-generated receipt. You can also view and download full PDF statements anytime from your student portal.',
    support
  });

  return { subject, text: text + help, html };
}

/**
 * Builds the welcome mail a student receives when first enrolled: programme, Terms & Conditions and support contacts.
 * Login details are not included; they go in the credentials mail that follows.
 */
export function buildWelcomeEmail(options: {
  org: OrganizationBrandInfo;
  recipientName: string;
  programName?: string;
  admissionNo?: string;
  loginUrl?: string;
}): { subject: string; text: string; html: string } {
  const { org, recipientName, programName, admissionNo } = options;
  const orgName = org.name || 'Our Institution';
  const support = org.studentSupport;
  const terms = (support?.terms || []).filter(t => t.title || t.body);

  const details: EmailDetailItem[] = [];
  if (programName) details.push({ label: 'Program', value: programName });
  if (admissionNo) details.push({ label: 'Admission Number', value: admissionNo });

  const message = `Thank you for enrolling with ${orgName}. We are delighted to have you with us.`;

  const subject = `Welcome to ${orgName}`;
  const termsText = terms.length
    ? `\n\nTerms & Conditions\n\n${terms.map((t, i) => `${i + 1}. ${t.title || ''}\n${t.body || ''}`).join('\n\n')}`
    : '';
  const detailsText = details.map(d => `${d.label}: ${d.value}`).join('\n');
  const text = `Dear ${recipientName},\n\n${message}\n\n${detailsText}${termsText}${supportText(support)}\n\nWarm regards,\n${orgName}`;

  const appendixHtml = terms.length ? `
    <div style="margin-top: 28px; padding-top: 20px; border-top: 1px solid #f1f5f9;">
      <div style="font-size: 15px; font-weight: 700; color: #0f172a; margin-bottom: 12px;">Terms &amp; Conditions</div>
      ${terms.map((t, i) => `
        <div style="margin-bottom: 14px; font-size: 13px; color: #475569; line-height: 1.6;">
          <strong style="color: #0f172a;">${i + 1}. ${escapeHtml(t.title || '')}</strong><br>
          ${escapeHtml(t.body || '').replace(/\n/g, '<br>')}
        </div>
      `).join('')}
    </div>
  ` : '';

  const html = renderBrandedEmailHtml({
    org,
    title: `Welcome to ${escapeHtml(orgName)}`,
    subtitle: programName ? `Your enrollment for ${escapeHtml(programName)} has been received.` : 'Your enrollment has been received.',
    recipientName,
    badgeText: 'Welcome',
    badgeType: 'success',
    contentHtml: `<p>${escapeHtml(message)}</p>`,
    details,
    appendixHtml,
    support
  });

  return { subject, text, html };
}
