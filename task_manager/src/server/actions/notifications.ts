// src/server/actions/notifications.ts
"use server";

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { notifyUser } from "@/lib/notify";

export async function createNotification(
  userId: string,
  text: string,
  link?: string,
  options?: {
    emailSubject?: string;
    vkText?: string;
    taskIdForPresence?: string | null;
  }
) {
  // Экспортируемые функции "use server" доступны как HTTP-endpoint,
  // поэтому без авторизованной сессии уведомления создавать нельзя.
  const session = await getServerSession(authOptions);
  if (!session) return;

  try {
    await notifyUser({
      userId,
      text,
      link,
      emailSubject: options?.emailSubject || "Новое уведомление по задаче | Task Manager",
      emailCtaText: "Открыть задачу на портале",
      vkText: options?.vkText,
      taskIdForPresence: options?.taskIdForPresence,
      awaitExternal: false,
    });
  } catch (error) {
    console.error("Ошибка при создании уведомления:", error);
  }
}

export async function getMyNotifications() {
  const session = await getServerSession(authOptions);
  if (!session) return [];

  return await prisma.notification.findMany({
    where: { userId: session.user.id },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
}

export async function markAsRead(id: string) {
  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  await prisma.notification.updateMany({
    where: { id, userId: session.user.id },
    data: { isRead: true },
  });

  revalidatePath("/app");
}

export async function markAllAsRead() {
  const session = await getServerSession(authOptions);
  if (!session) throw new Error("Вы не авторизованы");

  await prisma.notification.updateMany({
    where: { userId: session.user.id, isRead: false },
    data: { isRead: true },
  });

  revalidatePath("/app");
}