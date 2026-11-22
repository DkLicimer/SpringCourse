// src/server/actions/protocols.ts
"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { formatChitaDate, parseChitaEndOfDay } from "@/lib/date";
import { escapeHtml, getAppUrl } from "@/lib/mail";
import { notifyUser } from "@/lib/notify";

export async function generateProtocolNumber(): Promise<string> {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const prefix = `ПР-${year}/${month}-`;

  const countThisMonth = await prisma.meetingProtocol.count({
    where: {
      protocolNumber: { startsWith: prefix },
    },
  });

  const nextIndex = String(countThisMonth + 1).padStart(3, "0");
  return `${prefix}${nextIndex}`;
}

export interface ProtocolDraftTask {
  title: string;
  description?: string;
  deadline?: string;
  goalId: string;
  assigneeIds: string[];
  isPriority?: boolean;
  intermediateControl?: boolean;
}

export interface SaveProtocolInput {
  calendarEventId?: string;
  title: string;
  meetingDate?: string;
  startTime?: string;
  endTime?: string;
  location?: string;
  secretaryId?: string;
  agenda?: string;
  discussionText?: string;
  decisionsText?: string;
  attendeeIds: string[];
  tasksToCreate?: ProtocolDraftTask[];
  status?: "DRAFT" | "SIGNED";
}

export async function saveMeetingProtocol(input: SaveProtocolInput) {
  const session = await getServerSession(authOptions);
  if (!session) {
    throw new Error("Вы не авторизованы");
  }

  const {
    calendarEventId,
    title,
    meetingDate,
    startTime,
    endTime,
    location = "Онлайн-аудиокомната",
    secretaryId,
    agenda,
    discussionText,
    decisionsText,
    attendeeIds,
    tasksToCreate = [],
    status = "SIGNED",
  } = input;

  if (!title || !title.trim()) {
    throw new Error("Укажите тему совещания");
  }

  const protocolNumber = await generateProtocolNumber();
  const mDate = meetingDate ? new Date(meetingDate) : new Date();
  const sTime = startTime ? new Date(startTime) : new Date();
  const eTime = endTime ? new Date(endTime) : new Date();
  const cleanTitle = title.trim();

  const createdProtocol = await prisma.$transaction(async (tx) => {
    const protocol = await tx.meetingProtocol.create({
      data: {
        protocolNumber,
        title: cleanTitle,
        meetingDate: mDate,
        startTime: sTime,
        endTime: eTime,
        location,
        calendarEventId: calendarEventId || null,
        chairmanId: session.user.id,
        secretaryId: secretaryId || null,
        agenda: agenda ? agenda.trim() : null,
        discussionText: discussionText ? discussionText.trim() : null,
        decisionsText: decisionsText ? decisionsText.trim() : null,
        status,
        attendees:
          attendeeIds && attendeeIds.length > 0
            ? { connect: attendeeIds.map((id) => ({ id })) }
            : undefined,
      },
    });

    for (const draft of tasksToCreate) {
      if (!draft.title || !draft.goalId || !draft.assigneeIds || draft.assigneeIds.length === 0) {
        continue;
      }

      const taskDeadline = draft.deadline
        ? parseChitaEndOfDay(draft.deadline)
        : parseChitaEndOfDay(new Date(Date.now() + 24 * 60 * 60 * 1000));

      const newTask = await tx.task.create({
        data: {
          title: draft.title.trim(),
          description: draft.description
            ? draft.description.trim()
            : `Поручение по итогам совещания № ${protocolNumber}`,
          deadline: taskDeadline,
          isPriority: draft.isPriority || false,
          intermediateControl: draft.intermediateControl || false,
          assignmentType: draft.assigneeIds.length > 1 ? "SIMULTANEOUS" : "INDIVIDUAL",
          goalId: draft.goalId,
          createdById: session.user.id,
          protocolId: protocol.id,
        },
      });

      const assignmentsData = draft.assigneeIds.map((userId) => ({
        taskId: newTask.id,
        userId,
        statusId: "status-todo",
        sequenceOrder: 0,
        isBlocked: false,
      }));

      await tx.taskAssignment.createMany({
        data: assignmentsData,
      });
    }

    return protocol;
  });

  try {
    const appUrl = getAppUrl();
    const notifyUserIds = Array.from(
      new Set([...attendeeIds, ...tasksToCreate.flatMap((t) => t.assigneeIds)])
    );

    const messageText = `Опубликован утвержденный протокол совещания № ${protocolNumber}: «${cleanTitle}».`;

    for (const uId of notifyUserIds) {
      if (uId !== session.user.id) {
        await notifyUser({
          userId: uId,
          text: messageText,
          link: `/app/protocols/${createdProtocol.id}`,
          emailSubject: `Протокол совещания ${protocolNumber}: «${cleanTitle}»`,
          emailBadge: "Протоколы совещаний",
          emailCtaText: "Открыть протокол на портале",
          vkText: `📄 ${messageText}\n\n🔗 ${appUrl}/app/protocols/${createdProtocol.id}`,
          awaitExternal: false,
        });
      }
    }
  } catch (err) {
    console.error("Ошибка рассылки уведомлений протокола:", err);
  }

  revalidatePath("/app/protocols");
  revalidatePath("/app/tasks");
  return createdProtocol;
}

export async function deleteMeetingProtocol(id: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только руководитель может удалять протоколы");
  }

  await prisma.meetingProtocol.delete({
    where: { id },
  });

  revalidatePath("/app/protocols");
}

export async function sendProtocolEmailBlast(protocolId: string) {
  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  const protocol = await prisma.meetingProtocol.findUnique({
    where: { id: protocolId },
    include: {
      chairman: true,
      secretary: true,
      attendees: {
        select: { id: true, name: true, email: true },
      },
      tasks: {
        include: {
          assignments: {
            include: { user: true },
          },
        },
      },
    },
  });

  if (!protocol) throw new Error("Протокол не найден");
  if (protocol.attendees.length === 0) {
    throw new Error("В протоколе не указаны участники для рассылки");
  }

  const appUrl = getAppUrl();
  const formattedDate = formatChitaDate(protocol.meetingDate);
  const safeNumber = escapeHtml(protocol.protocolNumber);
  const safeTitle = escapeHtml(protocol.title);
  const safeDate = escapeHtml(formattedDate);
  const safeDecisions = escapeHtml(protocol.decisionsText || "Не указаны");

  const bodyHtml = `
    <p style="font-size: 14px; font-weight: bold; margin-top: 0; color: #0f172a;">Протокол совещания ${safeNumber}</p>
    <p style="font-size: 14px; margin: 4px 0;"><strong>Тема:</strong> ${safeTitle}</p>
    <p style="font-size: 13px; color: #64748b; margin: 4px 0 16px 0;">Дата проведения: ${safeDate}</p>
    <div style="margin: 16px 0; padding: 15px; background-color: #f8fafc; border-left: 4px solid #3b82f6; border-radius: 6px;">
      <h4 style="margin: 0 0 8px 0; color: #0f172a; font-size: 14px;">Решения / Постановили:</h4>
      <p style="font-size: 13px; margin: 0; line-height: 1.5; white-space: pre-line; color: #334155;">${safeDecisions}</p>
    </div>
  `;

  const vkText = `📄 Протокол совещания ${protocol.protocolNumber}\nТема: «${protocol.title}»\nДата: ${formattedDate}\n\n🔗 ${appUrl}/app/protocols/${protocol.id}`;

  let deliveredCount = 0;
  let failedCount = 0;

  for (const attendee of protocol.attendees) {
    const res = await notifyUser({
      userId: attendee.id,
      text: `Протокол совещания ${protocol.protocolNumber}: «${protocol.title}»`,
      link: `/app/protocols/${protocol.id}`,
      skipInApp: true,
      emailSubject: `Протокол совещания ${protocol.protocolNumber} | «${protocol.title}»`,
      emailBadge: "Протоколы совещаний",
      emailBodyHtml: bodyHtml,
      emailCtaText: "Открыть полный протокол на портале",
      vkText,
      awaitExternal: true,
    });

    if (res.emailResult?.ok || res.vkResult?.ok) {
      deliveredCount++;
    } else if (
      (res.emailResult && !res.emailResult.skipped && !res.emailResult.ok) ||
      (res.vkResult && !res.vkResult.skipped && !res.vkResult.ok)
    ) {
      failedCount++;
    }
  }

  if (deliveredCount === 0 && failedCount > 0) {
    throw new Error("Не удалось доставить рассылку ни одному участнику. Проверьте настройки SMTP и VK в .env.");
  }

  return { success: true, deliveredCount, failedCount };
}