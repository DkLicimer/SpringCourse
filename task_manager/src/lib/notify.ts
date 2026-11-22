// src/lib/notify.ts
import prisma from "@/lib/prisma";
import { activeChats } from "@/lib/presence";
import {
  buildEmailLayout,
  escapeHtml,
  getAppUrl,
  sendEmail,
  type SendEmailResult,
} from "@/lib/mail";
import { sendVkMessage, type SendVkResult } from "@/lib/vk";

const PRESENCE_SUPPRESS_MS = 15_000;

export interface NotifyUserInput {
  userId: string;
  text: string;
  link?: string;
  emailSubject?: string;
  emailBadge?: string;
  emailHeading?: string;
  emailBodyHtml?: string;
  emailCtaText?: string;
  vkText?: string;
  taskIdForPresence?: string | null;
  dedupKey?: string;
  skipInApp?: boolean;
  awaitExternal?: boolean;
}

export interface NotifyUserResult {
  ok: boolean;
  suppressed?: boolean;
  duplicate?: boolean;
  inAppCreated: boolean;
  emailResult?: SendEmailResult;
  vkResult?: SendVkResult;
}

function sanitizeInternalLink(link?: string): string | undefined {
  if (!link) return undefined;
  const trimmed = link.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return undefined;
  return trimmed;
}

function extractTaskIdFromLink(link?: string): string | null {
  if (!link || !link.includes("taskId=")) return null;
  const query = link.split("?")[1];
  if (!query) return null;
  const params = new URLSearchParams(query);
  return params.get("taskId");
}

function isPrismaUniqueError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: string }).code === "P2002"
  );
}

function buildDefaultVkText(text: string, link?: string): string {
  const appUrl = getAppUrl();
  if (link) {
    return `📌 ${text}\n\n🔗 ${appUrl}${link}`;
  }
  return `📌 ${text}`;
}

export async function notifyUser(input: NotifyUserInput): Promise<NotifyUserResult> {
  const safeLink = sanitizeInternalLink(input.link);
  const taskId = input.taskIdForPresence ?? extractTaskIdFromLink(safeLink);

  // Подавляем уведомление, если сотрудник прямо сейчас открыл чат этой задачи
  if (taskId) {
    const presence = activeChats.get(input.userId);
    if (
      presence &&
      presence.taskId === taskId &&
      Date.now() - presence.lastActive < PRESENCE_SUPPRESS_MS
    ) {
      return {
        ok: true,
        suppressed: true,
        inAppCreated: false,
      };
    }
  }

  let inAppCreated = false;

  if (!input.skipInApp) {
    try {
      await prisma.notification.create({
        data: {
          userId: input.userId,
          text: input.text,
          link: safeLink,
          dedupKey: input.dedupKey,
        },
      });
      inAppCreated = true;
    } catch (err) {
      if (input.dedupKey && isPrismaUniqueError(err)) {
        return {
          ok: true,
          duplicate: true,
          inAppCreated: false,
        };
      }
      console.error("[notify] Ошибка сохранения уведомления в БД:", err);
    }
  }

  const user = await prisma.user.findUnique({
    where: { id: input.userId },
    select: {
      email: true,
      name: true,
      vkUserId: true,
      notifyEmail: true,
      notifyVk: true,
    },
  });

  if (!user) {
    return { ok: false, inAppCreated };
  }

  const appUrl = getAppUrl();

  const deliverExternal = async (): Promise<{
    emailResult?: SendEmailResult;
    vkResult?: SendVkResult;
  }> => {
    const tasks: Promise<void>[] = [];
    let emailResult: SendEmailResult | undefined;
    let vkResult: SendVkResult | undefined;

    if (user.notifyEmail && user.email) {
      const subject = input.emailSubject || "Новое уведомление | Task Manager";
      const bodyHtml =
        input.emailBodyHtml ||
        `<div style="background-color: #f1f5f9; border-left: 4px solid #2563eb; padding: 16px 20px; border-radius: 8px; margin-bottom: 12px;">
          <p style="font-size: 15px; line-height: 1.6; margin: 0; color: #334155;">${escapeHtml(input.text)}</p>
        </div>`;

      const html = buildEmailLayout({
        badge: input.emailBadge || "Корпоративный портал",
        heading: input.emailHeading || subject,
        greetingName: user.name,
        bodyHtml,
        ctaText: safeLink ? input.emailCtaText || "Открыть на портале" : undefined,
        ctaUrl: safeLink ? `${appUrl}${safeLink}` : undefined,
      });

      const plainText = safeLink
        ? `Здравствуйте, ${user.name}!\n\n${input.text}\n\nПерейти: ${appUrl}${safeLink}`
        : `Здравствуйте, ${user.name}!\n\n${input.text}`;

      tasks.push(
        sendEmail(user.email, subject, plainText, html).then((res) => {
          emailResult = res;
        })
      );
    }

    if (user.notifyVk && user.vkUserId) {
      const vkMessage = input.vkText || buildDefaultVkText(input.text, safeLink);
      tasks.push(
        sendVkMessage(user.vkUserId, vkMessage).then((res) => {
          vkResult = res;
        })
      );
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }

    return { emailResult, vkResult };
  };

  if (input.awaitExternal === false) {
    void deliverExternal().catch((err) => {
      console.error("[notify] Ошибка фоновой доставки уведомления:", err);
    });
    return { ok: true, inAppCreated };
  }

  const { emailResult, vkResult } = await deliverExternal();
  return {
    ok: true,
    inAppCreated,
    emailResult,
    vkResult,
  };
}