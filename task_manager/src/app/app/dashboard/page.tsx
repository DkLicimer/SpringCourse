// src/app/app/dashboard/page.tsx
import React from "react";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { DashboardClient } from "./DashboardClient";

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);

  if (!session || session.user.role !== "ADMIN") {
    redirect("/app");
  }

  const [tasks, employees, archiveLogs] = await Promise.all([
    prisma.task.findMany({
      include: {
        goal: true,
        assignments: {
          include: {
            status: true,
          },
        },
      },
    }),
    prisma.user.findMany({
      where: { role: "EMPLOYEE" },
      include: {
        assignments: {
          include: {
            task: true,
            status: true,
          },
        },
      },
    }),
    prisma.archiveLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 30,
      include: {
        createdBy: { select: { name: true } },
      },
    }),
  ]);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-800">Аналитика и отчетность</h2>
        <p className="text-slate-500 text-sm">
          Сводная статистика успеваемости сотрудников по темам и задачам
        </p>
      </div>

      <DashboardClient
        tasks={JSON.parse(JSON.stringify(tasks))}
        employees={JSON.parse(JSON.stringify(employees))}
        archiveLogs={JSON.parse(JSON.stringify(archiveLogs))}
      />
    </div>
  );
}