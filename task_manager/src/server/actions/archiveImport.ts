// src/server/actions/archiveImport.ts
"use server";

import prisma from "@/lib/prisma";
import { Prisma, ProtocolStatus } from "@prisma/client";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { formatChitaDate, parseChitaEndOfDay } from "@/lib/date";
import { notifyUser } from "@/lib/notify";
import {
  ArchiveCalendarEvent,
  ArchiveContact,
  ArchiveContentPlan,
  ArchiveDailyReport,
  ArchiveGeneralMessage,
  ArchiveGlobalFocus,
  ArchiveGoal,
  ArchiveMeetingProtocol,
  ArchivePostRequest,
  ArchiveSocialPassport,
  ArchiveTask,
  ArchiveTeambuilding,
  ArchiveUser,
  getArchiveTaskTag,
  LiveDbContext,
} from "@/lib/archiveImportTypes";

async function requireAdminSession() {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Доступ к импорту архива разрешён только руководителю (ADMIN)");
  }
  return session;
}

export async function getLiveImportContext(): Promise<LiveDbContext> {
  await requireAdminSession();

  const [
    users,
    passports,
    goals,
    tasks,
    contacts,
    teambuildings,
    contentPlans,
    postRequests,
    calendarEvents,
    dailyReports,
    protocols,
    globalFocus,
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
        isAssignable: true,
        mainDuties: true,
        extraDuties: true,
        orderDuties: true,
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
      select: { id: true, title: true, color: true, isTemplate: true },
    }),
    prisma.task.findMany({
      orderBy: { taskNumber: "desc" },
      select: {
        id: true,
        taskNumber: true,
        title: true,
        description: true,
        adminNotes: true,
        deadline: true,
        goal: { select: { title: true } },
        assignments: {
          select: {
            statusId: true,
            user: { select: { name: true } },
          },
        },
      },
    }),
    prisma.contact.findMany({
      select: { id: true, fullName: true, department: true, position: true, phone: true, email: true },
    }),
    prisma.teambuilding.findMany({
      select: { id: true, eventName: true, date: true, participantsCount: true, notes: true },
    }),
    prisma.contentPlan.findMany({
      select: { id: true, topic: true, platform: true, publishDate: true, status: true },
    }),
    prisma.postRequest.findMany({
      select: { id: true, topic: true, platform: true, requestedDate: true, status: true },
    }),
    prisma.calendarEvent.findMany({
      select: { id: true, title: true, startTime: true, endTime: true, type: true },
    }),
    prisma.dailyReport.findMany({
      select: { id: true, userId: true, dateStr: true },
    }),
    prisma.meetingProtocol.findMany({
      select: { id: true, protocolNumber: true, title: true, meetingDate: true },
    }),
    prisma.globalFocus.findUnique({
      where: { id: "current_focus" },
      select: { focusWeek: true, staffAttention: true, importantNow: true },
    }),
  ]);

  return {
    users,
    passports: passports.map((p) => ({
      ...p,
      birthDate: p.birthDate ? p.birthDate.toISOString() : null,
    })),
    goals,
    tasks: tasks.map((t) => ({
      id: t.id,
      taskNumber: t.taskNumber,
      title: t.title,
      description: t.description,
      adminNotes: t.adminNotes,
      deadline: t.deadline ? t.deadline.toISOString() : null,
      isDone: t.assignments.length > 0 && t.assignments.every((a) => a.statusId === "status-done"),
      goalTitle: t.goal.title,
      assigneeNames: t.assignments.map((a) => a.user.name),
    })),
    contacts,
    teambuildings: teambuildings.map((tb) => ({
      ...tb,
      date: tb.date.toISOString(),
      budget: 0,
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
      ...ce,
      startTime: ce.startTime.toISOString(),
      endTime: ce.endTime.toISOString(),
      type: String(ce.type),
    })),
    dailyReports,
    protocols: protocols.map((p) => ({
      ...p,
      meetingDate: p.meetingDate.toISOString(),
    })),
    globalFocus,
  };
}

// =========================================================================
// 1. ИМПОРТ / СОПОСТАВЛЕНИЕ СОТРУДНИКОВ И АНКЕТ СОСТАВА КОЛЛЕКТИВА
// =========================================================================

export interface UserImportDecision {
  archiveUser: ArchiveUser;
  mode: "LINK" | "CREATE" | "SKIP";
  targetLiveUserId?: string;
  mergeEmptyFields?: boolean;
  email?: string;
  name?: string;
  initials?: string;
  department?: string;
  newPassword?: string;
  isAssignable?: boolean;
  notifyEmail?: boolean;
  notifyVk?: boolean;
  reportingPeriodType?: string;
  periodStartDate?: string | null;
  periodEndDate?: string | null;
  includeDuties?: boolean;
  tableAccesses?: { tableName: string; canRead: boolean; canWrite: boolean }[];
}

export interface PassportImportItem {
  archivePassport: ArchiveSocialPassport;
  mode: "CREATE" | "FILL_EMPTY" | "SKIP";
  targetLivePassportId?: string;
  targetLiveUserId?: string | null;
}

export async function importUsersAndPassportsAction(input: {
  userDecisions: UserImportDecision[];
  passportItems: PassportImportItem[];
}) {
  await requireAdminSession();

  const userIdMap: Record<string, string> = {};
  let createdUsers = 0;
  let linkedUsers = 0;
  let createdPassports = 0;
  let updatedPassports = 0;
  const errors: string[] = [];

  for (const dec of input.userDecisions) {
    if (dec.mode === "SKIP") continue;

    if (dec.mode === "LINK") {
      if (!dec.targetLiveUserId) {
        errors.push(`Не выбран сотрудник новой БД для привязки «${dec.archiveUser.name}»`);
        continue;
      }

      const liveUser = await prisma.user.findUnique({
        where: { id: dec.targetLiveUserId },
        select: {
          id: true,
          department: true,
          mainDuties: true,
          extraDuties: true,
          orderDuties: true,
        },
      });

      if (!liveUser) {
        errors.push(`Сотрудник ${dec.targetLiveUserId} не найден в текущей БД`);
        continue;
      }

      userIdMap[dec.archiveUser.id] = liveUser.id;
      linkedUsers++;

      if (dec.mergeEmptyFields) {
        const updateData: Record<string, string> = {};
        if (!liveUser.department?.trim() && dec.archiveUser.department?.trim()) {
          updateData.department = dec.archiveUser.department.trim();
        }
        if (!liveUser.mainDuties?.trim() && dec.archiveUser.mainDuties?.trim()) {
          updateData.mainDuties = dec.archiveUser.mainDuties.trim();
        }
        if (!liveUser.extraDuties?.trim() && dec.archiveUser.extraDuties?.trim()) {
          updateData.extraDuties = dec.archiveUser.extraDuties.trim();
        }
        if (!liveUser.orderDuties?.trim() && dec.archiveUser.orderDuties?.trim()) {
          updateData.orderDuties = dec.archiveUser.orderDuties.trim();
        }
        if (Object.keys(updateData).length > 0) {
          await prisma.user.update({ where: { id: liveUser.id }, data: updateData });
        }
      }
      continue;
    }

    if (dec.mode === "CREATE") {
      const email = (dec.email ?? dec.archiveUser.email).trim().toLowerCase();
      const name = (dec.name ?? dec.archiveUser.name).trim();
      const password = (dec.newPassword ?? "").trim();

      if (!email || !name) {
        errors.push(`Пропущено создание: не указаны ФИО или Email (${dec.archiveUser.name})`);
        continue;
      }
      if (password.length < 6) {
        errors.push(`Для нового сотрудника «${name}» укажите пароль минимум 6 символов`);
        continue;
      }

      const existing = await prisma.user.findFirst({
        where: { email: { equals: email, mode: "insensitive" } },
        select: { id: true },
      });

      if (existing) {
        userIdMap[dec.archiveUser.id] = existing.id;
        linkedUsers++;
        continue;
      }

      const passwordHash = await bcrypt.hash(password, 10);
      const initials = (dec.initials ?? dec.archiveUser.initials ?? "СОТР").slice(0, 5).toUpperCase();
      const department = (dec.department ?? dec.archiveUser.department ?? "Основное подразделение").trim();

      const accesses = dec.tableAccesses ?? dec.archiveUser.tableAccesses ?? [];
      const tableNames = ["social_passport", "teambuilding", "content_plan", "post_request", "info_space"];

      const created = await prisma.$transaction(async (tx) => {
        const newUser = await tx.user.create({
          data: {
            email,
            name,
            passwordHash,
            initials,
            role: "EMPLOYEE",
            department,
            isAssignable: dec.isAssignable ?? true,
            notifyEmail: dec.notifyEmail ?? true,
            notifyVk: dec.notifyVk ?? true,
            reportingPeriodType: dec.reportingPeriodType || dec.archiveUser.reportingPeriodType || "MONTH",
            periodStartDate: dec.periodStartDate ? new Date(dec.periodStartDate) : null,
            periodEndDate: dec.periodEndDate ? new Date(dec.periodEndDate) : null,
            mainDuties: dec.includeDuties !== false ? dec.archiveUser.mainDuties.trim() : "",
            extraDuties: dec.includeDuties !== false ? dec.archiveUser.extraDuties.trim() : "",
            orderDuties: dec.includeDuties !== false ? dec.archiveUser.orderDuties.trim() : "",
          },
        });

        await tx.tableAccess.createMany({
          data: tableNames.map((tName) => {
            const found = accesses.find((a) => a.tableName === tName);
            return {
              userId: newUser.id,
              tableName: tName,
              canRead: found?.canRead ?? false,
              canWrite: found?.canWrite ?? false,
            };
          }),
        });

        return newUser;
      });

      userIdMap[dec.archiveUser.id] = created.id;
      createdUsers++;
    }
  }

  for (const item of input.passportItems) {
    if (item.mode === "SKIP") continue;
    const sp = item.archivePassport;

    const mappedUserId =
      item.targetLiveUserId !== undefined
        ? item.targetLiveUserId
        : sp.userId && userIdMap[sp.userId]
        ? userIdMap[sp.userId]
        : null;

    if (item.mode === "FILL_EMPTY" && item.targetLivePassportId) {
      const existing = await prisma.socialPassport.findUnique({
        where: { id: item.targetLivePassportId },
      });
      if (!existing) continue;

      const patch: Record<string, unknown> = {};
      if (!existing.department?.trim() && sp.department?.trim()) patch.department = sp.department.trim();
      if (!existing.position?.trim() && sp.position?.trim()) patch.position = sp.position.trim();
      if (!existing.mobilePhone?.trim() && sp.mobilePhone?.trim()) patch.mobilePhone = sp.mobilePhone.trim();
      if (!existing.workPhone?.trim() && sp.workPhone?.trim()) patch.workPhone = sp.workPhone.trim();
      if (!existing.birthDate && sp.birthDate) patch.birthDate = new Date(sp.birthDate);
      if (!existing.maritalStatus?.trim() && sp.maritalStatus?.trim()) patch.maritalStatus = sp.maritalStatus.trim();
      if (!existing.livingAddress?.trim() && sp.livingAddress?.trim()) patch.livingAddress = sp.livingAddress.trim();
      if (!existing.hasOwnHousing?.trim() && sp.hasOwnHousing?.trim()) patch.hasOwnHousing = sp.hasOwnHousing.trim();
      if (!existing.childrenInfo?.trim() && sp.childrenInfo?.trim()) patch.childrenInfo = sp.childrenInfo.trim();
      if (!existing.hobbies?.trim() && sp.hobbies?.trim()) patch.hobbies = sp.hobbies.trim();
      if (!existing.achievements?.trim() && sp.achievements?.trim()) patch.achievements = sp.achievements.trim();
      if (!existing.preferredGifts?.trim() && sp.preferredGifts?.trim()) patch.preferredGifts = sp.preferredGifts.trim();
      if (!existing.notes?.trim() && sp.notes?.trim()) patch.notes = sp.notes.trim();

      if (Object.keys(patch).length > 0) {
        await prisma.socialPassport.update({ where: { id: existing.id }, data: patch });
        updatedPassports++;
      }
      continue;
    }

    if (item.mode === "CREATE") {
      if (mappedUserId) {
        const byUser = await prisma.socialPassport.findUnique({ where: { userId: mappedUserId } });
        if (byUser) {
          const patch: Record<string, unknown> = {};
          if (!byUser.position?.trim() && sp.position?.trim()) patch.position = sp.position.trim();
          if (!byUser.mobilePhone?.trim() && sp.mobilePhone?.trim()) patch.mobilePhone = sp.mobilePhone.trim();
          if (!byUser.workPhone?.trim() && sp.workPhone?.trim()) patch.workPhone = sp.workPhone.trim();
          if (!byUser.birthDate && sp.birthDate) patch.birthDate = new Date(sp.birthDate);
          if (!byUser.maritalStatus?.trim() && sp.maritalStatus?.trim()) patch.maritalStatus = sp.maritalStatus.trim();
          if (!byUser.livingAddress?.trim() && sp.livingAddress?.trim()) patch.livingAddress = sp.livingAddress.trim();
          if (!byUser.hasOwnHousing?.trim() && sp.hasOwnHousing?.trim()) patch.hasOwnHousing = sp.hasOwnHousing.trim();
          if (!byUser.childrenInfo?.trim() && sp.childrenInfo?.trim()) patch.childrenInfo = sp.childrenInfo.trim();
          if (!byUser.hobbies?.trim() && sp.hobbies?.trim()) patch.hobbies = sp.hobbies.trim();
          if (!byUser.achievements?.trim() && sp.achievements?.trim()) patch.achievements = sp.achievements.trim();
          if (!byUser.preferredGifts?.trim() && sp.preferredGifts?.trim()) patch.preferredGifts = sp.preferredGifts.trim();
          if (!byUser.notes?.trim() && sp.notes?.trim()) patch.notes = sp.notes.trim();
          if (Object.keys(patch).length > 0) {
            await prisma.socialPassport.update({ where: { id: byUser.id }, data: patch });
            updatedPassports++;
          }
          continue;
        }
      }

      await prisma.socialPassport.create({
        data: {
          userId: mappedUserId,
          fullName: sp.fullName || "",
          department: sp.department || "",
          position: sp.position,
          mobilePhone: sp.mobilePhone,
          workPhone: sp.workPhone,
          birthDate: sp.birthDate ? new Date(sp.birthDate) : null,
          maritalStatus: sp.maritalStatus,
          livingAddress: sp.livingAddress,
          hasOwnHousing: sp.hasOwnHousing,
          childrenInfo: sp.childrenInfo,
          hobbies: sp.hobbies,
          achievements: sp.achievements,
          preferredGifts: sp.preferredGifts,
          accountUrl: sp.fullName || "",
          notes: sp.notes,
        },
      });
      createdPassports++;
    }
  }

  revalidatePath("/app/employees");
  revalidatePath("/app/tables/social-passport");
  revalidatePath("/app/tasks");
  revalidatePath("/app/calendar");

  return {
    userIdMap,
    createdUsers,
    linkedUsers,
    createdPassports,
    updatedPassports,
    errors,
  };
}

// =========================================================================
// 2. ИМПОРТ ТЕМ И ЗАДАЧ (ВОЗВРАТ В РАБОТУ ИЛИ ПЕРЕНОС В АРХИВ)
// =========================================================================

export interface GoalImportDecision {
  archiveGoal: ArchiveGoal;
  mode: "LINK" | "CREATE";
  targetLiveGoalId?: string;
}

export interface TaskImportDecision {
  archiveTask: ArchiveTask;
  restoreMode: "ACTIVE" | "ARCHIVE";
  newDeadline?: string; // YYYY-MM-DD (Чита)
  targetStatusId?: "status-todo" | "status-in-progress";
  assigneeLiveIds: string[];
  includeComments: boolean;
  includeReports: boolean;
}

export async function importGoalsAndTasksAction(input: {
  goalDecisions: GoalImportDecision[];
  tasks: TaskImportDecision[];
  userIdMap: Record<string, string>;
  archiveUserNames: Record<string, string>;
  notifyAssignees: boolean;
  archiveLabel?: string;
}) {
  const session = await requireAdminSession();
  const archiveLabel = input.archiveLabel?.trim() || "10.10.2026";

  const goalIdMap: Record<string, string> = {};
  let createdGoals = 0;

  for (const gd of input.goalDecisions) {
    if (gd.mode === "LINK" && gd.targetLiveGoalId) {
      goalIdMap[gd.archiveGoal.id] = gd.targetLiveGoalId;
      continue;
    }

    const existingSameTitle = await prisma.goal.findFirst({
      where: { title: { equals: gd.archiveGoal.title.trim(), mode: "insensitive" } },
      select: { id: true },
    });

    if (existingSameTitle) {
      goalIdMap[gd.archiveGoal.id] = existingSameTitle.id;
    } else {
      const created = await prisma.goal.create({
        data: {
          title: gd.archiveGoal.title.trim(),
          color: gd.archiveGoal.color || "#3b82f6",
          isTemplate: false,
        },
      });
      goalIdMap[gd.archiveGoal.id] = created.id;
      createdGoals++;
    }
  }

  let importedTasks = 0;
  let skippedDuplicates = 0;
  const errors: string[] = [];
  const notificationsToSend: { userId: string; taskId: string; title: string; deadlineStr: string }[] = [];

  for (const item of input.tasks) {
    const t = item.archiveTask;
    const tag = getArchiveTaskTag(t.taskNumber, archiveLabel);

    const existingDuplicate = await prisma.task.findFirst({
      where: {
        OR: [
          { description: { contains: tag } },
          { adminNotes: { contains: tag } },
        ],
      },
      select: { id: true, taskNumber: true },
    });

    if (existingDuplicate) {
      skippedDuplicates++;
      continue;
    }

    const uniqueAssignees = Array.from(new Set(item.assigneeLiveIds.filter(Boolean)));
    if (uniqueAssignees.length === 0) {
      errors.push(`Задача №${t.taskNumber} «${t.title}» пропущена: не выбран ни один исполнитель в новой БД`);
      continue;
    }

    const targetGoalId = goalIdMap[t.goalId];
    if (!targetGoalId) {
      errors.push(`Задача №${t.taskNumber} «${t.title}» пропущена: не сопоставлена тема`);
      continue;
    }

    let finalDeadline: Date;
    if (item.restoreMode === "ACTIVE") {
      finalDeadline = item.newDeadline
        ? parseChitaEndOfDay(item.newDeadline)
        : t.deadline
        ? parseChitaEndOfDay(t.deadline)
        : parseChitaEndOfDay(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    } else {
      finalDeadline = t.deadline ? new Date(t.deadline) : new Date(t.createdAt);
    }

    const fullDescription = [tag, t.description?.trim() || ""].filter(Boolean).join("\n\n");
    const createdByLiveId = input.userIdMap[t.createdById] || session.user.id;

    const createdTask = await prisma.$transaction(async (tx) => {
      const newTask = await tx.task.create({
        data: {
          title: t.title.trim(),
          description: fullDescription,
          deadline: finalDeadline,
          intermediateControl: t.intermediateControl,
          controlReport: t.controlReport,
          adminNotes: t.adminNotes,
          assignmentType:
            uniqueAssignees.length === 1
              ? "INDIVIDUAL"
              : t.assignmentType === "SEQUENTIAL"
              ? "SEQUENTIAL"
              : "SIMULTANEOUS",
          isPriority: t.isPriority,
          isRecurring: t.isRecurring,
          recurringDayOfWeek: t.isRecurring ? t.recurringDayOfWeek ?? null : null,
          isPerspective: item.restoreMode === "ACTIVE" ? false : t.isPerspective,
          goalId: targetGoalId,
          createdById: createdByLiveId,
        },
      });

      const assignmentsData = uniqueAssignees.map((liveUserId, idx) => {
        const oldAs = t.assignments.find(
          (a) => input.userIdMap[a.userId] === liveUserId || a.userId === liveUserId
        );

        const isArchive = item.restoreMode === "ARCHIVE";
        const statusId = isArchive
          ? "status-done"
          : item.targetStatusId || "status-todo";

        const isBlocked =
          !isArchive && newTask.assignmentType === "SEQUENTIAL" && idx > 0;

        return {
          taskId: newTask.id,
          userId: liveUserId,
          statusId,
          sequenceOrder: newTask.assignmentType === "SEQUENTIAL" ? idx : 0,
          isBlocked,
          stepInstruction: oldAs?.stepInstruction ?? null,
          reportText: item.includeReports ? oldAs?.reportText ?? null : null,
          completedAt: isArchive
            ? oldAs?.completedAt
              ? new Date(oldAs.completedAt)
              : new Date()
            : null,
        };
      });

      await tx.taskAssignment.createMany({ data: assignmentsData });

      if (item.includeComments && t.comments.length > 0) {
        await tx.comment.createMany({
          data: t.comments.map((c) => {
            const authorLiveId = input.userIdMap[c.userId] || session.user.id;
            const oldAuthorName = input.archiveUserNames[c.userId] || "Сотрудник";
            const dateFormatted = c.createdAt ? formatChitaDate(c.createdAt) : "";
            return {
              taskId: newTask.id,
              userId: authorLiveId,
              text: `[Архив • ${oldAuthorName}, ${dateFormatted}]: ${c.text}`,
              createdAt: c.createdAt ? new Date(c.createdAt) : new Date(),
            };
          }),
        });
      }

      return { newTask, assignmentsData };
    });

    importedTasks++;

    if (item.restoreMode === "ACTIVE" && input.notifyAssignees) {
      const deadlineStr = formatChitaDate(finalDeadline);
      for (const as of createdTask.assignmentsData) {
        if (!as.isBlocked) {
          notificationsToSend.push({
            userId: as.userId,
            taskId: createdTask.newTask.id,
            title: createdTask.newTask.title,
            deadlineStr,
          });
        }
      }
    }
  }

  for (const n of notificationsToSend) {
    await notifyUser({
      userId: n.userId,
      text: `Из архива возвращена задача: «${n.title}». Срок: ${n.deadlineStr}.`,
      link: `/app/tasks?taskId=${n.taskId}`,
      emailSubject: `Возвращена задача: ${n.title} | Task Manager`,
      awaitExternal: false,
    }).catch((err) => console.error("Ошибка уведомления при импорте:", err));
  }

  revalidatePath("/app/tasks");
  revalidatePath("/app/dashboard");
  revalidatePath("/app/calendar");

  return {
    createdGoals,
    importedTasks,
    skippedDuplicates,
    errors,
  };
}

// =========================================================================
// 3. ИМПОРТ СПРАВОЧНИКОВ, КОНТЕНТА И КАЛЕНДАРЯ
// =========================================================================

export async function importReferenceTablesAction(input: {
  contacts: ArchiveContact[];
  teambuildings: ArchiveTeambuilding[];
  contentPlans: ArchiveContentPlan[];
  postRequests: ArchivePostRequest[];
  globalFocus?: ArchiveGlobalFocus | null;
  userIdMap: Record<string, string>;
}) {
  const session = await requireAdminSession();

  const stats = {
    contacts: 0,
    teambuildings: 0,
    contentPlans: 0,
    postRequests: 0,
    focusUpdated: false,
  };

  await prisma.$transaction(async (tx) => {
    for (const c of input.contacts) {
      await tx.contact.create({
        data: {
          fullName: c.fullName,
          department: c.department,
          position: c.position,
          phone: c.phone,
          email: c.email,
          notes: c.notes,
        },
      });
      stats.contacts++;
    }

    for (const tb of input.teambuildings) {
      await tx.teambuilding.create({
        data: {
          eventName: tb.eventName,
          date: new Date(tb.date),
          coFinancing: 0,
          participantsCount: tb.participantsCount || 0,
          notes: tb.notes,
        },
      });
      stats.teambuildings++;
    }

    for (const cp of input.contentPlans) {
      const mappedAuthor = cp.authorId ? input.userIdMap[cp.authorId] || session.user.id : null;
      await tx.contentPlan.create({
        data: {
          topic: cp.topic,
          platform: cp.platform,
          publishDate: new Date(cp.publishDate),
          status: cp.status,
          authorId: mappedAuthor,
          mediaMaterial: cp.mediaMaterial,
          notes: cp.notes,
        },
      });
      stats.contentPlans++;
    }

    for (const pr of input.postRequests) {
      const mappedUser = input.userIdMap[pr.userId] || session.user.id;
      await tx.postRequest.create({
        data: {
          topic: pr.topic,
          description: pr.description,
          platform: pr.platform,
          requestedDate: new Date(pr.requestedDate),
          status: pr.status,
          userId: mappedUser,
        },
      });
      stats.postRequests++;
    }

    if (input.globalFocus) {
      await tx.globalFocus.upsert({
        where: { id: "current_focus" },
        update: {
          focusWeek: input.globalFocus.focusWeek,
          staffAttention: input.globalFocus.staffAttention,
          importantNow: input.globalFocus.importantNow,
          updatedById: session.user.id,
        },
        create: {
          id: "current_focus",
          focusWeek: input.globalFocus.focusWeek,
          staffAttention: input.globalFocus.staffAttention,
          importantNow: input.globalFocus.importantNow,
          updatedById: session.user.id,
        },
      });
      stats.focusUpdated = true;
    }
  });

  revalidatePath("/app/tables/contacts");
  revalidatePath("/app/tables/teambuilding");
  revalidatePath("/app/tables/content-plan");
  revalidatePath("/app/tables/post-request");
  revalidatePath("/app/tasks");

  return stats;
}

export async function importCalendarEventsAction(input: {
  events: ArchiveCalendarEvent[];
  userIdMap: Record<string, string>;
}) {
  const session = await requireAdminSession();

  let imported = 0;

  await prisma.$transaction(async (tx) => {
    for (const ev of input.events) {
      const bookedById = input.userIdMap[ev.bookedById] || session.user.id;
      const participantLiveIds = Array.from(
        new Set(
          (ev.participantIds || [])
            .map((oldId) => input.userIdMap[oldId])
            .filter((id): id is string => Boolean(id))
        )
      );

      await tx.calendarEvent.create({
        data: {
          title: ev.title,
          startTime: new Date(ev.startTime),
          endTime: new Date(ev.endTime),
          type: ev.type === "BUSY" || ev.type === "GC" ? ev.type : "FREE",
          description: ev.description,
          bookedById,
          participants:
            participantLiveIds.length > 0
              ? { connect: participantLiveIds.map((id) => ({ id })) }
              : undefined,
        },
      });
      imported++;
    }
  });

  revalidatePath("/app/calendar");
  return { imported };
}

// =========================================================================
// 4. ИМПОРТ ПРОТОКОЛОВ СОВЕЩАНИЙ, ЕЖЕДНЕВНЫХ ОТЧЁТОВ И ОБЩЕГО ЧАТА
// =========================================================================

export async function importProtocolsAction(input: {
  protocols: ArchiveMeetingProtocol[];
  userIdMap: Record<string, string>;
}) {
  const session = await requireAdminSession();

  let imported = 0;
  let skippedDuplicates = 0;

  for (const p of input.protocols) {
    const existing = await prisma.meetingProtocol.findUnique({
      where: { protocolNumber: p.protocolNumber },
      select: { id: true },
    });
    if (existing) {
      skippedDuplicates++;
      continue;
    }

    const chairmanId = input.userIdMap[p.chairmanId] || session.user.id;
    const secretaryId = p.secretaryId ? input.userIdMap[p.secretaryId] || null : null;
    const attendeeLiveIds = Array.from(
      new Set(
        (p.attendeeIds || [])
          .map((oldId) => input.userIdMap[oldId])
          .filter((id): id is string => Boolean(id))
      )
    );

    let validCalendarEventId: string | null = null;
    if (p.calendarEventId) {
      const ev = await prisma.calendarEvent.findUnique({
        where: { id: p.calendarEventId },
        select: { id: true, protocol: { select: { id: true } } },
      });
      if (ev && !ev.protocol) {
        validCalendarEventId = ev.id;
      }
    }

    const status: ProtocolStatus =
      p.status === "DRAFT" || p.status === "ARCHIVED" || p.status === "SIGNED"
        ? p.status
        : "SIGNED";

    await prisma.meetingProtocol.create({
      data: {
        protocolNumber: p.protocolNumber,
        title: p.title,
        meetingDate: new Date(p.meetingDate),
        startTime: p.startTime ? new Date(p.startTime) : null,
        endTime: p.endTime ? new Date(p.endTime) : null,
        location: p.location || "Онлайн-аудиокомната",
        calendarEventId: validCalendarEventId,
        chairmanId,
        secretaryId,
        agenda: p.agenda,
        discussionText: p.discussionText,
        decisionsText: p.decisionsText,
        status,
        attendees:
          attendeeLiveIds.length > 0
            ? { connect: attendeeLiveIds.map((id) => ({ id })) }
            : undefined,
      },
    });
    imported++;
  }

  revalidatePath("/app/protocols");
  return { imported, skippedDuplicates };
}

export async function importDailyReportsAction(input: {
  reports: ArchiveDailyReport[];
  userIdMap: Record<string, string>;
}) {
  await requireAdminSession();

  let imported = 0;
  let skippedDuplicates = 0;
  let skippedUnmapped = 0;

  for (const r of input.reports) {
    const liveUserId = input.userIdMap[r.userId];
    if (!liveUserId) {
      skippedUnmapped++;
      continue;
    }

    const existing = await prisma.dailyReport.findUnique({
      where: {
        userId_dateStr: {
          userId: liveUserId,
          dateStr: r.dateStr,
        },
      },
      select: { id: true },
    });

    if (existing) {
      skippedDuplicates++;
      continue;
    }

    await prisma.dailyReport.create({
      data: {
        userId: liveUserId,
        dateStr: r.dateStr,
        reportDate: new Date(r.reportDate),
        generalComment: r.generalComment ?? "",
        tasksData:
          r.tasksData !== null && r.tasksData !== undefined
            ? (r.tasksData as Prisma.InputJsonValue)
            : undefined,
      },
    });
    imported++;
  }

  revalidatePath("/app/daily-report");
  return { imported, skippedDuplicates, skippedUnmapped };
}

export async function importGeneralMessagesAction(input: {
  messages: ArchiveGeneralMessage[];
  userIdMap: Record<string, string>;
}) {
  const session = await requireAdminSession();

  if (input.messages.length === 0) {
    return { imported: 0, skippedDuplicates: 0 };
  }

  const dates = input.messages
    .map((m) => new Date(m.createdAt).getTime())
    .filter((t) => !Number.isNaN(t));
  const minDate = new Date(Math.min(...dates) - 1000);
  const maxDate = new Date(Math.max(...dates) + 1000);

  const existing = await prisma.generalMessage.findMany({
    where: { createdAt: { gte: minDate, lte: maxDate } },
    select: { userId: true, createdAt: true, text: true },
  });

  const existingKeys = new Set(
    existing.map((e) => `${e.userId}|${e.createdAt.toISOString()}|${e.text}`)
  );

  const toCreate: { userId: string; text: string; createdAt: Date }[] = [];
  let skippedDuplicates = 0;

  for (const m of input.messages) {
    const userId = input.userIdMap[m.userId] || session.user.id;
    const createdAt = new Date(m.createdAt);
    const key = `${userId}|${createdAt.toISOString()}|${m.text}`;
    if (existingKeys.has(key)) {
      skippedDuplicates++;
      continue;
    }
    existingKeys.add(key);
    toCreate.push({ userId, text: m.text, createdAt });
  }

  if (toCreate.length > 0) {
    await prisma.generalMessage.createMany({ data: toCreate });
  }

  revalidatePath("/app/tasks");
  return { imported: toCreate.length, skippedDuplicates };
}