// Sends the reports (to the Slack channel's own email address) and alerts.
// With RESEND_API_KEY set everything goes through Resend, over ordinary HTTPS;
// otherwise through Gmail with an App Password, which hosts like Railway and
// some VPNs block. With neither it logs and reports "not sent".

import nodemailer from "nodemailer";

interface MailerConfig {
  user: string;
  pass: string;
  from: string;
}

function config(): MailerConfig | null {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) return null;
  return { user, pass, from: process.env.GMAIL_FROM || user };
}

export interface SendResult {
  sent: boolean;
  reason?: string;
  messageId?: string;
}

export interface MailAttachment {
  filename: string;
  content: string;
  contentType?: string;
}

export async function sendMail(
  to: string,
  subject: string,
  html: string,
  attachments: MailAttachment[] = [],
): Promise<SendResult> {
  if (process.env.RESEND_API_KEY) return sendWithResend(process.env.RESEND_API_KEY, to, subject, html, attachments);

  const cfg = config();
  if (!cfg) {
    console.warn("[mailer] neither RESEND_API_KEY nor GMAIL_USER / GMAIL_APP_PASSWORD set — not sent.");
    return { sent: false, reason: "smtp-not-configured" };
  }

  const transport = nodemailer.createTransport({
    service: "gmail",
    auth: { user: cfg.user, pass: cfg.pass },
  });

  const info = await transport.sendMail({
    from: cfg.from,
    to,
    subject,
    html,
    ...(attachments.length ? { attachments } : {}),
  });

  return { sent: true, messageId: info.messageId };
}

/** Throws on a refusal, with Resend's own reason, as the Gmail path does. */
async function sendWithResend(
  key: string,
  to: string,
  subject: string,
  html: string,
  attachments: MailAttachment[],
): Promise<SendResult> {
  const from = process.env.RESEND_FROM || process.env.GMAIL_FROM || process.env.GMAIL_USER;
  if (!from) return { sent: false, reason: "RESEND_FROM is not set" };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to: to.split(",").map((a) => a.trim()).filter(Boolean),
      subject,
      html,
      ...(attachments.length
        ? {
            attachments: attachments.map((a) => ({
              filename: a.filename,
              content: Buffer.from(a.content, "utf8").toString("base64"),
              content_type: a.contentType,
            })),
          }
        : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok || !body.id) throw new Error(`Resend refused it (${res.status}): ${body.message ?? "no reason given"}`);
  return { sent: true, messageId: body.id };
}
