// src/server/actions/users.ts
"use server";

import crypto from "node:crypto";
import prisma from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { notifyUser } from "@/lib/notify";

const LINK_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateRandomLinkCode(length = 6): string {
  let code = "";
  for (let i = 0; i < length; i++) {
    code += LINK_CODE_ALPHABET[crypto.randomInt(0, LINK_CODE_ALPHABET.length)];
  }
  return code;
}

// Автоматическая генерация инициалов
function generateInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  if (parts.length === 1 && parts[0].length > 0) {
    return parts[0].slice(0, 3).toUpperCase();
  }
  return "СОТР";
}

export async function createEmployee(formData: FormData) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  const name = formData.get("name") as string;
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;

  const initialsRaw = formData.get("initials") as string;
  const initials =
    initialsRaw && initialsRaw.trim().length > 0
      ? initialsRaw.trim().slice(0, 5).toUpperCase()
      : generateInitials(name);

  const department = (formData.get("department") as string) || "Основное подразделение";

  // Флаг участия в назначении задач (по умолчанию true)
  const isAssignable = formData.get("isAssignable") !== "false";

  // Настройки каналов уведомлений (по умолчанию true)
  const notifyEmail = formData.get("notifyEmail") !== "false";
  const notifyVk = formData.get("notifyVk") !== "false";

  const reportingPeriodType = (formData.get("reportingPeriodType") as string) || "MONTH";
  const periodStartDateRaw = formData.get("periodStartDate") as string;
  const periodEndDateRaw = formData.get("periodEndDate") as string;

  const periodStartDate = periodStartDateRaw ? new Date(periodStartDateRaw) : null;
  const periodEndDate = periodEndDateRaw ? new Date(periodEndDateRaw) : null;

  // Обязанности сотрудника
  const mainDuties = (formData.get("mainDuties") as string) || "";
  const extraDuties = (formData.get("extraDuties") as string) || "";
  const orderDuties = (formData.get("orderDuties") as string) || "";

  // Права доступа к таблицам
  const canReadSocial = formData.get("canReadSocial") === "true";
  const canWriteSocial = formData.get("canWriteSocial") === "true";
  const canReadTeam = formData.get("canReadTeam") === "true";
  const canWriteTeam = formData.get("canWriteTeam") === "true";
  const canReadContent = formData.get("canReadContent") === "true";
  const canWriteContent = formData.get("canWriteContent") === "true";
  const canReadPost = formData.get("canReadPost") === "true";
  const canWritePost = formData.get("canWritePost") === "true";
  const canReadInfo = formData.get("canReadInfo") === "true";
  const canWriteInfo = formData.get("canWriteInfo") === "true";

  if (!name || !email || !password) {
    throw new Error("ФИО, Email и Пароль обязательны для заполнения");
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
  });

  if (existingUser) {
    throw new Error("Пользователь с таким Email уже зарегистрирован");
  }

  const passwordHash = await bcrypt.hash(password, 10);

  await prisma.$transaction(async (tx) => {
    const newUser = await tx.user.create({
      data: {
        email,
        name,
        passwordHash,
        initials,
        role: "EMPLOYEE",
        department,
        isAssignable,
        notifyEmail,
        notifyVk,
        reportingPeriodType,
        periodStartDate,
        periodEndDate,
        mainDuties: mainDuties.trim(),
        extraDuties: extraDuties.trim(),
        orderDuties: orderDuties.trim(),
      },
    });

    await tx.tableAccess.createMany({
      data: [
        { userId: newUser.id, tableName: "social_passport", canRead: canReadSocial, canWrite: canWriteSocial },
        { userId: newUser.id, tableName: "teambuilding", canRead: canReadTeam, canWrite: canWriteTeam },
        { userId: newUser.id, tableName: "content_plan", canRead: canReadContent, canWrite: canWriteContent },
        { userId: newUser.id, tableName: "post_request", canRead: canReadPost, canWrite: canWritePost },
        { userId: newUser.id, tableName: "info_space", canRead: canReadInfo, canWrite: canWriteInfo },
      ],
    });

    await tx.socialPassport.create({
      data: {
        userId: newUser.id,
        fullName: name,
        department,
        accountUrl: name,
        notes: "",
      },
    });
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/tables/social-passport");
  revalidatePath("/app/tasks");
}

export async function deleteEmployee(userId: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  if (session.user.id === userId) {
    throw new Error("Вы не можете удалить свою собственную учетную запись");
  }

  await prisma.$transaction(async (tx) => {
    await tx.socialPassport.deleteMany({
      where: { userId },
    });

    await tx.user.delete({
      where: { id: userId },
    });
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/tables/social-passport");
  revalidatePath("/app/tasks");
}

export async function updateEmployee(userId: string, formData: FormData) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  const name = formData.get("name") as string;
  const email = formData.get("email") as string;
  const password = formData.get("password") as string;
  const initialsRaw = formData.get("initials") as string;
  const department = (formData.get("department") as string) || "Основное подразделение";

  // Флаг участия в назначении задач
  const isAssignable = formData.get("isAssignable") !== "false";

  // Каналы уведомлений
  const notifyEmail = formData.get("notifyEmail") !== "false";
  const notifyVk = formData.get("notifyVk") !== "false";

  const reportingPeriodType = (formData.get("reportingPeriodType") as string) || "MONTH";
  const periodStartDateRaw = formData.get("periodStartDate") as string;
  const periodEndDateRaw = formData.get("periodEndDate") as string;

  const periodStartDate = periodStartDateRaw ? new Date(periodStartDateRaw) : null;
  const periodEndDate = periodEndDateRaw ? new Date(periodEndDateRaw) : null;

  // Обязанности сотрудника
  const mainDuties = (formData.get("mainDuties") as string) || "";
  const extraDuties = (formData.get("extraDuties") as string) || "";
  const orderDuties = (formData.get("orderDuties") as string) || "";

  const canReadSocial = formData.get("canReadSocial") === "true";
  const canWriteSocial = formData.get("canWriteSocial") === "true";
  const canReadTeam = formData.get("canReadTeam") === "true";
  const canWriteTeam = formData.get("canWriteTeam") === "true";
  const canReadContent = formData.get("canReadContent") === "true";
  const canWriteContent = formData.get("canWriteContent") === "true";
  const canReadPost = formData.get("canReadPost") === "true";
  const canWritePost = formData.get("canWritePost") === "true";
  const canReadInfo = formData.get("canReadInfo") === "true";
  const canWriteInfo = formData.get("canWriteInfo") === "true";

  if (!name || !email) {
    throw new Error("ФИО и Email обязательны для заполнения");
  }

  await prisma.$transaction(async (tx) => {
    const updateData: {
      name: string;
      email: string;
      department: string;
      isAssignable: boolean;
      notifyEmail: boolean;
      notifyVk: boolean;
      reportingPeriodType: string;
      periodStartDate: Date | null;
      periodEndDate: Date | null;
      mainDuties: string;
      extraDuties: string;
      orderDuties: string;
      initials: string;
      passwordHash?: string;
    } = {
      name,
      email,
      department,
      isAssignable,
      notifyEmail,
      notifyVk,
      reportingPeriodType,
      periodStartDate,
      periodEndDate,
      mainDuties: mainDuties.trim(),
      extraDuties: extraDuties.trim(),
      orderDuties: orderDuties.trim(),
      initials:
        initialsRaw && initialsRaw.trim().length > 0
          ? initialsRaw.trim().slice(0, 5).toUpperCase()
          : generateInitials(name),
    };

    if (password && password.trim().length > 0) {
      updateData.passwordHash = await bcrypt.hash(password, 10);
    }

    await tx.user.update({
      where: { id: userId },
      data: updateData,
    });

    const existingPassport = await tx.socialPassport.findFirst({ where: { userId } });
    if (existingPassport) {
      await tx.socialPassport.update({
        where: { id: existingPassport.id },
        data: {
          fullName: name,
          department,
          accountUrl: name,
        },
      });
    } else {
      await tx.socialPassport.create({
        data: {
          userId,
          fullName: name,
          department,
          accountUrl: name,
        },
      });
    }

    const tables = [
      { name: "social_passport", r: canReadSocial, w: canWriteSocial },
      { name: "teambuilding", r: canReadTeam, w: canWriteTeam },
      { name: "content_plan", r: canReadContent, w: canWriteContent },
      { name: "post_request", r: canReadPost, w: canWritePost },
      { name: "info_space", r: canReadInfo, w: canWriteInfo },
    ];

    for (const t of tables) {
      await tx.tableAccess.upsert({
        where: { userId_tableName: { userId, tableName: t.name } },
        update: { canRead: t.r, canWrite: t.w },
        create: { userId, tableName: t.name, canRead: t.r, canWrite: t.w },
      });
    }
  });

  revalidatePath("/app/employees");
  revalidatePath("/app/tables/social-passport");
  revalidatePath("/app/tasks");
}

// =========================================================================
// УПРАВЛЕНИЕ УВЕДОМЛЕНИЯМИ И ПРИВЯЗКОЙ ВКОНТАКТЕ (ТОЛЬКО АДМИНИСТРАТОР)
// =========================================================================

export async function generateVkLinkCode(userId: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 часа

  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateRandomLinkCode(6);
    try {
      await prisma.user.update({
        where: { id: userId },
        data: {
          vkLinkCode: code,
          vkLinkCodeExpiresAt: expiresAt,
        },
      });
      revalidatePath("/app/employees");
      return { code, expiresAt: expiresAt.toISOString() };
    } catch (err: unknown) {
      const prismaCode =
        typeof err === "object" && err !== null && "code" in err
          ? (err as { code?: string }).code
          : undefined;
      if (prismaCode === "P2002" && attempt < 4) continue;
      throw err;
    }
  }

  throw new Error("Не удалось сгенерировать уникальный код, попробуйте ещё раз");
}

export async function unlinkUserVk(userId: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      vkUserId: null,
      vkLinkCode: null,
      vkLinkCodeExpiresAt: null,
    },
  });

  revalidatePath("/app/employees");
  return { success: true };
}

export async function updateUserNotificationChannels(
  userId: string,
  channels: { notifyEmail: boolean; notifyVk: boolean }
) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  await prisma.user.update({
    where: { id: userId },
    data: {
      notifyEmail: channels.notifyEmail,
      notifyVk: channels.notifyVk,
    },
  });

  revalidatePath("/app/employees");
  return { success: true };
}

export async function sendTestNotificationToUser(userId: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав");
  }

  const targetUser = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      vkUserId: true,
      notifyEmail: true,
      notifyVk: true,
    },
  });

  if (!targetUser) {
    throw new Error("Пользователь не найден");
  }

  const res = await notifyUser({
    userId: targetUser.id,
    text: `Тестовое уведомление из Task Manager для ${targetUser.name}. Каналы доставки настроены корректно!`,
    link: "/app/tasks",
    skipInApp: true,
    emailSubject: "Тестовое уведомление | Task Manager",
    emailBadge: "Проверка доставки",
    awaitExternal: true,
  });

  const emailStatus = !targetUser.notifyEmail
    ? "отключён"
    : !targetUser.email
    ? "нет адреса"
    : res.emailResult?.ok
    ? "отправлено ✔"
    : `ошибка (${res.emailResult?.error || "неизвестно"})`;

  const vkStatus = !targetUser.vkUserId
    ? "не привязан"
    : !targetUser.notifyVk
    ? "отключён"
    : res.vkResult?.ok
    ? "отправлено ✔"
    : `ошибка (${res.vkResult?.error || "неизвестно"})`;

  return {
    ok: Boolean(res.emailResult?.ok || res.vkResult?.ok),
    emailStatus,
    vkStatus,
  };
}