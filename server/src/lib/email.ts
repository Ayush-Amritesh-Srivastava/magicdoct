import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { logger } from './logger.js';

/**
 * Outbound email for appointment assessment invites.
 *
 * Transport is chosen by configuration, never by the caller:
 *   * SMTP_HOST/USER/PASS set  → a real relay sends it.
 *   * unset                    → the dev transport logs it and hands back
 *                                the rendered message so the UI can show
 *                                exactly what would have gone out.
 *
 * The envelope sender is always the configured no-reply address. The
 * doctor's address goes in Reply-To instead: an arbitrary From would fail
 * SPF/DKIM alignment and be rejected or spam-filed by Gmail/Outlook.
 */

export interface OutboundEmail {
  to: string;
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

export interface SendResult {
  /** True only when a real SMTP relay accepted the message. */
  delivered: boolean;
  /** Populated by the dev transport; always null when SMTP is configured. */
  devPreview: OutboundEmail | null;
}

export function isSmtpConfigured(): boolean {
  return config.email.smtp.configured;
}

/** Minimal HTML escaping — every interpolated value is user-supplied. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Formatted visit time in the practice's own timezone, UTC as fallback. */
export function formatAppointmentDate(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  const tryFormat = (tz: string) =>
    new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }).format(date);
  try {
    return tryFormat(timeZone && timeZone.trim() ? timeZone : 'UTC');
  } catch {
    return tryFormat('UTC');
  }
}

export interface InviteEmailInput {
  to: string;
  /** The practice owner's address — becomes Reply-To. */
  replyTo: string;
  patientName: string;
  practiceName: string;
  doctorName: string;
  /** ISO timestamp of the visit. */
  scheduledFor: string;
  /** Practice timezone, used to render the visit time. */
  timeZone?: string;
  /** Absolute assessment link. */
  url: string;
}

interface RenderedInvite {
  to: string;
  replyTo: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * Renders the invite email. Pure: no I/O, so it is directly testable and
 * the dev transport can return it verbatim.
 */
export function renderAssessmentInvite(input: InviteEmailInput): RenderedInvite {
  const when = formatAppointmentDate(input.scheduledFor, input.timeZone);
  const subject = `Your assessment link from ${input.practiceName}`;

  const text = [
    `Hi ${input.patientName},`,
    '',
    `${input.practiceName} has booked you in with ${input.doctorName} on ${when}.`,
    '',
    'Before you come in, please complete a short assessment so your doctor already has it:',
    '',
    input.url,
    '',
    'It takes about 5 minutes and works on a phone. Your answers are automatically',
    'removed 6 hours after your appointment, so nothing is kept on file afterwards.',
    '',
    'If you were not expecting this message, you can safely ignore it.',
    '',
    `— ${input.practiceName}`,
  ].join('\n');

  const html = `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
      <tr>
        <td style="padding:28px 32px;">
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;">Hi ${escapeHtml(input.patientName)},</p>
          <p style="margin:0 0 16px;font-size:16px;line-height:1.6;">
            <strong>${escapeHtml(input.practiceName)}</strong> has booked you in with
            <strong>${escapeHtml(input.doctorName)}</strong> on ${escapeHtml(when)}.
          </p>
          <p style="margin:0 0 20px;font-size:16px;line-height:1.6;">
            Before you come in, please complete a short assessment so your doctor already has it:
          </p>
          <p style="margin:0 0 24px;">
            <a href="${escapeHtml(input.url)}"
               style="display:inline-block;background:#2761b4;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:15px;">
              Start your assessment
            </a>
          </p>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#4b5563;">
            It takes about 5 minutes and works on a phone. Your answers are automatically removed
            6 hours after your appointment, so nothing is kept on file afterwards.
          </p>
          <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#4b5563;">
            If the button does not work, paste this link into your browser:<br />
            <span style="word-break:break-all;color:#2761b4;">${escapeHtml(input.url)}</span>
          </p>
          <p style="margin:0;font-size:14px;line-height:1.6;color:#4b5563;">
            If you were not expecting this message, you can safely ignore it.
          </p>
          <p style="margin:20px 0 0;font-size:14px;color:#6b7280;">— ${escapeHtml(input.practiceName)}</p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { to: input.to, replyTo: input.replyTo, subject, text, html };
}

/**
 * Sends (or, in dev, simulates) an invite email.
 * Never throws: failures are logged and reported as `delivered: false`.
 */
export async function sendEmail(mail: OutboundEmail): Promise<SendResult> {
  if (!isSmtpConfigured()) {
    logger.info('email_dev_skipped', { to: mail.to, subject: mail.subject });
    return { delivered: false, devPreview: mail };
  }

  const { host, port, secure, user, pass } = config.email.smtp;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    // Generous but bounded: an invite is not worth hanging a request on.
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
  });

  try {
    await transport.sendMail({
      from: `${config.email.fromName} <${config.email.from}>`,
      to: mail.to,
      ...(mail.replyTo ? { replyTo: mail.replyTo } : {}),
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
    logger.info('email_sent', { to: mail.to, subject: mail.subject });
    return { delivered: true, devPreview: null };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    // Never surface the relay's reason to the client — it can contain
    // credentials or internal hostnames.
    logger.error('email_send_failed', { to: mail.to, reason });
    return { delivered: false, devPreview: null };
  }
}
