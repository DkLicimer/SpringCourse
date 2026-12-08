// src/app/app/employees/page.tsx
import React from "react";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { EmployeesClient } from "./EmployeesClient";

export default async function EmployeesPage() {
  const session = await getServerSession(authOptions);

  if (!session || session.user.role !== "ADMIN") {
    redirect("/app");
  }

  const users = await prisma.user.findMany({
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      name: true,
      initials: true,
      role: true,
      department: true,
      isAssignable: true,
      isExternal: true,
      vkUserId: true,
      vkLinkCode: true,
      vkLinkCodeExpiresAt: true,
      notifyEmail: true,
      notifyVk: true,
      reportingPeriodType: true,
      periodStartDate: true,
      periodEndDate: true,
      mainDuties: true,
      extraDuties: true,
      orderDuties: true,
      tableAccesses: true,
    },
  });

  const envGroupUrl = process.env.VK_GROUP_URL?.trim();
  const envGroupId = process.env.VK_GROUP_ID?.trim();
  const vkGroupUrl = envGroupUrl || (envGroupId ? `https://vk.com/club${envGroupId}` : "");

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <div className="flex justify-between items-center">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">Управление сотрудниками</h2>
          <p className="text-slate-500 text-sm">
            Создание сотрудников, распределение обязанностей, прав на таблицы и настройка уведомлений (Email / VK)
          </p>
        </div>
      </div>

      <EmployeesClient
        initialUsers={JSON.parse(JSON.stringify(users))}
        currentUserId={session.user.id}
        vkGroupUrl={vkGroupUrl}
      />
    </div>
  );
}