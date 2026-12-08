// src/server/actions/archive.ts
"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import {
  formatChitaDate,
  getChitaStartOfDay,
  getTodayChitaDateStr,
  parseChitaEndOfDay,
} from "@/lib/date";
import { Prisma } from "@prisma/client";

export interface DeleteYearArchiveInput {
  year: number;
  confirmationPhrase: string; // "УДАЛИТЬ [ГОД]"
}

export interface YearArchivePreview {
  year: number;
  hasConfirmedExport: boolean;
  latestExport: {
    fileName: string | null;
    checksumSha256: string | null;
    sizeBytes: number | null;
    remoteUploaded: boolean;
    createdAt: string;
  } | null;
  toDelete: {
    completedTasksCount: number;
    dailyReportsCount: number;
    protocolsCount: number;
    calendarEventsCount: number;
    generalMessagesCount: number;
    notificationsCount: number;
  };
  toKeep: {
    unfinishedTasksCount: number;
    recurringTasksCount: number;
    perspectiveTasksCount: number;
  };
}

function getChitaYearBounds(year: number) {
  return {
    startDate: getChitaStartOfDay(`${year}-01-01`),
    endDate: parseChitaEndOfDay(`${year}-12-31`),
  };
}

async function getDeletableTaskIdsForYear(
  tx: Prisma.TransactionClient | typeof prisma,
  startDate: Date,
  endDate: Date
): Promise<{
  deletableIds: string[];
  unfinishedCount: number;
  recurringCount: number;
  perspectiveCount: number;
}> {
  const candidateTasks = await tx.task.findMany({
    where: {
      OR: [
        { createdAt: { gte: startDate, lte: endDate } },
        { assignments: { some: { completedAt: { gte: startDate, lte: endDate } } } },
      ],
    },
    select: {
      id: true,
      isRecurring: true,
      isPerspective: true,
      assignments: {
        select: { statusId: true },
      },
    },
  });

  const deletableIds: string[] = [];
  let unfinishedCount = 0;
  let recurringCount = 0;
  let perspectiveCount = 0;

  for (const t of candidateTasks) {
    if (t.isRecurring) {
      recurringCount++;
      continue;
    }
    if (t.isPerspective) {
      perspectiveCount++;
      continue;
    }

    const isAllDone =
      t.assignments.length > 0 && t.assignments.every((a) => a.statusId === "status-done");

    if (isAllDone) {
      deletableIds.push(t.id);
    } else {
      unfinishedCount++;
    }
  }

  return { deletableIds, unfinishedCount, recurringCount, perspectiveCount };
}

export async function getYearArchivePreview(year: number): Promise<YearArchivePreview> {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Доступ разрешён только руководителю");
  }

  const currentYear = parseInt(getTodayChitaDateStr().slice(0, 4), 10);
  if (!Number.isInteger(year) || year >= currentYear || year < 2000) {
    throw new Error(`Предпросмотр очистки доступен только для завершённых прошлых лет (< ${currentYear})`);
  }

  const { startDate, endDate } = getChitaYearBounds(year);

  const [
    latestExport,
    taskStats,
    dailyReportsCount,
    protocolsCount,
    calendarEventsCount,
    generalMessagesCount,
    notificationsCount,
  ] = await Promise.all([
    prisma.archiveLog.findFirst({
      where: {
        year,
        actionType: { in: ["EXPORT", "OFFSITE_ARCHIVE"] },
      },
      orderBy: { createdAt: "desc" },
    }),
    getDeletableTaskIdsForYear(prisma, startDate, endDate),
    prisma.dailyReport.count({ where: { reportDate: { gte: startDate, lte: endDate } } }),
    prisma.meetingProtocol.count({ where: { meetingDate: { gte: startDate, lte: endDate } } }),
    prisma.calendarEvent.count({ where: { endTime: { gte: startDate, lte: endDate } } }),
    prisma.generalMessage.count({ where: { createdAt: { gte: startDate, lte: endDate } } }),
    prisma.notification.count({ where: { createdAt: { gte: startDate, lte: endDate } } }),
  ]);

  return {
    year,
    hasConfirmedExport: Boolean(latestExport),
    latestExport: latestExport
      ? {
          fileName: latestExport.fileName,
          checksumSha256: latestExport.checksumSha256,
          sizeBytes: latestExport.sizeBytes,
          remoteUploaded: latestExport.remoteUploaded,
          createdAt: latestExport.createdAt.toISOString(),
        }
      : null,
    toDelete: {
      completedTasksCount: taskStats.deletableIds.length,
      dailyReportsCount,
      protocolsCount,
      calendarEventsCount,
      generalMessagesCount,
      notificationsCount,
    },
    toKeep: {
      unfinishedTasksCount: taskStats.unfinishedCount,
      recurringTasksCount: taskStats.recurringCount,
      perspectiveTasksCount: taskStats.perspectiveCount,
    },
  };
}

export async function deleteYearArchiveData(input: DeleteYearArchiveInput) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только руководитель имеет право производить удаление архивных данных");
  }

  const { year, confirmationPhrase } = input;
  const currentYear = parseInt(getTodayChitaDateStr().slice(0, 4), 10);

  if (!Number.isInteger(year) || year >= currentYear || year < 2000) {
    throw new Error(
      `Нельзя удалять данные за текущий (${currentYear}) или будущие годы. Допускается только очистка завершённых прошлых лет.`
    );
  }

  const expectedPhrase = `УДАЛИТЬ ${year}`;
  if (confirmationPhrase?.trim() !== expectedPhrase) {
    throw new Error(
      `Неверная фраза подтверждения. Для подтверждения введите строго: «${expectedPhrase}»`
    );
  }

  const latestExport = await prisma.archiveLog.findFirst({
    where: {
      year,
      actionType: { in: ["EXPORT", "OFFSITE_ARCHIVE"] },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!latestExport) {
    throw new Error(
      `Сначала сформируйте и выгрузите архив за ${year} год! Очистка без подтверждённого архива заблокирована.`
    );
  }

  const { startDate, endDate } = getChitaYearBounds(year);

  const stats = await prisma.$transaction(async (tx) => {
    const taskStats = await getDeletableTaskIdsForYear(tx, startDate, endDate);
    const taskIds = taskStats.deletableIds;

    // 1. Сохраняем ссылки на переносимые в архив родительские задачи для оставшихся активных дочерних задач
    if (taskIds.length > 0) {
      const childTasks = await tx.task.findMany({
        where: {
          parentTaskId: { in: taskIds },
          id: { notIn: taskIds },
        },
        select: {
          id: true,
          adminNotes: true,
          parentTask: { select: { taskNumber: true, title: true } },
        },
      });

      for (const ct of childTasks) {
        if (!ct.parentTask) continue;
        const note = `[Архив ${year}: исходная задача №${ct.parentTask.taskNumber} «${ct.parentTask.title}»]`;
        const nextNotes = ct.adminNotes?.includes(note)
          ? ct.adminNotes
          : [ct.adminNotes?.trim(), note].filter(Boolean).join("\n");
        await tx.task.update({
          where: { id: ct.id },
          data: { adminNotes: nextNotes },
        });
      }
    }

    // 2. Сохраняем номера архивируемых протоколов в заметках оставшихся активных/регулярных задач
    const protocolsToDelete = await tx.meetingProtocol.findMany({
      where: { meetingDate: { gte: startDate, lte: endDate } },
      select: { id: true, protocolNumber: true, meetingDate: true },
    });
    const protocolIds = protocolsToDelete.map((p) => p.id);

    if (protocolIds.length > 0) {
      const linkedRemainingTasks = await tx.task.findMany({
        where: {
          protocolId: { in: protocolIds },
          ...(taskIds.length > 0 ? { id: { notIn: taskIds } } : {}),
        },
        select: { id: true, adminNotes: true, protocolId: true },
      });

      const protocolMap = new Map(protocolsToDelete.map((p) => [p.id, p]));
      for (const lt of linkedRemainingTasks) {
        const p = lt.protocolId ? protocolMap.get(lt.protocolId) : undefined;
        if (!p) continue;
        const note = `[Архив ${year}: основание — протокол ${p.protocolNumber} от ${formatChitaDate(
          p.meetingDate
        )}]`;
        const nextNotes = lt.adminNotes?.includes(note)
          ? lt.adminNotes
          : [lt.adminNotes?.trim(), note].filter(Boolean).join("\n");
        await tx.task.update({
          where: { id: lt.id },
          data: { adminNotes: nextNotes },
        });
      }
    }

    // 3. Удаляем завершённые разовые задачи и их дочерние сущности
    if (taskIds.length > 0) {
      await tx.comment.deleteMany({ where: { taskId: { in: taskIds } } });
      await tx.extensionRequest.deleteMany({ where: { taskId: { in: taskIds } } });
      await tx.taskAssignment.deleteMany({ where: { taskId: { in: taskIds } } });
      await tx.task.deleteMany({ where: { id: { in: taskIds } } });
    }

    // 4. Ежедневные отчёты, протоколы, прошедшие события календаря, общий чат, старые уведомления
    const deletedReports = await tx.dailyReport.deleteMany({
      where: { reportDate: { gte: startDate, lte: endDate } },
    });

    const deletedProtocols =
      protocolIds.length > 0
        ? await tx.meetingProtocol.deleteMany({ where: { id: { in: protocolIds } } })
        : { count: 0 };

    const deletedCalendarEvents = await tx.calendarEvent.deleteMany({
      where: { endTime: { gte: startDate, lte: endDate } },
    });

    const deletedMessages = await tx.generalMessage.deleteMany({
      where: { createdAt: { gte: startDate, lte: endDate } },
    });

    const deletedNotifications = await tx.notification.deleteMany({
      where: { createdAt: { gte: startDate, lte: endDate } },
    });

    const resultStats = {
      deletedTasksCount: taskIds.length,
      deletedReportsCount: deletedReports.count,
      deletedProtocolsCount: deletedProtocols.count,
      deletedCalendarEventsCount: deletedCalendarEvents.count,
      deletedMessagesCount: deletedMessages.count,
      deletedNotificationsCount: deletedNotifications.count,
      keptUnfinishedCount: taskStats.unfinishedCount,
      keptRecurringCount: taskStats.recurringCount,
      keptPerspectiveCount: taskStats.perspectiveCount,
    };

    await tx.archiveLog.create({
      data: {
        year,
        actionType: "CLEANUP",
        fileName: latestExport.fileName,
        checksumSha256: latestExport.checksumSha256,
        remoteUploaded: latestExport.remoteUploaded,
        createdById: session.user.id,
        details: resultStats,
      },
    });

    return resultStats;
  });

  revalidatePath("/app/dashboard");
  revalidatePath("/app/tasks");
  revalidatePath("/app/daily-report");
  revalidatePath("/app/protocols");
  revalidatePath("/app/calendar");

  return {
    success: true,
    message:
      `Очистка за ${year} год выполнена. Удалено: завершённых задач ${stats.deletedTasksCount}, ` +
      `отчётов за день ${stats.deletedReportsCount}, протоколов ${stats.deletedProtocolsCount}, ` +
      `событий календаря ${stats.deletedCalendarEventsCount}, сообщений чата ${stats.deletedMessagesCount}, ` +
      `уведомлений ${stats.deletedNotificationsCount}. Оставлено в работе: незавершённых ${stats.keptUnfinishedCount}, ` +
      `регулярных ${stats.keptRecurringCount}.`,
  };
}