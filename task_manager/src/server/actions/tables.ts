// src/server/actions/tables.ts
"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { formatChitaDate } from "@/lib/date";
import { escapeHtml, getAppUrl } from "@/lib/mail";
import { notifyUser } from "@/lib/notify";

// Проверка прав доступа сотрудника к таблицам в реальном времени
async function verifyAccess(tableName: string, action: "read" | "write"): Promise<boolean> {
  const session = await getServerSession(authOptions);
  if (!session) return false;

  if (session.user.role === "ADMIN") return true;

  const access = await prisma.tableAccess.findUnique({
    where: {
      userId_tableName: {
        userId: session.user.id,
        tableName,
      },
    },
  });

  if (!access) return false;

  return action === "write" ? access.canWrite : access.canRead;
}

// =========================================================================
// 1. СПРАВОЧНИК КОНТАКТОВ
// =========================================================================

export async function createContact(formData: FormData) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только администратор может добавлять контакты");
  }

  const fullName = formData.get("fullName") as string;
  const department = formData.get("department") as string;
  const position = formData.get("position") as string;
  const phone = formData.get("phone") as string;
  const email = formData.get("email") as string;
  const notes = formData.get("notes") as string;

  if (!fullName || !department || !position) {
    throw new Error("ФИО, подразделение и должность обязательны для заполнения");
  }

  await prisma.contact.create({
    data: { fullName, department, position, phone, email, notes },
  });

  revalidatePath("/app/tables/contacts");
}

export async function deleteContact(id: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только администратор может удалять контакты");
  }

  await prisma.contact.delete({ where: { id } });
  revalidatePath("/app/tables/contacts");
}

// =========================================================================
// 2. ЗАЯВКИ НА ПОСТЫ И КОНТЕНТ-ПЛАН
// =========================================================================

export async function createPostRequest(formData: FormData) {
  const hasAccess = await verifyAccess("post_request", "write");
  if (!hasAccess) throw new Error("У вас нет прав для подачи заявок на публикации");

  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  const topic = formData.get("topic") as string;
  const description = formData.get("description") as string;
  const platform = formData.get("platform") as string;
  const requestedDate = formData.get("requestedDate") as string;

  if (!topic || !description || !platform || !requestedDate) {
    throw new Error("Заполните все поля заявки");
  }

  await prisma.postRequest.create({
    data: {
      topic,
      description,
      platform,
      requestedDate: new Date(requestedDate),
      userId: session.user.id,
    },
  });

  revalidatePath("/app/tables/post-request");
}

export async function approvePostRequest(requestId: string) {
  const hasAccess = await verifyAccess("content_plan", "write");
  if (!hasAccess) throw new Error("У вас нет прав на одобрение и перенос заявок в Контент-План");

  const request = await prisma.postRequest.findUnique({
    where: { id: requestId },
  });

  if (!request) throw new Error("Заявка не найдена");
  if (request.status !== "PENDING") throw new Error("Заявка уже обработана");

  await prisma.$transaction(async (tx) => {
    await tx.contentPlan.create({
      data: {
        topic: request.topic,
        platform: request.platform,
        publishDate: request.requestedDate,
        status: "Черновик",
        authorId: request.userId,
        notes: request.description,
      },
    });

    await tx.postRequest.update({
      where: { id: requestId },
      data: { status: "APPROVED" },
    });
  });

  revalidatePath("/app/tables/post-request");
  revalidatePath("/app/tables/content-plan");
}

export async function rejectPostRequest(requestId: string) {
  const hasAccess = await verifyAccess("content_plan", "write");
  if (!hasAccess) throw new Error("У вас нет прав на отклонение заявок");

  await prisma.postRequest.update({
    where: { id: requestId },
    data: { status: "REJECTED" },
  });

  revalidatePath("/app/tables/post-request");
}

export async function deleteContentPlanRow(id: string) {
  const hasAccess = await verifyAccess("content_plan", "write");
  if (!hasAccess) throw new Error("У вас нет прав на удаление записей из Контент-Плана");

  await prisma.contentPlan.delete({ where: { id } });
  revalidatePath("/app/tables/content-plan");
}

export async function createContentPlanRow(formData: FormData) {
  const hasAccess = await verifyAccess("content_plan", "write");
  if (!hasAccess) throw new Error("У вас нет прав для прямого добавления записей в Контент-План");

  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  const topic = formData.get("topic") as string;
  const platform = formData.get("platform") as string;
  const publishDate = formData.get("publishDate") as string;
  const status = (formData.get("status") as string) || "Черновик";
  const notes = formData.get("notes") as string;
  const mediaMaterial = (formData.get("mediaMaterial") as string) || null;

  if (!topic || !platform || !publishDate) {
    throw new Error("Тема, площадка и дата обязательны для заполнения");
  }

  await prisma.contentPlan.create({
    data: {
      topic,
      platform,
      publishDate: new Date(publishDate),
      status,
      authorId: session.user.id,
      notes,
      mediaMaterial,
    },
  });

  revalidatePath("/app/tables/content-plan");
}

// =========================================================================
// 3. ТАБЛИЦА «СОСТАВ КОЛЛЕКТИВА»
// =========================================================================

export async function createSocialPassportRow(formData: FormData) {
  const hasAccess = await verifyAccess("social_passport", "write");
  if (!hasAccess) throw new Error("У вас нет прав для добавления данных в эту таблицу");

  const fullName = formData.get("fullName") as string;
  const department = formData.get("department") as string;
  const position = formData.get("position") as string;
  const mobilePhone = formData.get("mobilePhone") as string;
  const workPhone = formData.get("workPhone") as string;
  const birthDateRaw = formData.get("birthDate") as string;
  const maritalStatus = formData.get("maritalStatus") as string;
  const livingAddress = formData.get("livingAddress") as string;
  const hasOwnHousing = formData.get("hasOwnHousing") as string;
  const childrenInfo = formData.get("childrenInfo") as string;
  const hobbies = formData.get("hobbies") as string;
  const achievements = formData.get("achievements") as string;
  const preferredGifts = formData.get("preferredGifts") as string;
  const notes = formData.get("notes") as string;

  if (!fullName || !department) {
    throw new Error("ФИО и Подразделение обязательны для заполнения");
  }

  const birthDate = birthDateRaw ? new Date(birthDateRaw) : null;

  await prisma.socialPassport.create({
    data: {
      fullName,
      department,
      position,
      mobilePhone,
      workPhone,
      birthDate,
      maritalStatus,
      livingAddress,
      hasOwnHousing,
      childrenInfo,
      hobbies,
      achievements,
      preferredGifts,
      accountUrl: fullName,
      notes,
    },
  });

  revalidatePath("/app/tables/social-passport");
}

export async function updateSocialPassportRow(id: string, formData: FormData) {
  const hasAccess = await verifyAccess("social_passport", "write");
  if (!hasAccess) throw new Error("У вас нет прав для изменения данных в этой таблице");

  const fullName = formData.get("fullName") as string;
  const department = formData.get("department") as string;
  const position = formData.get("position") as string;
  const mobilePhone = formData.get("mobilePhone") as string;
  const workPhone = formData.get("workPhone") as string;
  const birthDateRaw = formData.get("birthDate") as string;
  const maritalStatus = formData.get("maritalStatus") as string;
  const livingAddress = formData.get("livingAddress") as string;
  const hasOwnHousing = formData.get("hasOwnHousing") as string;
  const childrenInfo = formData.get("childrenInfo") as string;
  const hobbies = formData.get("hobbies") as string;
  const achievements = formData.get("achievements") as string;
  const preferredGifts = formData.get("preferredGifts") as string;
  const notes = formData.get("notes") as string;

  if (!fullName || !department) {
    throw new Error("ФИО и Подразделение обязательны для заполнения");
  }

  const birthDate = birthDateRaw ? new Date(birthDateRaw) : null;

  await prisma.socialPassport.update({
    where: { id },
    data: {
      fullName,
      department,
      position,
      mobilePhone,
      workPhone,
      birthDate,
      maritalStatus,
      livingAddress,
      hasOwnHousing,
      childrenInfo,
      hobbies,
      achievements,
      preferredGifts,
      accountUrl: fullName,
      notes,
    },
  });

  revalidatePath("/app/tables/social-passport");
}

export async function deleteSocialPassportRow(id: string) {
  const hasAccess = await verifyAccess("social_passport", "write");
  if (!hasAccess) throw new Error("У вас нет прав для удаления данных из этой таблицы");

  await prisma.socialPassport.delete({ where: { id } });
  revalidatePath("/app/tables/social-passport");
}

// =========================================================================
// 4. ТАБЛИЦА «МЕРОПРИЯТИЯ ДДМ» (РЕДАКТИРОВАНИЕ И РАССЫЛКА EMAIL + VK)
// =========================================================================

export async function createTeambuildingRow(formData: FormData) {
  const hasAccess = await verifyAccess("teambuilding", "write");
  if (!hasAccess) throw new Error("У вас нет прав для добавления данных в эту таблицу");

  const eventName = formData.get("eventName") as string;
  const date = formData.get("date") as string;
  const coFinancing = parseFloat(formData.get("coFinancing") as string) || 0.0;
  const personalFunds = (formData.get("personalFunds") as string) || null;
  const participantsCount = parseInt(formData.get("participantsCount") as string) || 0;
  const notes = formData.get("notes") as string;
  const isRecurring = formData.get("isRecurring") === "true";
  const recurringDayOfWeekRaw = formData.get("recurringDayOfWeek") as string;
  const recurringWeeksRaw = formData.get("recurringWeeks") as string;

  if (!eventName || !date) {
    throw new Error("Название мероприятия и дата обязательны");
  }

  const recurringDayOfWeek = recurringDayOfWeekRaw ? parseInt(recurringDayOfWeekRaw) : null;
  const recurringWeeks = recurringWeeksRaw ? parseInt(recurringWeeksRaw) : null;

  // Пункт 6/9: Еженедельные мероприятия — создаём запись на каждую неделю
  const startDate = new Date(date);
  const eventsToCreate = [];

  if (isRecurring && recurringDayOfWeek && recurringWeeks && recurringWeeks > 0) {
    // Защитный лимит: не более 52 недель (год)
    const maxWeeks = Math.min(recurringWeeks, 52);
    let currentDate = new Date(startDate);

    // Находим ближайший recurringDayOfWeek от startDate
    const startDayOfWeek = currentDate.getDay(); // 0 = Вс, 1 = Пн, ..., 6 = Сб
    // recurringDayOfWeek: 1 = ПН, ..., 7 = ВС
    const targetDayOfWeek = recurringDayOfWeek === 7 ? 0 : recurringDayOfWeek; // конвертируем в JS getDay() формат

    let daysToAdd = targetDayOfWeek - startDayOfWeek;
    if (daysToAdd <= 0) daysToAdd += 7;

    currentDate.setDate(currentDate.getDate() + daysToAdd);

    for (let i = 0; i < maxWeeks; i++) {
      const eventDate = new Date(currentDate);
      eventsToCreate.push({
        eventName: i === 0 ? eventName : `${eventName} (неделя ${i + 1})`,
        date: eventDate,
        coFinancing,
        personalFunds,
        participantsCount,
        notes,
        isRecurring: true,
        recurringDayOfWeek,
        recurringWeeks: maxWeeks,
      });
      currentDate.setDate(currentDate.getDate() + 7);
    }
  } else {
    eventsToCreate.push({
      eventName,
      date: startDate,
      coFinancing,
      personalFunds,
      participantsCount,
      notes,
      isRecurring: false,
      recurringDayOfWeek: null,
      recurringWeeks: null,
    });
  }

  await prisma.$transaction(
    eventsToCreate.map((ev) =>
      prisma.teambuilding.create({
        data: {
          eventName: ev.eventName,
          date: ev.date,
          coFinancing: ev.coFinancing,
          personalFunds: ev.personalFunds,
          participantsCount: ev.participantsCount,
          notes: ev.notes,
          isRecurring: ev.isRecurring,
          recurringDayOfWeek: ev.recurringDayOfWeek,
          recurringWeeks: ev.recurringWeeks,
        },
      })
    )
  );

  revalidatePath("/app/tables/teambuilding");
}

export async function updateTeambuildingRow(id: string, formData: FormData) {
  const hasAccess = await verifyAccess("teambuilding", "write");
  if (!hasAccess) throw new Error("У вас нет прав для редактирования данных в этой таблице");

  const eventName = formData.get("eventName") as string;
  const date = formData.get("date") as string;
  const coFinancing = parseFloat(formData.get("coFinancing") as string) || 0.0;
  const personalFunds = (formData.get("personalFunds") as string) || null;
  const participantsCount = parseInt(formData.get("participantsCount") as string) || 0;
  const notes = formData.get("notes") as string;
  const isLocked = formData.get("isLocked") === "true";
  const isArchived = formData.get("isArchived") === "true";
  const isRecurring = formData.get("isRecurring") === "true";
  const recurringDayOfWeekRaw = formData.get("recurringDayOfWeek") as string;
  const recurringWeeksRaw = formData.get("recurringWeeks") as string;

  if (!eventName || !date) {
    throw new Error("Название мероприятия и дата обязательны");
  }

  const recurringDayOfWeek = recurringDayOfWeekRaw ? parseInt(recurringDayOfWeekRaw) : null;
  const recurringWeeks = recurringWeeksRaw ? parseInt(recurringWeeksRaw) : null;

  await prisma.teambuilding.update({
    where: { id },
    data: {
      eventName,
      date: new Date(date),
      coFinancing,
      personalFunds,
      participantsCount,
      notes,
      isLocked,
      isArchived,
      isRecurring,
      recurringDayOfWeek,
      recurringWeeks,
    },
  });

  revalidatePath("/app/tables/teambuilding");
}

export async function deleteTeambuildingRow(id: string) {
  const hasAccess = await verifyAccess("teambuilding", "write");
  if (!hasAccess) throw new Error("У вас нет прав для удаления данных из этой таблицы");

  await prisma.teambuilding.delete({ where: { id } });
  revalidatePath("/app/tables/teambuilding");
}

// Пункт 10: Архивирование мероприятия (можно читать, нельзя изменять)
export async function archiveTeambuildingRow(id: string) {
  const hasAccess = await verifyAccess("teambuilding", "write");
  if (!hasAccess) throw new Error("У вас нет прав для архивирования мероприятия");

  await prisma.teambuilding.update({
    where: { id },
    data: { isArchived: true, isLocked: true },
  });

  revalidatePath("/app/tables/teambuilding");
  return { success: true };
}

// Пункт 10: Разархивирование мероприятия
export async function unarchiveTeambuildingRow(id: string) {
  const hasAccess = await verifyAccess("teambuilding", "write");
  if (!hasAccess) throw new Error("У вас нет прав для разархивирования мероприятия");

  await prisma.teambuilding.update({
    where: { id },
    data: { isArchived: false, isLocked: false },
  });

  revalidatePath("/app/tables/teambuilding");
  return { success: true };
}

// Пункт 11: Подтверждение/отказ участия сотрудника в мероприятии (с причиной при отказе)
export async function respondToEventInvitation(eventId: string, userId: string, status: "CONFIRMED" | "DECLINED", reason?: string) {
  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  const participation = await prisma.eventParticipation.findUnique({
    where: {
      eventId_userId: { eventId, userId },
    },
  });

  if (!participation) {
    throw new Error("Приглашение на мероприятие не найдено");
  }

  if (participation.status !== "PENDING") {
    throw new Error("Вы уже ответили на это приглашение");
  }

  const now = new Date();
  if (now > participation.expiresAt) {
    throw new Error("Срок ответа на приглашение истек");
  }

  await prisma.eventParticipation.update({
    where: { id: participation.id },
    data: {
      status,
      reason: status === "DECLINED" ? (reason || null) : null,
      respondedAt: now,
    },
  });

  revalidatePath("/app/tables/teambuilding");
  return { success: true };
}

// Рассылка оповещения в портал, Email и VK всем сотрудникам
export async function sendTeambuildingEmailBlast(id: string) {
  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  const hasAccess = await verifyAccess("teambuilding", "write");
  if (!hasAccess) throw new Error("У вас нет прав для рассылки уведомлений");

  const event = await prisma.teambuilding.findUnique({
    where: { id },
  });

  if (!event) throw new Error("Мероприятие не найдено");

  const users = await prisma.user.findMany({
    select: { id: true },
  });

  const appUrl = getAppUrl();
  const eventDateFormatted = formatChitaDate(event.date);
  const safeName = escapeHtml(event.eventName);
  const safeDate = escapeHtml(eventDateFormatted);
  const safeNotes = event.notes ? escapeHtml(event.notes) : "";

  const bodyHtml = `
    <p style="font-size: 14px; line-height: 1.6; margin-top: 0;">Приглашаем вас принять участие в мероприятии командообразования:</p>
    <table style="width: 100%; border-collapse: collapse; margin: 15px 0; font-size: 14px;">
      <tr>
        <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b; width: 150px;">Мероприятие:</td>
        <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: bold; color: #0f172a;">${safeName}</td>
      </tr>
      <tr>
        <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">Дата проведения:</td>
        <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; font-weight: bold; color: #2563eb;">${safeDate}</td>
      </tr>
      ${
        safeNotes
          ? `<tr>
              <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #64748b;">Детали / Место:</td>
              <td style="padding: 8px 0; border-bottom: 1px solid #f1f5f9; color: #0f172a;">${safeNotes}</td>
            </tr>`
          : ""
      }
    </table>
  `;

  const vkText = `🎉 Корпоративное мероприятие: «${event.eventName}»\nДата: ${eventDateFormatted}${
    event.notes ? `\nДетали: ${event.notes}` : ""
  }\n\n🔗 ${appUrl}/app/tables/teambuilding`;

  let deliveredCount = 0;
  let failedCount = 0;

  for (const user of users) {
    const res = await notifyUser({
      userId: user.id,
      text: `Корпоративное мероприятие: «${event.eventName}» состоится ${eventDateFormatted}.`,
      link: "/app/tables/teambuilding",
      skipInApp: user.id === session.user.id,
      emailSubject: `Приглашение на мероприятие: «${event.eventName}» | Командообразование`,
      emailBadge: "Командообразование",
      emailBodyHtml: bodyHtml,
      emailCtaText: "Открыть в портале",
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
    throw new Error("Не удалось доставить оповещение. Проверьте настройки SMTP и VK в .env.");
  }

  return { success: true, deliveredCount, failedCount };
}

// =========================================================================
// 5. ТАБЛИЦА «ИНФОПРОСТРАНСТВО»
// =========================================================================

export async function createInfoSpaceRow(formData: FormData) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только администратор может добавлять записи в ИНФОпространство");
  }

  const fullName = formData.get("fullName") as string;
  const email = formData.get("email") as string;
  const notes = formData.get("notes") as string;

  if (!fullName || !email) {
    throw new Error("ФИО и электронный адрес обязательны для заполнения");
  }

  await prisma.infoSpace.create({
    data: { fullName, email, notes },
  });

  revalidatePath("/app/tables/info-space");
}

export async function deleteInfoSpaceRow(id: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только администратор может удалять записи");
  }

  await prisma.infoSpace.delete({ where: { id } });
  revalidatePath("/app/tables/info-space");
}