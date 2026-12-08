// src/lib/archiveExport.ts
import crypto from "node:crypto";
import zlib from "node:zlib";
import prisma from "@/lib/prisma";
import {
  APP_TIMEZONE,
  formatChitaDate,
  getChitaStartOfDay,
  parseChitaEndOfDay,
} from "@/lib/date";
import type { ArchiveSnapshot } from "@/lib/archiveImportTypes";

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const getNum = (type: string, fallback: number) => {
    const val = parts.find((p) => p.type === type)?.value;
    const parsed = val ? parseInt(val, 10) : fallback;
    return Number.isNaN(parsed) ? fallback : parsed;
  };

  const year = Math.max(1980, getNum("year", 2026));
  const month = getNum("month", 1);
  const day = getNum("day", 1);
  const hour = getNum("hour", 0) % 24;
  const minute = getNum("minute", 0);
  const second = getNum("second", 0);

  const dosTime = ((hour & 0x1f) << 11) | ((minute & 0x3f) << 5) | ((second >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

function createZipBuffer(files: { name: string; content: string | Buffer }[]): Buffer {
  const fileRecords: {
    nameBuf: Buffer;
    compressedBuf: Buffer;
    uncompressedSize: number;
    method: number;
    crc: number;
    offset: number;
    dosTime: number;
    dosDate: number;
  }[] = [];

  let currentOffset = 0;
  const parts: Buffer[] = [];
  const { dosTime, dosDate } = getDosDateTime(new Date());

  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }

  function calcCrc32(buf: Buffer): number {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf-8");
    const rawBuf = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, "utf-8");
    const crc = calcCrc32(rawBuf);

    const deflated = zlib.deflateRawSync(rawBuf, { level: 6 });
    const useDeflate = deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const payloadBuf = useDeflate ? deflated : rawBuf;

    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payloadBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    fileRecords.push({
      nameBuf,
      compressedBuf: payloadBuf,
      uncompressedSize: rawBuf.length,
      method,
      crc,
      offset: currentOffset,
      dosTime,
      dosDate,
    });

    parts.push(localHeader, payloadBuf);
    currentOffset += localHeader.length + payloadBuf.length;
  }

  const centralDirStart = currentOffset;
  let centralDirSize = 0;

  for (const r of fileRecords) {
    const cdHeader = Buffer.alloc(46 + r.nameBuf.length);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(20, 4);
    cdHeader.writeUInt16LE(20, 6);
    cdHeader.writeUInt16LE(0x0800, 8);
    cdHeader.writeUInt16LE(r.method, 10);
    cdHeader.writeUInt16LE(r.dosTime, 12);
    cdHeader.writeUInt16LE(r.dosDate, 14);
    cdHeader.writeUInt32LE(r.crc, 16);
    cdHeader.writeUInt32LE(r.compressedBuf.length, 20);
    cdHeader.writeUInt32LE(r.uncompressedSize, 24);
    cdHeader.writeUInt16LE(r.nameBuf.length, 28);
    cdHeader.writeUInt16LE(0, 30);
    cdHeader.writeUInt16LE(0, 32);
    cdHeader.writeUInt16LE(0, 34);
    cdHeader.writeUInt16LE(0, 36);
    cdHeader.writeUInt32LE(0, 38);
    cdHeader.writeUInt32LE(r.offset, 42);
    r.nameBuf.copy(cdHeader, 46);

    parts.push(cdHeader);
    centralDirSize += cdHeader.length;
  }

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(fileRecords.length, 8);
  eocd.writeUInt16LE(fileRecords.length, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(centralDirStart, 16);
  eocd.writeUInt16LE(0, 20);

  parts.push(eocd);
  return Buffer.concat(parts);
}

function csvCell(value: unknown): string {
  const str = String(value ?? "").replace(/\r?\n/g, " ");
  return `"${str.replace(/"/g, '""')}"`;
}

function formatChitaDateTimeStr(date: Date): string {
  return date.toLocaleString("ru-RU", {
    timeZone: APP_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface YearArchiveBundle {
  year: number;
  filename: string;
  zipBuffer: Buffer;
  checksumSha256: string;
  stats: {
    tasksCount: number;
    dailyReportsCount: number;
    protocolsCount: number;
    calendarEventsCount: number;
    generalMessagesCount: number;
  };
}

export async function buildYearArchiveBundle(targetYear: number): Promise<YearArchiveBundle> {
  const now = new Date();
  const startDate = getChitaStartOfDay(`${targetYear}-01-01`);
  const endDate = parseChitaEndOfDay(`${targetYear}-12-31`);

  const [
    users,
    socialPassports,
    goals,
    contacts,
    teambuildings,
    contentPlans,
    postRequests,
    globalFocus,
    tasks,
    dailyReports,
    protocols,
    calendarEvents,
    generalMessages,
  ] = await Promise.all([
    prisma.user.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        email: true,
        name: true,
        initials: true,
        role: true,
        department: true,
        reportingPeriodType: true,
        periodStartDate: true,
        periodEndDate: true,
        mainDuties: true,
        extraDuties: true,
        orderDuties: true,
        createdAt: true,
        tableAccesses: {
          select: { tableName: true, canRead: true, canWrite: true },
        },
      },
    }),
    prisma.socialPassport.findMany({
      orderBy: { fullName: "asc" },
      select: {
        id: true,
        userId: true,
        fullName: true,
        department: true,
        position: true,
        mobilePhone: true,
        workPhone: true,
        birthDate: true,
        maritalStatus: true,
        livingAddress: true,
        hasOwnHousing: true,
        childrenInfo: true,
        hobbies: true,
        achievements: true,
        preferredGifts: true,
        notes: true,
      },
    }),
    prisma.goal.findMany({
      orderBy: { title: "asc" },
      select: {
        id: true,
        title: true,
        color: true,
        isTemplate: true,
        createdAt: true,
      },
    }),
    prisma.contact.findMany({
      orderBy: { fullName: "asc" },
      select: {
        id: true,
        fullName: true,
        department: true,
        position: true,
        phone: true,
        email: true,
        notes: true,
      },
    }),
    prisma.teambuilding.findMany({
      orderBy: { date: "asc" },
      select: {
        id: true,
        eventName: true,
        date: true,
        budget: true,
        participantsCount: true,
        notes: true,
      },
    }),
    prisma.contentPlan.findMany({
      orderBy: { publishDate: "asc" },
      select: {
        id: true,
        topic: true,
        platform: true,
        publishDate: true,
        status: true,
        authorId: true,
        mediaMaterial: true,
        notes: true,
      },
    }),
    prisma.postRequest.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        topic: true,
        description: true,
        platform: true,
        requestedDate: true,
        status: true,
        userId: true,
      },
    }),
    prisma.globalFocus.findUnique({
      where: { id: "current_focus" },
      select: {
        focusWeek: true,
        staffAttention: true,
        importantNow: true,
        content: true,
        updatedAt: true,
      },
    }),
    prisma.task.findMany({
      where: {
        OR: [
          { createdAt: { gte: startDate, lte: endDate } },
          { assignments: { some: { completedAt: { gte: startDate, lte: endDate } } } },
        ],
      },
      include: {
        goal: { select: { title: true } },
        assignments: {
          include: {
            user: { select: { name: true, initials: true } },
            status: { select: { name: true } },
          },
          orderBy: { sequenceOrder: "asc" },
        },
        comments: {
          orderBy: { createdAt: "asc" },
        },
        extensionRequests: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.dailyReport.findMany({
      where: { reportDate: { gte: startDate, lte: endDate } },
      include: {
        user: { select: { name: true, department: true } },
      },
      orderBy: { reportDate: "asc" },
    }),
    prisma.meetingProtocol.findMany({
      where: { meetingDate: { gte: startDate, lte: endDate } },
      include: {
        chairman: { select: { name: true } },
        attendees: { select: { id: true, name: true } },
        tasks: { select: { id: true } },
      },
      orderBy: { meetingDate: "asc" },
    }),
    prisma.calendarEvent.findMany({
      where: { startTime: { gte: startDate, lte: endDate } },
      include: {
        bookedBy: { select: { name: true } },
        participants: { select: { id: true } },
      },
      orderBy: { startTime: "asc" },
    }),
    prisma.generalMessage.findMany({
      where: { createdAt: { gte: startDate, lte: endDate } },
      include: {
        user: { select: { name: true, department: true } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const snapshot: ArchiveSnapshot = {
    version: 2,
    archiveYear: targetYear,
    snapshotDate: now.toISOString(),
    source: `ddm-team.ru/archive/${targetYear}`,
    users: users.map((u) => ({
      id: u.id,
      email: u.email,
      name: u.name,
      initials: u.initials,
      role: String(u.role),
      department: u.department,
      reportingPeriodType: u.reportingPeriodType,
      periodStartDate: u.periodStartDate ? u.periodStartDate.toISOString() : null,
      periodEndDate: u.periodEndDate ? u.periodEndDate.toISOString() : null,
      mainDuties: u.mainDuties || "",
      extraDuties: u.extraDuties || "",
      orderDuties: u.orderDuties || "",
      createdAt: u.createdAt.toISOString(),
      tableAccesses: u.tableAccesses,
    })),
    socialPassports: socialPassports.map((sp) => ({
      ...sp,
      birthDate: sp.birthDate ? sp.birthDate.toISOString() : null,
    })),
    goals: goals.map((g) => ({
      ...g,
      createdAt: g.createdAt.toISOString(),
    })),
    tasks: tasks.map((t) => ({
      id: t.id,
      taskNumber: t.taskNumber,
      title: t.title,
      description: t.description,
      deadline: t.deadline ? t.deadline.toISOString() : null,
      intermediateControl: t.intermediateControl,
      controlReport: t.controlReport,
      adminNotes: t.adminNotes,
      assignmentType: t.assignmentType,
      isPriority: t.isPriority,
      isRecurring: t.isRecurring,
      recurringDayOfWeek: t.recurringDayOfWeek,
      isPerspective: t.isPerspective,
      reminderDate: t.reminderDate ? t.reminderDate.toISOString() : null,
      goalId: t.goalId,
      createdById: t.createdById,
      protocolId: t.protocolId,
      parentTaskId: t.parentTaskId,
      createdAt: t.createdAt.toISOString(),
      assignments: t.assignments.map((a) => ({
        id: a.id,
        userId: a.userId,
        statusId: a.statusId,
        sequenceOrder: a.sequenceOrder,
        isBlocked: a.isBlocked,
        stepInstruction: a.stepInstruction,
        reportText: a.reportText,
        completedAt: a.completedAt ? a.completedAt.toISOString() : null,
      })),
      comments: t.comments.map((c) => ({
        id: c.id,
        userId: c.userId,
        text: c.text,
        createdAt: c.createdAt.toISOString(),
      })),
      extensionRequests: t.extensionRequests.map((er) => ({
        id: er.id,
        userId: er.userId,
        reason: er.reason,
        requestedDeadline: er.requestedDeadline ? er.requestedDeadline.toISOString() : null,
        status: er.status,
        createdAt: er.createdAt.toISOString(),
      })),
    })),
    contacts,
    teambuildings: teambuildings.map((tb) => ({
      ...tb,
      date: tb.date.toISOString(),
    })),
    contentPlans: contentPlans.map((cp) => ({
      ...cp,
      publishDate: cp.publishDate.toISOString(),
    })),
    postRequests: postRequests.map((pr) => ({
      ...pr,
      requestedDate: pr.requestedDate.toISOString(),
    })),
    calendarEvents: calendarEvents.map((ce) => ({
      id: ce.id,
      title: ce.title,
      startTime: ce.startTime.toISOString(),
      endTime: ce.endTime.toISOString(),
      type: ce.type,
      description: ce.description,
      bookedById: ce.bookedById,
      participantIds: ce.participants.map((p) => p.id),
    })),
    globalFocus: globalFocus
      ? {
          focusWeek: globalFocus.focusWeek || "",
          staffAttention: globalFocus.staffAttention || "",
          importantNow: globalFocus.importantNow || "",
          content: globalFocus.content || "",
          updatedAt: globalFocus.updatedAt ? globalFocus.updatedAt.toISOString() : null,
        }
      : null,
    dailyReports: dailyReports.map((r) => ({
      id: r.id,
      userId: r.userId,
      dateStr: r.dateStr,
      reportDate: r.reportDate.toISOString(),
      generalComment: r.generalComment,
      tasksData: r.tasksData,
      createdAt: r.createdAt.toISOString(),
    })),
    meetingProtocols: protocols.map((p) => ({
      id: p.id,
      protocolNumber: p.protocolNumber,
      title: p.title,
      meetingDate: p.meetingDate.toISOString(),
      startTime: p.startTime ? p.startTime.toISOString() : null,
      endTime: p.endTime ? p.endTime.toISOString() : null,
      location: p.location,
      calendarEventId: p.calendarEventId,
      chairmanId: p.chairmanId,
      secretaryId: p.secretaryId,
      agenda: p.agenda,
      discussionText: p.discussionText,
      decisionsText: p.decisionsText,
      status: String(p.status),
      attendeeIds: p.attendees.map((a) => a.id),
      taskIds: p.tasks.map((t) => t.id),
      createdAt: p.createdAt.toISOString(),
    })),
    generalMessages: generalMessages.map((gm) => ({
      id: gm.id,
      userId: gm.userId,
      text: gm.text,
      createdAt: gm.createdAt.toISOString(),
    })),
  };

  const tasksCsvHeaders = [
    "№ Задачи",
    "Название",
    "Тема",
    "Создана (Чита)",
    "Дедлайн (Чита)",
    "Приоритет",
    "Регулярная",
    "Исполнители",
    "Статус",
    "Отчет исполнителя",
    "Заметки руководителя",
  ];
  const tasksCsvRows = tasks.map((t) => [
    `№${t.taskNumber}`,
    csvCell(t.title),
    csvCell(t.goal?.title || ""),
    formatChitaDate(t.createdAt),
    t.deadline ? formatChitaDate(t.deadline) : "Без срока",
    t.isPriority ? "Да" : "Нет",
    t.isRecurring ? "Да" : "Нет",
    csvCell(t.assignments.map((a) => a.user.name).join(", ")),
    csvCell(t.assignments.map((a) => `${a.user.initials}: ${a.status.name}`).join("; ")),
    csvCell(t.assignments.map((a) => a.reportText || "").filter(Boolean).join(" | ")),
    csvCell(t.adminNotes || ""),
  ]);
  const tasksCsv =
    "\uFEFF" + [tasksCsvHeaders.join(";"), ...tasksCsvRows.map((r) => r.join(";"))].join("\n");

  const reportsCsvHeaders = ["Дата", "Сотрудник", "Отдел", "Итог дня", "Задачи и комментарии"];
  const reportsCsvRows = dailyReports.map((r) => [
    r.dateStr,
    csvCell(r.user.name),
    csvCell(r.user.department || ""),
    csvCell(r.generalComment || ""),
    csvCell(JSON.stringify(r.tasksData || [])),
  ]);
  const reportsCsv =
    "\uFEFF" + [reportsCsvHeaders.join(";"), ...reportsCsvRows.map((r) => r.join(";"))].join("\n");

  const protocolsCsvHeaders = [
    "Номер протокола",
    "Дата (Чита)",
    "Тема",
    "Председатель",
    "Участники",
    "Решения",
    "Поручений",
  ];
  const protocolsCsvRows = protocols.map((p) => [
    csvCell(p.protocolNumber),
    formatChitaDate(p.meetingDate),
    csvCell(p.title),
    csvCell(p.chairman.name),
    csvCell(p.attendees.map((a) => a.name).join(", ")),
    csvCell(p.decisionsText || ""),
    String(p.tasks.length),
  ]);
  const protocolsCsv =
    "\uFEFF" +
    [protocolsCsvHeaders.join(";"), ...protocolsCsvRows.map((r) => r.join(";"))].join("\n");

  const calendarCsvHeaders = [
    "Начало (Чита)",
    "Конец (Чита)",
    "Тип",
    "Тема",
    "Организатор",
    "Описание",
  ];
  const calendarCsvRows = calendarEvents.map((ce) => [
    csvCell(formatChitaDateTimeStr(ce.startTime)),
    csvCell(formatChitaDateTimeStr(ce.endTime)),
    csvCell(ce.type),
    csvCell(ce.title),
    csvCell(ce.bookedBy.name),
    csvCell(ce.description || ""),
  ]);
  const calendarCsv =
    "\uFEFF" + [calendarCsvHeaders.join(";"), ...calendarCsvRows.map((r) => r.join(";"))].join("\n");

  const chatCsvHeaders = ["Дата и время (Чита)", "Автор", "Отдел", "Сообщение"];
  const chatCsvRows = generalMessages.map((gm) => [
    csvCell(formatChitaDateTimeStr(gm.createdAt)),
    csvCell(gm.user.name),
    csvCell(gm.user.department || ""),
    csvCell(gm.text),
  ]);
  const chatCsv =
    "\uFEFF" + [chatCsvHeaders.join(";"), ...chatCsvRows.map((r) => r.join(";"))].join("\n");

  const zipBuffer = createZipBuffer([
    { name: `snapshot_${targetYear}.json`, content: JSON.stringify(snapshot, null, 2) },
    { name: `tasks_${targetYear}.csv`, content: tasksCsv },
    { name: `daily_reports_${targetYear}.csv`, content: reportsCsv },
    { name: `protocols_${targetYear}.csv`, content: protocolsCsv },
    { name: `calendar_${targetYear}.csv`, content: calendarCsv },
    { name: `general_chat_${targetYear}.csv`, content: chatCsv },
  ]);

  const checksumSha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");

  return {
    year: targetYear,
    filename: `TaskManager_Archive_${targetYear}.zip`,
    zipBuffer,
    checksumSha256,
    stats: {
      tasksCount: tasks.length,
      dailyReportsCount: dailyReports.length,
      protocolsCount: protocols.length,
      calendarEventsCount: calendarEvents.length,
      generalMessagesCount: generalMessages.length,
    },
  };
}