import { describe, it, expect } from 'vitest';
import {
  INVITE_TOKEN_RE,
  createAppointmentSchema,
  inviteUrlFor,
  newInviteToken,
  type CreateAppointmentInput,
} from '../src/routes/appointments.js';
import {
  escapeHtml,
  formatAppointmentDate,
  isSmtpConfigured,
  renderAssessmentInvite,
  sendEmail,
} from '../src/lib/email.js';

const valid: CreateAppointmentInput = {
  patientName: 'Priya Nair',
  patientEmail: 'priya@example.com',
  scheduledFor: '2026-11-07T10:00:00.000Z',
  reason: 'Persistent cough for two weeks',
};

describe('createAppointmentSchema', () => {
  it('accepts a complete booking payload', () => {
    const result = createAppointmentSchema.safeParse(valid);
    expect(result.success).toBe(true);
    expect(result.success && result.data).toEqual(valid);
  });

  it('treats the reason as optional', () => {
    const { reason: _reason, ...withoutReason } = valid;
    expect(createAppointmentSchema.safeParse(withoutReason).success).toBe(true);
  });

  it('treats the doctor as optional — pre-0007 practices book without one', () => {
    expect(createAppointmentSchema.safeParse(valid).success).toBe(true);
    const withDoctor = { ...valid, doctorId: '9f1c0d5e-0000-4000-8000-000000000001' };
    expect(createAppointmentSchema.safeParse(withDoctor).success).toBe(true);
  });

  it('rejects a doctor id that is not a uuid', () => {
    for (const bad of ['not-a-uuid', '', '123']) {
      expect(createAppointmentSchema.safeParse({ ...valid, doctorId: bad }).success, bad).toBe(false);
    }
  });

  it('trims and lowercases the email so one patient is not booked twice differently', () => {
    const result = createAppointmentSchema.safeParse({ ...valid, patientEmail: '  Priya@EXAMPLE.com ' });
    expect(result.success && result.data.patientEmail).toBe('priya@example.com');
  });

  it('trims the patient name', () => {
    const result = createAppointmentSchema.safeParse({ ...valid, patientName: '  Priya Nair  ' });
    expect(result.success && result.data.patientName).toBe('Priya Nair');
  });

  it('rejects a malformed email', () => {
    for (const bad of ['nope', 'a@', '@b.com', 'a b@c.com']) {
      expect(createAppointmentSchema.safeParse({ ...valid, patientEmail: bad }).success, bad).toBe(false);
    }
  });

  it('rejects a timestamp that is not ISO-8601 with an offset', () => {
    // "2026-11-07 10:00" parses fine in JS but would be ambiguous on the wire.
    expect(createAppointmentSchema.safeParse({ ...valid, scheduledFor: '2026-11-07 10:00' }).success).toBe(false);
    expect(createAppointmentSchema.safeParse({ ...valid, scheduledFor: '' }).success).toBe(false);
  });

  it('rejects a missing or whitespace-only patient name', () => {
    expect(createAppointmentSchema.safeParse({ ...valid, patientName: '' }).success).toBe(false);
    expect(createAppointmentSchema.safeParse({ ...valid, patientName: '   ' }).success).toBe(false);
  });

  it('enforces the same length caps as the migration CHECK constraints', () => {
    expect(createAppointmentSchema.safeParse({ ...valid, patientName: 'x'.repeat(121) }).success).toBe(false);
    expect(createAppointmentSchema.safeParse({ ...valid, patientName: 'x'.repeat(120) }).success).toBe(true);
    expect(createAppointmentSchema.safeParse({ ...valid, reason: 'x'.repeat(501) }).success).toBe(false);
    expect(createAppointmentSchema.safeParse({ ...valid, reason: 'x'.repeat(500) }).success).toBe(true);
  });
});

describe('newInviteToken', () => {
  it('is 32 URL-safe characters, within the migration CHECK bounds', () => {
    const token = newInviteToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(INVITE_TOKEN_RE.test(token)).toBe(true);
  });

  it('is unique per appointment', () => {
    const tokens = new Set(Array.from({ length: 200 }, () => newInviteToken()));
    expect(tokens.size).toBe(200);
  });

  it('rejects anything that is not a well-formed token', () => {
    for (const bad of ['', 'short', 'x'.repeat(65), '../../etc/passwd', 'has spaces here!!']) {
      expect(INVITE_TOKEN_RE.test(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('inviteUrlFor', () => {
  it('builds the patient-facing link under /invite/', () => {
    const token = newInviteToken();
    expect(inviteUrlFor(token)).toMatch(/\/invite\/[A-Za-z0-9_-]{32}$/);
    expect(inviteUrlFor(token)).toContain(token);
  });
});

describe('renderAssessmentInvite', () => {
  const base = {
    to: 'priya@example.com',
    replyTo: 'doctor@sunriseclinic.com',
    patientName: 'Priya Nair',
    practiceName: 'Sunrise Clinic',
    doctorName: 'Dr. A. Sharma',
    scheduledFor: '2026-11-07T10:00:00.000Z',
    timeZone: 'Asia/Kolkata',
    url: 'https://app.example.com/invite/abc123',
  };

  it('addresses the patient and replies to the doctor, never from them', () => {
    const mail = renderAssessmentInvite(base);
    expect(mail.to).toBe('priya@example.com');
    // The envelope sender is applied by the transport (a no-reply address);
    // the doctor's address rides along as Reply-To so the patient can reply.
    expect(mail.replyTo).toBe('doctor@sunriseclinic.com');
    expect(mail.replyTo).not.toBe(mail.to);
  });

  it('names the practice in the subject', () => {
    expect(renderAssessmentInvite(base).subject).toBe('Your assessment link from Sunrise Clinic');
  });

  it('puts the link, the doctor and the visit time in the body', () => {
    const { text } = renderAssessmentInvite(base);
    expect(text).toContain(base.url);
    expect(text).toContain('Priya Nair');
    expect(text).toContain('Dr. A. Sharma');
    expect(text).toContain('Sunrise Clinic');
    // 10:00 UTC is 15:30 in Asia/Kolkata — times go out in the practice's zone.
    expect(text).toContain('15:30');
  });

  it('renders the link as a real anchor in the HTML part', () => {
    const { html } = renderAssessmentInvite(base);
    expect(html).toContain(`href="${base.url}"`);
    expect(html).toContain('Start your assessment');
  });

  it('states the 6-hour-after-visit deletion, so consent is visible up front', () => {
    const mail = renderAssessmentInvite(base);
    expect(mail.text).toContain('6 hours after your appointment');
    expect(mail.html).toContain('6 hours after your appointment');
  });

  it('escapes HTML in every user-supplied value', () => {
    const mail = renderAssessmentInvite({
      ...base,
      patientName: '<script>alert(1)</script>',
      practiceName: 'Clinic & <b>Sons</b>',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.html).toContain('Clinic &amp; &lt;b&gt;Sons&lt;/b&gt;');
    // The subject is plain text — keep it readable rather than escaped.
    expect(mail.subject).toBe('Your assessment link from Clinic & <b>Sons</b>');
  });

  it('falls back to UTC when the stored timezone is not a real zone', () => {
    const mail = renderAssessmentInvite({ ...base, timeZone: 'Mars/Olympus' });
    expect(mail.text).toContain('10:00');
  });
});

describe('escapeHtml', () => {
  it('escapes the five HTML metacharacters', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');
  });

  it('leaves ordinary text untouched', () => {
    expect(escapeHtml('Sunrise Clinic')).toBe('Sunrise Clinic');
  });
});

describe('formatAppointmentDate', () => {
  const iso = '2026-11-07T10:00:00.000Z';

  it('renders in the requested timezone', () => {
    expect(formatAppointmentDate(iso, 'Asia/Kolkata')).toContain('15:30');
    expect(formatAppointmentDate(iso, 'UTC')).toContain('10:00');
  });

  it('falls back to UTC rather than throwing on a bad zone', () => {
    expect(formatAppointmentDate(iso, 'Not/AZone')).toContain('10:00');
    expect(formatAppointmentDate(iso, '')).toContain('10:00');
  });
});

// The dev transport must never be exercised against a real relay during the
// suite — if SMTP is configured in this environment, skip instead of sending.
describe.skipIf(isSmtpConfigured())('sendEmail — dev transport', () => {
  it('does not claim delivery and hands back the exact rendered message', async () => {
    const mail = renderAssessmentInvite({
      to: 'priya@example.com',
      replyTo: 'doctor@sunriseclinic.com',
      patientName: 'Priya Nair',
      practiceName: 'Sunrise Clinic',
      doctorName: 'Dr. A. Sharma',
      scheduledFor: '2026-11-07T10:00:00.000Z',
      timeZone: 'Asia/Kolkata',
      url: 'https://app.example.com/invite/abc123',
    });

    const result = await sendEmail(mail);
    expect(result.delivered).toBe(false);
    expect(result.devPreview).toEqual(mail);
  });
});
