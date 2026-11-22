// src/app/app/layout.tsx
import React from "react";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { AppShell } from "@/components/AppShell";
import { UrgentTasksWidget } from "@/components/UrgentTasksWidget";

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession(authOptions);

  // Если не авторизован — отправляем на вход
  if (!session) {
    redirect("/login");
  }

  const [meetingUsers, meetingGoals] = await Promise.all([
    prisma.user.findMany({
      where: { role: "EMPLOYEE", isAssignable: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, initials: true },
    }),
    prisma.goal.findMany({
      orderBy: { createdAt: "desc" },
      select: { id: true, title: true, color: true },
    }),
  ]);

  return (
    <AppShell
      sessionUser={session.user}
      meetingUsers={meetingUsers}
      meetingGoals={meetingGoals}
    >
      {children}
      <UrgentTasksWidget />
    </AppShell>
  );
}