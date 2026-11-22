// src/server/actions/calendar.ts
"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { escapeHtml, getAppUrl } from "@/lib/mail";
import { notifyUser } from "@/lib/notify";

interface CreateEventInput {
  title: string;
  startTime: string; // ISO string with offset (+09:00)
  endTime: string;   // ISO string with offset (+09:00)
  type: "FREE" | "GC" | "BUSY";
  description?: string;
  participantIds?: string[];
}

interface UpdateEventInput extends CreateEventInput {
  id: string;
}

// Форматирование даты под часовой пояс Читы (UTC+9)
function formatChitaTime(date: Date): string {
  return date.toLocaleString("ru-RU", {
    timeZone: "Asia/Chita",
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function buildMeetingBodyHtml(params: {
  intro: string;
  title: string;
  formattedTime: string;
  description?: string | null;
}) {
  const safeIntro = escapeHtml(params.intro);
  const safeTitle = escapeHtml(params.title);
  const safeTime = escapeHtml(params.formattedTime);
  const safeDesc = params.description ? escapeHtml(params.description) : "";

  return `
    <p style="font-size: 14px; line-height: 1.6; margin-top: 0;">${safeIntro}</p>
    <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px;">
      <tr>
        <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; width: 140px;">Тема встречи:</td>
        <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: bold; color: #0f172a;">${safeTitle}</td>
      </tr>
      <tr>
        <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">Дата и время:</td>
        <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; font-weight: bold; color: #2563eb;">${safeTime} (Чита, UTC+9)</td>
      </tr>
      ${
        safeDesc
          ? `<tr>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">Повестка:</td>
              <td style="padding: 10px 0; border-bottom: 1px solid #f1f5f9; color: #334155;">${safeDesc}</td>
            </tr>`
          : ""
      }
    </table>
  `;
}

export async function createCalendarEvent(input: CreateEventInput) {
  const session = await getServerSession(authOptions);
  if (!session) {
    throw new Error("Вы не авторизованы");
  }

  const { title, startTime, endTime, type, description, participantIds } = input;

  if (!title || !startTime || !endTime) {
    throw new Error("Укажите тему встречи и выберите интервал времени");
  }

  const start = new Date(startTime);
  const end = new Date(endTime);

  if (start >= end) {
    throw new Error("Время окончания должно быть позже времени начала");
  }

  const isAdmin = session.user.role === "ADMIN";

  if ((type === "BUSY" || type === "GC") && !isAdmin) {
    throw new Error("Только руководитель может блокировать интервалы времени или устанавливать часы Главного корпуса");
  }

  // Проверка пересечений: только для сотрудников, чтобы они не занимали заблокированное время директора
  if (!isAdmin) {
    const overlappingEvent = await prisma.calendarEvent.findFirst({
      where: {
        startTime: { lt: end },
        endTime: { gt: start },
        OR: [
          { type: "BUSY" },
          { type: "GC" },
          { bookedBy: { role: "EMPLOYEE" } },
        ],
      },
    });

    if (overlappingEvent) {
      throw new Error(
        "Этот интервал времени уже занят другой встречей или заблокирован руководителем"
      );
    }
  }

  const cleanTitle = title.trim();
  const cleanDescription = description ? description.trim() : null;
  const uniqueParticipantIds = Array.from(new Set(participantIds || []));

  const event = await prisma.calendarEvent.create({
    data: {
      title: cleanTitle,
      startTime: start,
      endTime: end,
      type,
      description: cleanDescription,
      bookedById: session.user.id,
      participants:
        uniqueParticipantIds.length > 0
          ? { connect: uniqueParticipantIds.map((id) => ({ id })) }
          : undefined,
    },
  });

  const chitaFormattedTime = formatChitaTime(start);
  const appUrl = getAppUrl();

  if (!isAdmin && (type === "FREE" || type === "GC")) {
    try {
      const admins = await prisma.user.findMany({
        where: { role: "ADMIN" },
        select: { id: true },
      });

      const msg = `Сотрудник ${session.user.name} записался на встречу «${cleanTitle}» на ${chitaFormattedTime} (Чита).`;
      for (const admin of admins) {
        if (admin.id === session.user.id) continue;
        await notifyUser({
          userId: admin.id,
          text: msg,
          link: "/app/calendar",
          emailSubject: `Запись на встречу: ${cleanTitle} | Календарь`,
          emailBadge: "Календарь",
          emailCtaText: "Открыть в Календаре",
          vkText: `📅 ${msg}\n\n🔗 ${appUrl}/app/calendar`,
          awaitExternal: false,
        });
      }
    } catch (err) {
      console.error("Не удалось отправить уведомление администраторам о встрече:", err);
    }
  }

  if (uniqueParticipantIds.length > 0) {
    try {
      for (const userId of uniqueParticipantIds) {
        if (userId === session.user.id) continue;

        const msg = `Приглашение на совещание «${cleanTitle}» на ${chitaFormattedTime} (Чита).`;
        await notifyUser({
          userId,
          text: msg,
          link: "/app/calendar",
          emailSubject: `Приглашение на встречу: ${cleanTitle} | Чита`,
          emailBadge: "Календарь встреч",
          emailHeading: "Приглашение на встречу",
          emailBodyHtml: buildMeetingBodyHtml({
            intro: "Вас пригласили принять участие в совещании:",
            title: cleanTitle,
            formattedTime: chitaFormattedTime,
            description: cleanDescription,
          }),
          emailCtaText: "Открыть в Календаре",
          vkText: `📅 Приглашение на встречу\nТема: ${cleanTitle}\nВремя: ${chitaFormattedTime} (Чита)${
            cleanDescription ? `\nПовестка: ${cleanDescription}` : ""
          }\n\n🔗 ${appUrl}/app/calendar`,
          awaitExternal: false,
        });
      }
    } catch (err) {
      console.error("Не удалось разослать уведомления приглашенным участникам встречи:", err);
    }
  }

  revalidatePath("/app/calendar");
  return event;
}

export async function updateCalendarEvent(input: UpdateEventInput) {
  const session = await getServerSession(authOptions);
  if (!session) {
    throw new Error("Вы не авторизованы");
  }

  const { id, title, startTime, endTime, type, description, participantIds } = input;

  if (!id || !title || !startTime || !endTime) {
    throw new Error("Заполните обязательные поля встречи");
  }

  const start = new Date(startTime);
  const end = new Date(endTime);

  if (start >= end) {
    throw new Error("Время окончания должно быть позже времени начала");
  }

  const event = await prisma.calendarEvent.findUnique({
    where: { id },
    include: {
      participants: { select: { id: true } },
    },
  });

  if (!event) {
    throw new Error("Событие не найдено");
  }

  const isAdmin = session.user.role === "ADMIN";
  const isOwner = event.bookedById === session.user.id;

  if (!isAdmin && !isOwner) {
    throw new Error("У вас нет прав для изменения этой встречи");
  }

  if ((type === "BUSY" || type === "GC") && !isAdmin) {
    throw new Error("Только руководитель может блокировать интервалы времени или устанавливать часы Главного корпуса");
  }

  if (!isAdmin) {
    const overlappingEvent = await prisma.calendarEvent.findFirst({
      where: {
        id: { not: id },
        startTime: { lt: end },
        endTime: { gt: start },
        OR: [
          { type: "BUSY" },
          { type: "GC" },
          { bookedBy: { role: "EMPLOYEE" } },
        ],
      },
    });

    if (overlappingEvent) {
      throw new Error(
        "Этот интервал времени пересекается с другой встречей или заблокированным временем"
      );
    }
  }

  const cleanTitle = title.trim();
  const cleanDescription = description ? description.trim() : null;
  const nextParticipantIds = participantIds
    ? Array.from(new Set(participantIds))
    : event.participants.map((p) => p.id);

  const updatedEvent = await prisma.calendarEvent.update({
    where: { id },
    data: {
      title: cleanTitle,
      startTime: start,
      endTime: end,
      type,
      description: cleanDescription,
      participants: participantIds
        ? { set: nextParticipantIds.map((userId) => ({ id: userId })) }
        : undefined,
    },
  });

  if (type !== "BUSY") {
    try {
      const chitaFormattedTime = formatChitaTime(start);
      const appUrl = getAppUrl();
      const recipients = new Set<string>([event.bookedById, ...nextParticipantIds]);
      recipients.delete(session.user.id);

      const msg = `Встреча «${cleanTitle}» обновлена: ${chitaFormattedTime} (Чита).`;
      for (const userId of recipients) {
        await notifyUser({
          userId,
          text: msg,
          link: "/app/calendar",
          emailSubject: `Изменена встреча: ${cleanTitle} | Чита`,
          emailBadge: "Календарь встреч",
          emailHeading: "Обновление параметров встречи",
          emailBodyHtml: buildMeetingBodyHtml({
            intro: "Время или детали встречи были обновлены:",
            title: cleanTitle,
            formattedTime: chitaFormattedTime,
            description: cleanDescription,
          }),
          emailCtaText: "Открыть в Календаре",
          vkText: `📅 Встреча обновлена\nТема: ${cleanTitle}\nНовое время: ${chitaFormattedTime} (Чита)\n\n🔗 ${appUrl}/app/calendar`,
          awaitExternal: false,
        });
      }
    } catch (err) {
      console.error("Ошибка уведомления участников об изменении встречи:", err);
    }
  }

  revalidatePath("/app/calendar");
  return updatedEvent;
}

export async function deleteCalendarEvent(eventId: string) {
  const session = await getServerSession(authOptions);
  if (!session) {
    throw new Error("Вы не авторизованы");
  }

  const event = await prisma.calendarEvent.findUnique({
    where: { id: eventId },
    include: {
      participants: { select: { id: true } },
    },
  });

  if (!event) {
    throw new Error("Событие не найдено");
  }

  const isAdmin = session.user.role === "ADMIN";
  const isOwner = event.bookedById === session.user.id;

  if (!isOwner && !isAdmin) {
    throw new Error("У вас нет прав для отмены этой встречи");
  }

  await prisma.calendarEvent.delete({
    where: { id: eventId },
  });

  if (event.type !== "BUSY") {
    try {
      const chitaFormattedTime = formatChitaTime(event.startTime);
      const appUrl = getAppUrl();
      const recipients = new Set<string>([
        event.bookedById,
        ...event.participants.map((p) => p.id),
      ]);
      recipients.delete(session.user.id);

      const msg = `Встреча «${event.title}» (${chitaFormattedTime}, Чита) отменена (${session.user.name}).`;
      for (const userId of recipients) {
        await notifyUser({
          userId,
          text: msg,
          link: "/app/calendar",
          emailSubject: `Встреча отменена: ${event.title} | Чита`,
          emailBadge: "Календарь встреч",
          emailCtaText: "Открыть Календарь",
          vkText: `❌ ${msg}\n\n🔗 ${appUrl}/app/calendar`,
          awaitExternal: false,
        });
      }
    } catch (err) {
      console.error("Ошибка уведомления участников об отмене встречи:", err);
    }
  }

  revalidatePath("/app/calendar");
}