// src/app/api/cron/reminders/route.ts
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  formatChitaDate,
  getChitaStartOfDay,
  getTodayChitaDateStr,
  parseChitaEndOfDay,
  toChitaDateInputValue,
} from "@/lib/date";
import { escapeHtml, getAppUrl } from "@/lib/mail";
import { notifyUser } from "@/lib/notify";

function isAuthorized(req: NextRequest): { ok: boolean; status: number; message?: string } {
  const expectedSecret = process.env.CRON_SECRET?.trim();
  if (!expectedSecret) {
    return {
      ok: false,
      status: 500,
      message: "CRON_SECRET is not configured in .env",
    };
  }

  const authHeader = req.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!token) {
    return { ok: false, status: 401, message: "Unauthorized" };
  }

  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, message: "Unauthorized" };
  }

  return { ok: true, status: 200 };
}

export async function POST(req: NextRequest) {
  const auth = isAuthorized(req);
  if (!auth.ok) {
    return NextResponse.json({ error: auth.message }, { status: auth.status });
  }

  const { searchParams } = new URL(req.url);
  const modeParam = searchParams.get("mode");
  const mode = modeParam === "morning" || modeParam === "evening" ? modeParam : "all";

  const now = new Date();
  const todayStr = getTodayChitaDateStr(now);
  const startOfToday = getChitaStartOfDay(todayStr);
  const endOfToday = parseChitaEndOfDay(todayStr);
  const endOfTomorrow = new Date(endOfToday.getTime() + 24 * 60 * 60 * 1000);
  const appUrl = getAppUrl();

  const stats = {
    mode,
    todayStr,
    deadlinesSoonSent: 0,
    overdueAssigneesSent: 0,
    adminOverdueDigestSent: 0,
    perspectiveRemindersSent: 0,
    annualArchiveRemindersSent: 0,
    dailyReportsMissingSent: 0,
    duplicatesSkipped: 0,
  };

  try {
    if (mode === "morning" || mode === "all") {
      // 1. Задачи с горящим дедлайном (сегодня / завтра)
      const dueSoonTasks = await prisma.task.findMany({
        where: {
          isPerspective: false,
          deadline: {
            gte: startOfToday,
            lte: endOfTomorrow,
          },
          assignments: {
            some: {
              statusId: { not: "status-done" },
              isBlocked: false,
            },
          },
        },
        include: {
          assignments: {
            where: {
              statusId: { not: "status-done" },
              isBlocked: false,
            },
            select: { userId: true },
          },
        },
      });

      for (const task of dueSoonTasks) {
        if (!task.deadline) continue;
        const isToday = task.deadline <= endOfToday;
        const whenLabel = isToday ? "сегодня" : "завтра";
        const formattedDate = formatChitaDate(task.deadline);
        const taskTag = task.taskNumber ? `№${task.taskNumber} ` : "";

        for (const as of task.assignments) {
          const dedupKey = `deadline-${isToday ? "today" : "tomorrow"}:${task.id}:${as.userId}:${todayStr}`;
          const text = `Напоминание: ${whenLabel} (${formattedDate}) срок сдачи задачи ${taskTag}«${task.title}».`;

          const res = await notifyUser({
            userId: as.userId,
            text,
            link: `/app/tasks?taskId=${task.id}`,
            dedupKey,
            emailSubject: `Срок ${whenLabel}: ${taskTag}${task.title} | Task Manager`,
            emailBadge: "Напоминание о дедлайне",
            emailCtaText: "Открыть задачу",
            vkText: `⏰ ${text}\n\n🔗 ${appUrl}/app/tasks?taskId=${task.id}`,
            awaitExternal: true,
          });

          if (res.duplicate) stats.duplicatesSkipped++;
          else stats.deadlinesSoonSent++;
        }
      }

      // 2. Просроченные задачи (исполнителям + сводка руководителям)
      const overdueTasks = await prisma.task.findMany({
        where: {
          isPerspective: false,
          deadline: { lt: startOfToday },
          assignments: {
            some: {
              statusId: { not: "status-done" },
              isBlocked: false,
            },
          },
        },
        include: {
          assignments: {
            where: {
              statusId: { not: "status-done" },
              isBlocked: false,
            },
            include: {
              user: { select: { id: true, name: true } },
            },
          },
        },
        orderBy: { deadline: "asc" },
      });

      for (const task of overdueTasks) {
        if (!task.deadline) continue;
        const formattedDate = formatChitaDate(task.deadline);
        const taskTag = task.taskNumber ? `№${task.taskNumber} ` : "";

        for (const as of task.assignments) {
          const dedupKey = `overdue:${task.id}:${as.userId}:${todayStr}`;
          const text = `Задача ${taskTag}«${task.title}» просрочена (срок был ${formattedDate}).`;

          const res = await notifyUser({
            userId: as.userId,
            text,
            link: `/app/tasks?taskId=${task.id}`,
            dedupKey,
            emailSubject: `Просрочена задача: ${taskTag}${task.title} | Task Manager`,
            emailBadge: "Просроченная задача",
            emailCtaText: "Открыть задачу",
            vkText: `🚨 ${text}\n\n🔗 ${appUrl}/app/tasks?taskId=${task.id}`,
            awaitExternal: true,
          });

          if (res.duplicate) stats.duplicatesSkipped++;
          else stats.overdueAssigneesSent++;
        }
      }

      const admins = await prisma.user.findMany({
        where: { role: "ADMIN" },
        select: { id: true },
      });

      if (overdueTasks.length > 0 && admins.length > 0) {
        const previewLines = overdueTasks.slice(0, 10).map((t) => {
          const num = t.taskNumber ? `№${t.taskNumber} ` : "";
          const assignees = t.assignments.map((a) => a.user.name.split(" ")[0]).join(", ");
          return `• ${num}${t.title} (срок: ${formatChitaDate(t.deadline)}, исп.: ${assignees})`;
        });
        const extraCount = overdueTasks.length > 10 ? `\n...и ещё ${overdueTasks.length - 10}` : "";

        const digestHtmlList = overdueTasks
          .slice(0, 15)
          .map((t) => {
            const num = t.taskNumber ? `№${t.taskNumber} ` : "";
            const assignees = t.assignments.map((a) => a.user.name).join(", ");
            return `<li style="margin-bottom: 6px;"><strong>${escapeHtml(num)}${escapeHtml(t.title)}</strong> — срок ${escapeHtml(
              formatChitaDate(t.deadline)
            )} (${escapeHtml(assignees)})</li>`;
          })
          .join("");

        const digestText = `Утренняя сводка: просроченных задач — ${overdueTasks.length}.`;
        const vkDigest = `🚨 Утренняя сводка: просроченных задач — ${overdueTasks.length}\n\n${previewLines.join(
          "\n"
        )}${extraCount}\n\n🔗 ${appUrl}/app/tasks?filterPreset=overdue`;

        for (const admin of admins) {
          const res = await notifyUser({
            userId: admin.id,
            text: digestText,
            link: "/app/tasks?filterPreset=overdue",
            dedupKey: `admin-overdue-digest:${admin.id}:${todayStr}`,
            emailSubject: `Сводка просроченных задач (${overdueTasks.length}) | Task Manager`,
            emailBadge: "Контроль сроков",
            emailBodyHtml: `
              <p style="font-size: 14px; margin-top: 0;">На <strong>${escapeHtml(
                formatChitaDate(now)
              )}</strong> в работе находятся просроченные задачи (${overdueTasks.length}):</p>
              <ul style="font-size: 13px; color: #334155; padding-left: 18px; line-height: 1.5;">${digestHtmlList}</ul>
            `,
            emailCtaText: "Открыть просроченные задачи",
            vkText: vkDigest,
            awaitExternal: true,
          });

          if (res.duplicate) stats.duplicatesSkipped++;
          else stats.adminOverdueDigestSent++;
        }
      }

      // 3. Напоминания по задачам «На перспективу»
      const perspectiveTasks = await prisma.task.findMany({
        where: {
          isPerspective: true,
          reminderDate: { lte: now },
        },
      });

      for (const task of perspectiveTasks) {
        const reminderDateKey = toChitaDateInputValue(task.reminderDate) || todayStr;
        const taskTag = task.taskNumber ? `№${task.taskNumber} ` : "";
        const text = `Напоминание по отложенной задаче ${taskTag}«${task.title}»: срок ожидания вышел, можно запускать её в работу!`;

        for (const admin of admins) {
          const res = await notifyUser({
            userId: admin.id,
            text,
            link: `/app/tasks?taskId=${task.id}`,
            dedupKey: `perspective-reminder:${task.id}:${admin.id}:${reminderDateKey}`,
            emailSubject: `Пора запустить отложенную задачу: ${task.title} | Task Manager`,
            emailBadge: "Задачи на перспективу",
            emailCtaText: "Открыть задачу",
            vkText: `📅 ${text}\n\n🔗 ${appUrl}/app/tasks?taskId=${task.id}`,
            awaitExternal: true,
          });

          if (res.duplicate) stats.duplicatesSkipped++;
          else stats.perspectiveRemindersSent++;
        }
      }

      // 4. Январское напоминание о годовой архивации и очистке прошлого года
      const [, monthStr, dayStr] = todayStr.split("-");
      const currentYearNum = parseInt(todayStr.slice(0, 4), 10);
      const prevYear = currentYearNum - 1;
      if (
        monthStr === "01" &&
        (dayStr === "10" || dayStr === "20" || dayStr === "30") &&
        admins.length > 0
      ) {
        const prevYearCleanup = await prisma.archiveLog.findFirst({
          where: { year: prevYear, actionType: "CLEANUP" },
          select: { id: true },
        });
        if (!prevYearCleanup) {
          const text = `Годовая архивация: выгрузите архив за ${prevYear} год на Яндекс.Диск (или в ZIP) в разделе «Отчеты» и при необходимости очистите завершённые задачи прошлого года.`;
          for (const admin of admins) {
            const res = await notifyUser({
              userId: admin.id,
              text,
              link: "/app/dashboard",
              dedupKey: `annual-archive-reminder:${admin.id}:${prevYear}:${todayStr}`,
              emailSubject: `Годовая архивация за ${prevYear} год | Task Manager`,
              emailBadge: "Годовой архив",
              emailCtaText: "Перейти в Отчеты",
              vkText: `📦 ${text}\n\n🔗 ${appUrl}/app/dashboard`,
              awaitExternal: true,
            });
            if (res.duplicate) stats.duplicatesSkipped++;
            else stats.annualArchiveRemindersSent++;
          }
        }
      }
    }

    if (mode === "evening" || mode === "all") {
      // 5. Напоминание о несданном отчёте за день
      const assignableEmployees = await prisma.user.findMany({
        where: {
          role: "EMPLOYEE",
          isAssignable: true,
        },
        select: { id: true },
      });

      const submittedToday = await prisma.dailyReport.findMany({
        where: { dateStr: todayStr },
        select: { userId: true },
      });
      const submittedIds = new Set(submittedToday.map((r) => r.userId));

      for (const emp of assignableEmployees) {
        if (submittedIds.has(emp.id)) continue;

        const text = `Напоминание: заполните «Отчет за день» за ${formatChitaDate(now)}.`;
        const res = await notifyUser({
          userId: emp.id,
          text,
          link: "/app/daily-report",
          dedupKey: `daily-report-missing:${emp.id}:${todayStr}`,
          emailSubject: `Напоминание: Отчет за рабочий день | Task Manager`,
          emailBadge: "Ежедневный отчет",
          emailCtaText: "Заполнить отчет за день",
          vkText: `📝 ${text}\n\n🔗 ${appUrl}/app/daily-report`,
          awaitExternal: true,
        });

        if (res.duplicate) stats.duplicatesSkipped++;
        else stats.dailyReportsMissingSent++;
      }
    }

    return NextResponse.json({ ok: true, stats });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[cron/reminders] Ошибка выполнения напоминаний:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}