// src/lib/mail.ts
import nodemailer from "nodemailer";

export interface SendEmailResult {
  ok: boolean;
  skipped?: boolean;
  messageId?: string;
  error?: string;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getAppUrl(): string {
  const raw = process.env.NEXTAUTH_URL || "https://ddm-team.ru";
  return raw.replace(/\/+$/, "");
}

export function isEmailConfigured(): boolean {
  return Boolean(
    process.env.SMTP_HOST?.trim() &&
      process.env.SMTP_USER?.trim() &&
      process.env.SMTP_PASS?.trim()
  );
}

type MailTransporter = ReturnType<typeof nodemailer.createTransport>;

let cachedKey = "";
let cachedTransporter: MailTransporter | null = null;

function getTransporter(): MailTransporter {
  const host = process.env.SMTP_HOST?.trim() || "connect.smtp.bz";
  const port = parseInt(process.env.SMTP_PORT || "465", 10);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === "true"
    : port === 465;
  const user = process.env.SMTP_USER?.trim() || "";
  const pass = process.env.SMTP_PASS?.trim() || "";

  const key = `${host}|${port}|${secure}|${user}|${pass}`;
  if (!cachedTransporter || cachedKey !== key) {
    cachedTransporter = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: { user, pass },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 30_000,
    });
    cachedKey = key;
  }

  return cachedTransporter;
}

export interface EmailLayoutOptions {
  badge?: string;
  heading: string;
  greetingName?: string;
  bodyHtml: string;
  ctaText?: string;
  ctaUrl?: string;
}

export function buildEmailLayout(options: EmailLayoutOptions): string {
  const appUrl = getAppUrl();
  const safeHeading = escapeHtml(options.heading);
  const safeBadge = escapeHtml(options.badge || "Корпоративный портал");
  const safeGreeting = options.greetingName
    ? `Здравствуйте, ${escapeHtml(options.greetingName)}!`
    : "Здравствуйте!";
  const safeCtaUrl = options.ctaUrl
    ? escapeHtml(
        options.ctaUrl.startsWith("http")
          ? options.ctaUrl
          : `${appUrl}${options.ctaUrl.startsWith("/") ? "" : "/"}${options.ctaUrl}`
      )
    : "";
  const safeCtaText = options.ctaText ? escapeHtml(options.ctaText) : "";

  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeHeading}</title>
</head>
<body style="margin: 0; padding: 0; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; background-color: #f8fafc; color: #1e293b;">
  <table width="100%" border="0" cellspacing="0" cellpadding="0" style="background-color: #f8fafc; padding: 28px 10px;">
    <tr>
      <td align="center">
        <table width="100%" border="0" cellspacing="0" cellpadding="0" style="max-width: 600px; background-color: #ffffff; border-radius: 16px; border: 1px solid #e2e8f0; overflow: hidden; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.05);">
          <tr>
            <td style="background-color: #0f172a; padding: 20px 28px; text-align: left;">
              <span style="color: #60a5fa; font-weight: 800; font-size: 17px; letter-spacing: 0.8px;">TASK MANAGER</span>
              <span style="color: #94a3b8; font-size: 12px; margin-left: 8px;">| ${safeBadge}</span>
            </td>
          </tr>
          <tr>
            <td style="padding: 28px;">
              <h2 style="color: #0f172a; font-size: 19px; font-weight: 700; margin-top: 0; margin-bottom: 14px;">${safeGreeting}</h2>
              ${options.bodyHtml}
              ${
                safeCtaUrl && safeCtaText
                  ? `<table border="0" cellspacing="0" cellpadding="0" style="margin-top: 24px; margin-bottom: 6px;">
                      <tr>
                        <td align="center" style="border-radius: 10px; background-color: #2563eb;">
                          <a href="${safeCtaUrl}" target="_blank" style="font-size: 14px; font-weight: bold; color: #ffffff; text-decoration: none; padding: 12px 26px; display: inline-block;">${safeCtaText}</a>
                        </td>
                      </tr>
                    </table>`
                  : ""
              }
            </td>
          </tr>
          <tr>
            <td style="background-color: #f8fafc; padding: 18px 28px; border-top: 1px solid #e2e8f0; text-align: center;">
              <p style="font-size: 12px; color: #64748b; margin: 0; line-height: 1.5;">
                Это автоматическое уведомление от системы <strong>ddm-team.ru</strong>. Отвечать на него не нужно.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function sendEmail(
  to: string,
  subject: string,
  text: string,
  html?: string,
  attachments?: EmailAttachment[]
): Promise<SendEmailResult> {
  const recipient = to?.trim();
  if (!recipient) {
    return { ok: false, skipped: true, error: "Не указан адрес получателя" };
  }

  if (!isEmailConfigured()) {
    console.warn(`[mail] SMTP не настроен (отсутствует SMTP_HOST/SMTP_USER/SMTP_PASS). Письмо на ${recipient} пропущено.`);
    return { ok: false, skipped: true, error: "SMTP не настроен в .env" };
  }

  try {
    const user = process.env.SMTP_USER!.trim();
    const rawFrom = process.env.SMTP_FROM?.trim();
    const fromAddress = rawFrom
      ? rawFrom.includes("<")
        ? rawFrom
        : `"Task Manager" <${rawFrom}>`
      : `"Task Manager" <${user}>`;

    const transporter = getTransporter();
    const info = await transporter.sendMail({
      from: fromAddress,
      to: recipient,
      subject,
      text,
      html: html || escapeHtml(text).replace(/\n/g, "<br>"),
      attachments: attachments?.map((a) => ({
        filename: a.filename,
        content: a.content,
        contentType: a.contentType,
      })),
      headers: {
        "X-Entity-Ref-Type": "transactional",
        "X-Auto-Response-Suppress": "OOF, AutoReply",
      },
    });

    console.log(`[mail] Отправлено на ${recipient} (id: ${info.messageId || "ok"})`);
    return { ok: true, messageId: info.messageId };
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : String(err || "Неизвестная ошибка SMTP");
    console.error(`[mail] Ошибка отправки на ${recipient}:`, errorMessage);
    return { ok: false, error: errorMessage };
  }
}