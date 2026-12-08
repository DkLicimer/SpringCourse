// src/app/app/dashboard/DashboardClient.tsx
"use client";

import React, { useState, useTransition, useMemo } from "react";
import {
  FileSpreadsheet,
  TrendingUp,
  AlertTriangle,
  Activity,
  Users,
  Clock,
  Printer,
  CheckCircle2,
  Lock,
  UserCheck,
  CalendarRange,
  Calendar,
  AlertCircle,
  Archive,
  Download,
  Trash2,
  ShieldAlert,
  ShieldCheck,
  CloudUpload,
  X,
} from "lucide-react";
import {
  deleteYearArchiveData,
  getYearArchivePreview,
  type YearArchivePreview,
} from "@/server/actions/archive";
import { useRouter } from "next/navigation";
import {
  APP_TIMEZONE,
  formatChitaDate,
  getChitaStartOfDay,
  getTodayChitaDateStr,
} from "@/lib/date";

const MIN_ARCHIVE_YEAR = 2026;

type Goal = { title: string; color: string };

type Assignment = {
  id: string;
  userId: string;
  statusId: string;
  isBlocked: boolean;
};

type Task = {
  id: string;
  taskNumber?: number;
  title: string;
  createdAt: string;
  deadline: string | null;
  goal: Goal;
  assignments: Assignment[];
};

type Employee = {
  id: string;
  name: string;
  initials: string;
  email: string;
  department?: string | null;
  reportingPeriodType?: string;
  periodStartDate?: string | null;
  periodEndDate?: string | null;
  assignments: {
    id: string;
    statusId: string;
    isBlocked: boolean;
    task: {
      id: string;
      taskNumber?: number;
      title: string;
      deadline: string | null;
      createdAt: string;
    };
  }[];
};

type ArchiveLogItem = {
  id: string;
  year: number;
  actionType: string;
  fileName: string | null;
  checksumSha256: string | null;
  sizeBytes: number | null;
  remoteUploaded: boolean;
  createdAt: string;
  createdBy?: { name: string } | null;
};

interface DashboardClientProps {
  tasks: Task[];
  employees: Employee[];
  archiveLogs?: ArchiveLogItem[];
}

function formatBytes(bytes?: number | null): string {
  if (!bytes || bytes <= 0) return "—";
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} МБ`;
}

function getEmployeePeriodDates(
  type: string = "MONTH",
  customStart?: string | null,
  customEnd?: string | null
): {
  start: Date;
  end: Date;
  label: string;
  typeName: string;
  daysRemaining: number;
  isExpired: boolean;
} {
  const now = new Date();
  let start = new Date();
  let end = new Date();
  let typeName = "Месячный отчет";

  if (type === "MONTH") {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    typeName = "Ежемесячный период";
  } else if (type === "QUARTER") {
    const quarter = Math.floor(now.getMonth() / 3);
    start = new Date(now.getFullYear(), quarter * 3, 1, 0, 0, 0, 0);
    end = new Date(now.getFullYear(), (quarter + 1) * 3, 0, 23, 59, 59, 999);
    typeName = `${quarter + 1}-й квартал`;
  } else if (type === "CUSTOM" && customStart && customEnd) {
    start = new Date(customStart);
    start.setHours(0, 0, 0, 0);
    end = new Date(customEnd);
    end.setHours(23, 59, 59, 999);
    typeName = "Индивидуальный период";
  } else {
    start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
    typeName = "Ежемесячный период";
  }

  const startFormatted = formatChitaDate(start);
  const endFormatted = formatChitaDate(end);
  const label = `${typeName} (${startFormatted} – ${endFormatted})`;

  const msRemaining = end.getTime() - now.getTime();
  const daysRemaining = Math.ceil(msRemaining / (1000 * 60 * 60 * 24));
  const isExpired = daysRemaining < 0;

  return { start, end, label, typeName, daysRemaining, isExpired };
}

export function DashboardClient({
  tasks,
  employees,
  archiveLogs = [],
}: DashboardClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [toast, setToast] = useState<{
    message: string;
    type: "success" | "error" | "info";
  } | null>(null);
  const showToast = (
    message: string,
    type: "success" | "error" | "info" = "success"
  ) => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 6500);
  };

  const [periodMode, setPeriodMode] = useState<
    "employee_period" | "all" | "month" | "quarter"
  >("employee_period");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>("all");

  const currentYear = parseInt(getTodayChitaDateStr().slice(0, 4), 10);
  const availableArchiveYears = useMemo(() => {
    const startYear = Math.max(MIN_ARCHIVE_YEAR, currentYear);
    const count = startYear - MIN_ARCHIVE_YEAR + 1;
    return Array.from({ length: count }, (_, i) => startYear - i);
  }, [currentYear]);

  const [archiveYear, setArchiveYear] = useState<number>(() =>
    currentYear > MIN_ARCHIVE_YEAR ? currentYear - 1 : MIN_ARCHIVE_YEAR
  );
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [cleanupPreview, setCleanupPreview] = useState<YearArchivePreview | null>(
    null
  );
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);
  const [confirmPhraseInput, setConfirmPhraseInput] = useState("");
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [isUploadingOffsite, setIsUploadingOffsite] = useState(false);
  const [sendOffsiteEmailCopy, setSendOffsiteEmailCopy] = useState(true);

  const now = new Date();
  const startOfToday = getChitaStartOfDay();
  const endOfThreeDays = new Date(
    startOfToday.getTime() + 4 * 24 * 60 * 60 * 1000 - 1
  );

  const latestExportForSelectedYear = useMemo(() => {
    return archiveLogs.find(
      (l) =>
        l.year === archiveYear &&
        (l.actionType === "EXPORT" || l.actionType === "OFFSITE_ARCHIVE")
    );
  }, [archiveLogs, archiveYear]);

  const latestOffsiteBackup = useMemo(() => {
    return archiveLogs.find((l) => l.actionType === "OFFSITE_BACKUP");
  }, [archiveLogs]);

  const currentEmployee = useMemo(() => {
    return selectedEmployeeId !== "all"
      ? employees.find((e) => e.id === selectedEmployeeId) || null
      : null;
  }, [selectedEmployeeId, employees]);

  const employeePeriodData = useMemo(() => {
    if (!currentEmployee) return null;
    return getEmployeePeriodDates(
      currentEmployee.reportingPeriodType,
      currentEmployee.periodStartDate,
      currentEmployee.periodEndDate
    );
  }, [currentEmployee]);

  const isDateInSelectedPeriod = (dateStr: string | null) => {
    if (!dateStr) return false;
    const date = new Date(dateStr);

    if (currentEmployee && periodMode === "employee_period" && employeePeriodData) {
      return date >= employeePeriodData.start && date <= employeePeriodData.end;
    }

    if (periodMode === "all") return true;

    if (periodMode === "month") {
      return (
        date.getMonth() === now.getMonth() &&
        date.getFullYear() === now.getFullYear()
      );
    }

    if (periodMode === "quarter") {
      const currentQuarter = Math.floor(now.getMonth() / 3);
      const taskQuarter = Math.floor(date.getMonth() / 3);
      return (
        taskQuarter === currentQuarter &&
        date.getFullYear() === now.getFullYear()
      );
    }

    return true;
  };

  let companyCompletionRate = 0;
  let totalTasksCount = 0;
  let overdueTasksCount = 0;
  let urgentTasksCount = 0;

  let personalActiveCount = 0;
  let personalCompletedCount = 0;
  let personalBlockedCount = 0;

  let personalTasksList: {
    id: string;
    taskNumber?: number;
    title: string;
    createdAt: string;
    deadline: string | null;
    statusName: string;
    statusColor: string;
    isBlocked: boolean;
    isOverdue: boolean;
  }[] = [];

  if (currentEmployee) {
    const periodAssignments = currentEmployee.assignments.filter((as) => {
      const taskObj = tasks.find((t) => t.id === as.task.id);
      if (!taskObj) return false;
      return (
        isDateInSelectedPeriod(taskObj.createdAt) ||
        isDateInSelectedPeriod(taskObj.deadline)
      );
    });

    totalTasksCount = periodAssignments.length;
    personalCompletedCount = periodAssignments.filter(
      (as) => as.statusId === "status-done"
    ).length;
    personalActiveCount = periodAssignments.filter(
      (as) => as.statusId !== "status-done" && !as.isBlocked
    ).length;
    personalBlockedCount = periodAssignments.filter((as) => as.isBlocked).length;

    overdueTasksCount = periodAssignments.filter((as) => {
      if (as.statusId === "status-done" || !as.task.deadline) return false;
      return new Date(as.task.deadline) < startOfToday;
    }).length;

    urgentTasksCount = periodAssignments.filter((as) => {
      if (as.statusId === "status-done" || !as.task.deadline) return false;
      const dl = new Date(as.task.deadline);
      return dl >= startOfToday && dl <= endOfThreeDays;
    }).length;

    companyCompletionRate =
      totalTasksCount > 0
        ? Math.round((personalCompletedCount / totalTasksCount) * 100)
        : 0;

    personalTasksList = periodAssignments.map((as) => {
      const isOverdue =
        as.statusId !== "status-done" &&
        as.task.deadline &&
        new Date(as.task.deadline) < startOfToday;
      let statusName = "В очереди";
      let statusColor = "#64748b";
      if (as.statusId === "status-in-progress") {
        statusName = "В работе";
        statusColor = "#3b82f6";
      } else if (as.statusId === "status-done") {
        statusName = "Исполнено";
        statusColor = "#10b981";
      }

      const taskObj = tasks.find((t) => t.id === as.task.id);

      return {
        id: as.task.id,
        taskNumber: taskObj?.taskNumber || (as.task as { taskNumber?: number }).taskNumber,
        title: as.task.title,
        createdAt: taskObj?.createdAt || as.task.createdAt,
        deadline: as.task.deadline,
        statusName,
        statusColor,
        isBlocked: as.isBlocked,
        isOverdue: !!isOverdue,
      };
    });
  } else {
    const filteredTasks = tasks.filter((t) => isDateInSelectedPeriod(t.createdAt));
    totalTasksCount = filteredTasks.length;

    overdueTasksCount = filteredTasks.filter((task) => {
      if (!task.deadline) return false;
      const isOverdue = new Date(task.deadline) < startOfToday;
      const isNotFinished = task.assignments.some(
        (as) => as.statusId !== "status-done"
      );
      return isOverdue && isNotFinished;
    }).length;

    urgentTasksCount = filteredTasks.filter((task) => {
      if (!task.deadline) return false;
      const dl = new Date(task.deadline);
      const isUpcoming = dl >= startOfToday && dl <= endOfThreeDays;
      const isNotFinished = task.assignments.some(
        (as) => as.statusId !== "status-done"
      );
      return isUpcoming && isNotFinished;
    }).length;

    let totalAssignments = 0;
    let totalCompleted = 0;

    employees.forEach((emp) => {
      const periodAssignments = emp.assignments.filter((as) => {
        const taskObj = tasks.find((t) => t.id === as.task.id);
        return taskObj ? isDateInSelectedPeriod(taskObj.createdAt) : false;
      });
      totalAssignments += periodAssignments.length;
      totalCompleted += periodAssignments.filter(
        (as) => as.statusId === "status-done"
      ).length;
    });

    companyCompletionRate =
      totalAssignments > 0
        ? Math.round((totalCompleted / totalAssignments) * 100)
        : 0;
  }

  const employeeStats = employees.map((emp) => {
    const empPeriod = getEmployeePeriodDates(
      emp.reportingPeriodType,
      emp.periodStartDate,
      emp.periodEndDate
    );

    const periodAssignments = emp.assignments.filter((as) => {
      const taskObj = tasks.find((t) => t.id === as.task.id);
      if (!taskObj) return false;
      const taskDate = new Date(taskObj.createdAt);
      return taskDate >= empPeriod.start && taskDate <= empPeriod.end;
    });

    const total = periodAssignments.length;
    const completed = periodAssignments.filter(
      (as) => as.statusId === "status-done"
    ).length;
    const active = periodAssignments.filter(
      (as) => as.statusId !== "status-done" && !as.isBlocked
    ).length;
    const blocked = periodAssignments.filter((as) => as.isBlocked).length;

    const overdue = periodAssignments.filter((as) => {
      if (as.statusId === "status-done" || !as.task.deadline) return false;
      return new Date(as.task.deadline) < startOfToday;
    }).length;

    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;

    let workloadText = "Свободен";
    let workloadClass = "bg-emerald-50 text-emerald-700 border-emerald-200";
    if (active >= 9) {
      workloadText = "Завал! 🚨";
      workloadClass =
        "bg-rose-100 text-rose-800 border-rose-300 animate-pulse font-black";
    } else if (active >= 6) {
      workloadText = "Высокая";
      workloadClass = "bg-orange-50 text-orange-700 border-orange-200 font-bold";
    } else if (active >= 3) {
      workloadText = "В норме";
      workloadClass = "bg-blue-50 text-blue-700 border-blue-200 font-semibold";
    }

    return {
      id: emp.id,
      name: emp.name,
      initials: emp.initials,
      email: emp.email,
      department: emp.department,
      periodLabel: empPeriod.label,
      daysRemaining: empPeriod.daysRemaining,
      isExpired: empPeriod.isExpired,
      total,
      completed,
      active,
      blocked,
      overdue,
      workloadText,
      workloadClass,
      completionRate: rate,
    };
  });

  const handleExportCSV = () => {
    startTransition(() => {
      let headers: string[] = [];
      let csvRows: (string | number)[][] = [];
      let filename = "";

      const dateStr = formatChitaDate(new Date()).replace(/\./g, "-");

      if (currentEmployee) {
        const periodTitle = employeePeriodData
          ? employeePeriodData.typeName.replace(/\s+/g, "_")
          : "Period";
        filename = `Otchet_${currentEmployee.name.replace(/\s+/g, "_")}_${periodTitle}_${dateStr}.csv`;

        headers = [
          "№ Задачи",
          "Название задачи",
          "Поставлена",
          "Дедлайн",
          "Статус",
          "Просрочена",
          "Заблокирована",
        ];
        csvRows = personalTasksList.map((task) => [
          task.taskNumber ? `№${task.taskNumber}` : `№${task.id.slice(0, 4)}`,
          `"${task.title}"`,
          task.createdAt ? formatChitaDate(task.createdAt) : "—",
          task.deadline ? formatChitaDate(task.deadline) : "Нет срока",
          task.statusName,
          task.isOverdue ? "Да" : "Нет",
          task.isBlocked ? "Да" : "Нет",
        ]);
      } else {
        filename = `Otchet_Kompanii_${periodMode}_${dateStr}.csv`;
        headers = [
          "ФИО сотрудника",
          "Email",
          "Отдел",
          "Отчетный период сотрудника",
          "Всего задач за период",
          "Выполнено",
          "Активно в работе",
          "Просрочено",
          "Заблокировано (в цепочке)",
          "Статус нагрузки",
          "Процент выполнения (%)",
        ];
        csvRows = employeeStats.map((emp) => [
          `"${emp.name}"`,
          emp.email,
          emp.department || "—",
          `"${emp.periodLabel}"`,
          emp.total,
          emp.completed,
          emp.active,
          emp.overdue,
          emp.blocked,
          emp.workloadText.replace("🚨", ""),
          `${emp.completionRate}%`,
        ]);
      }

      const csvContent =
        "\uFEFF" +
        [headers.join(";"), ...csvRows.map((r) => r.join(";"))].join("\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");

      link.setAttribute("href", url);
      link.setAttribute("download", filename);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    });
  };

  const handleDownloadZipArchive = async () => {
    setIsExportingZip(true);
    try {
      const res = await fetch(`/api/archive/export?year=${archiveYear}`);
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Ошибка экспорта (HTTP ${res.status})`);
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `TaskManager_Archive_${archiveYear}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      showToast(
        `Архив за ${archiveYear} год (${formatBytes(blob.size)}) сформирован и скачан!`,
        "success"
      );
      router.refresh();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Не удалось скачать архив";
      showToast(msg, "error");
    } finally {
      setIsExportingZip(false);
    }
  };

  const handleUploadArchiveOffsite = async () => {
    setIsUploadingOffsite(true);
    try {
      const res = await fetch("/api/archive/offsite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          year: archiveYear,
          sendEmailCopy: sendOffsiteEmailCopy,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Ошибка выгрузки (HTTP ${res.status})`);
      }
      showToast(data.message || "Архив загружен на Яндекс.Диск!", "success");
      router.refresh();
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : "Ошибка выгрузки на Яндекс.Диск";
      showToast(msg, "error");
    } finally {
      setIsUploadingOffsite(false);
    }
  };

  const handleOpenCleanupModal = async () => {
    setIsLoadingPreview(true);
    setConfirmPhraseInput("");
    try {
      const preview = await getYearArchivePreview(archiveYear);
      setCleanupPreview(preview);
      setIsDeleteModalOpen(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ошибка предпросмотра очистки";
      showToast(msg, "error");
    } finally {
      setIsLoadingPreview(false);
    }
  };

  const handleExecuteDeleteArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    startTransition(async () => {
      try {
        const res = await deleteYearArchiveData({
          year: archiveYear,
          confirmationPhrase: confirmPhraseInput,
        });

        setIsDeleteModalOpen(false);
        setCleanupPreview(null);
        setConfirmPhraseInput("");
        showToast(res.message, "success");
        router.refresh();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Ошибка удаления архива";
        showToast(msg, "error");
      }
    });
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed bottom-6 left-6 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-2xl border text-xs font-semibold animate-slide-up max-w-xl ${
            toast.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : toast.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-blue-50 border-blue-200 text-blue-800"
          }`}
        >
          {toast.type === "success" && (
            <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
          )}
          {toast.type === "error" && (
            <AlertCircle className="h-4.5 w-4.5 text-rose-600 shrink-0" />
          )}
          {toast.type === "info" && (
            <Clock className="h-4.5 w-4.5 text-blue-600 shrink-0" />
          )}
          <span>{toast.message}</span>
          <button
            onClick={() => setToast(null)}
            className="ml-2 text-slate-400 hover:text-slate-600 cursor-pointer"
          >
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Шапка для печати */}
      <div className="hidden print:block border-b border-slate-300 pb-4 mb-6">
        <h1 className="text-2xl font-bold text-slate-900 uppercase">
          {currentEmployee
            ? `Отчет об эффективности сотрудника: ${currentEmployee.name}`
            : "Общий отчет по эффективности тем и задач"}
        </h1>
        {currentEmployee && employeePeriodData && (
          <p className="text-sm font-bold text-blue-700 mt-1">
            Отчетный период сотрудника: {employeePeriodData.label}
          </p>
        )}
        <p className="text-xs text-slate-500 mt-1">
          Дата формирования отчета: {formatChitaDate(new Date())}
        </p>
      </div>

      {/* Панель селекторов */}
      <div className="flex flex-col sm:flex-row gap-4 items-stretch sm:items-center justify-between print:hidden">
        <div className="flex bg-slate-200/60 p-1 rounded-xl max-w-md border border-slate-200 text-xs font-bold">
          {currentEmployee && (
            <button
              onClick={() => setPeriodMode("employee_period")}
              className={`py-1.5 px-3 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                periodMode === "employee_period"
                  ? "bg-white text-blue-600 shadow-sm"
                  : "text-slate-600 hover:text-slate-800"
              }`}
            >
              <CalendarRange className="h-3.5 w-3.5" />
              <span>Период сотрудника</span>
            </button>
          )}

          <button
            onClick={() => setPeriodMode("all")}
            className={`flex-1 py-1.5 px-3 rounded-lg transition-all cursor-pointer ${
              periodMode === "all"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-800"
            }`}
          >
            Весь период
          </button>
          <button
            onClick={() => setPeriodMode("month")}
            className={`flex-1 py-1.5 px-3 rounded-lg transition-all cursor-pointer ${
              periodMode === "month"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-800"
            }`}
          >
            Месяц
          </button>
          <button
            onClick={() => setPeriodMode("quarter")}
            className={`flex-1 py-1.5 px-3 rounded-lg transition-all cursor-pointer ${
              periodMode === "quarter"
                ? "bg-white text-blue-600 shadow-sm"
                : "text-slate-600 hover:text-slate-800"
            }`}
          >
            Квартал
          </button>
        </div>

        {/* Выбор сотрудника */}
        <div className="flex items-center gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200 shadow-sm max-w-sm">
          <Users className="h-4 w-4 text-slate-400 shrink-0" />
          <select
            value={selectedEmployeeId}
            onChange={(e) => {
              setSelectedEmployeeId(e.target.value);
              if (e.target.value !== "all") {
                setPeriodMode("employee_period");
              } else {
                setPeriodMode("all");
              }
            }}
            className="text-xs font-bold bg-white text-slate-700 focus:outline-none cursor-pointer w-full"
          >
            <option value="all">Все сотрудники (Сводный отчет)</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.name} {emp.department ? `(${emp.department})` : ""}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Карточка периода сотрудника */}
      {currentEmployee && employeePeriodData && (
        <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-slate-50 border border-blue-200 rounded-2xl p-4 shadow-xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600 text-white rounded-xl shadow-xs">
              <CalendarRange className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider bg-blue-100 text-blue-800 px-2 py-0.5 rounded-md">
                  {employeePeriodData.typeName}
                </span>
                <span className="text-xs font-bold text-slate-800">
                  {currentEmployee.name}{" "}
                  {currentEmployee.department &&
                    `• ${currentEmployee.department}`}
                </span>
              </div>
              <div className="text-sm font-black text-slate-900 mt-0.5 flex items-center gap-1.5">
                <Calendar className="h-4 w-4 text-blue-600" />
                <span>{employeePeriodData.label}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-auto">
            {employeePeriodData.isExpired ? (
              <span className="text-xs font-bold text-rose-700 bg-rose-100 border border-rose-200 px-3 py-1 rounded-xl flex items-center gap-1.5">
                <AlertCircle className="h-4 w-4" /> Период завершен
              </span>
            ) : (
              <span className="text-xs font-bold text-blue-700 bg-white border border-blue-200 px-3 py-1 rounded-xl flex items-center gap-1.5 shadow-2xs">
                <Clock className="h-4 w-4 text-blue-600" /> До конца периода:{" "}
                {employeePeriodData.daysRemaining} дн.
              </span>
            )}
          </div>
        </div>
      )}

      {/* Метрики */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 print:grid-cols-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 print:border-slate-300 print:shadow-none">
          <div className="p-3 bg-blue-50 text-blue-600 rounded-xl print:bg-slate-100 print:text-slate-800">
            <TrendingUp className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-black text-slate-800">
              {companyCompletionRate}%
            </div>
            <div className="text-xs text-slate-500 font-semibold mt-0.5">
              {currentEmployee
                ? "Успеваемость за период"
                : "Общая успеваемость"}
            </div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 print:border-slate-300 print:shadow-none">
          <div className="p-3 bg-slate-50 text-slate-600 rounded-xl print:bg-slate-100 print:text-slate-800">
            <Activity className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-black text-slate-800">
              {totalTasksCount}
            </div>
            <div className="text-xs text-slate-500 font-semibold mt-0.5">
              {currentEmployee
                ? "Задач в периоде"
                : "Всего задач в работе"}
            </div>
          </div>
        </div>

        <div
          className={`p-5 rounded-2xl border shadow-sm flex items-center gap-4 print:border-slate-300 print:shadow-none ${
            overdueTasksCount > 0
              ? "bg-red-50/20 border-red-200"
              : "bg-white border-slate-200"
          }`}
        >
          <div
            className={`p-3 rounded-xl ${
              overdueTasksCount > 0
                ? "bg-red-100 text-red-600"
                : "bg-slate-50 text-slate-400"
            }`}
          >
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div>
            <div
              className={`text-2xl font-black ${
                overdueTasksCount > 0 ? "text-red-600" : "text-slate-800"
              }`}
            >
              {overdueTasksCount}
            </div>
            <div className="text-xs text-slate-500 font-semibold mt-0.5">
              Просрочено задач
            </div>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex items-center gap-4 print:border-slate-300 print:shadow-none">
          <div className="p-3 bg-amber-50 text-amber-600 rounded-xl print:bg-slate-100 print:text-slate-800">
            <Clock className="h-6 w-6" />
          </div>
          <div>
            <div className="text-2xl font-black text-slate-800">
              {urgentTasksCount}
            </div>
            <div className="text-xs text-slate-500 font-semibold mt-0.5">
              Горящих (дедлайн ≤ 3 дн.)
            </div>
          </div>
        </div>
      </div>

      {/* БЛОК: ГОДОВОЙ АРХИВ И РЕЗЕРВНОЕ КОПИРОВАНИЕ ДАННЫХ */}
      <div className="bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white rounded-3xl p-6 border border-slate-800 shadow-md space-y-4 print:hidden">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-white/10 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-blue-600 text-white rounded-2xl shadow-xs">
              <Archive className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-black tracking-tight text-white flex items-center gap-2">
                <span>Годовой архив и резервное копирование (Яндекс.Диск + ZIP)</span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Выгрузка календарного года по Чите (1 января – 31 декабря) в ZIP и шифрованная отправка на Яндекс.Диск
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-slate-800/80 px-3 py-1.5 rounded-xl border border-slate-700 self-stretch sm:self-auto">
            <span className="text-[11px] font-bold text-slate-400 uppercase">
              Архивный год:
            </span>
            <select
              value={archiveYear}
              onChange={(e) => setArchiveYear(parseInt(e.target.value, 10))}
              className="bg-transparent text-white font-extrabold text-sm focus:outline-none cursor-pointer"
            >
              {availableArchiveYears.map((y) => (
                <option key={y} value={y} className="bg-slate-900 text-white">
                  {y} год{" "}
                  {y === currentYear - 1
                    ? "(Прошлый)"
                    : y === currentYear
                    ? "(Текущий)"
                    : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-4 pt-1">
          <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
            <div>
              📦 В ZIP включены:{" "}
              <strong className="text-white">snapshot_{archiveYear}.json</strong>{" "}
              (совместим с «Импорт из архива») и таблицы CSV для Excel (задачи,
              ежедневные отчёты, протоколы, календарь, общий чат).
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {latestOffsiteBackup ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/20 border border-blue-400/30 text-blue-200 text-[11px] font-semibold">
                  <CloudUpload className="h-3.5 w-3.5 text-blue-400" />
                  Ночной бэкап БД на Яндекс.Диск:{" "}
                  {new Date(latestOffsiteBackup.createdAt).toLocaleString("ru-RU", {
                    timeZone: APP_TIMEZONE,
                    day: "2-digit",
                    month: "2-digit",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  ({formatBytes(latestOffsiteBackup.sizeBytes)})
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-700/70 border border-slate-600 text-slate-300 text-[11px] font-semibold">
                  <CloudUpload className="h-3.5 w-3.5 text-slate-400" />
                  Регулярный ночной бэкап (Вт/Чт 03:15): пока не фиксировался
                </span>
              )}

              {archiveYear < currentYear && (
                latestExportForSelectedYear ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[11px] font-semibold">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    Архив за {archiveYear} выгружен:{" "}
                    {new Date(
                      latestExportForSelectedYear.createdAt
                    ).toLocaleString("ru-RU", {
                      timeZone: APP_TIMEZONE,
                      day: "2-digit",
                      month: "2-digit",
                      year: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}{" "}
                    ({formatBytes(latestExportForSelectedYear.sizeBytes)})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/30 text-amber-200 text-[11px] font-semibold">
                    <Lock className="h-3.5 w-3.5 text-amber-300" />
                    Для разблокировки очистки сначала выгрузите архив за{" "}
                    {archiveYear} год
                  </span>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={sendOffsiteEmailCopy}
                onChange={(e) => setSendOffsiteEmailCopy(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600"
              />
              <span>
                При отправке на Яндекс.Диск продублировать зашифрованную копию на Email (если ≤ 8 МБ)
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
              <button
                onClick={handleDownloadZipArchive}
                disabled={isExportingZip}
                className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer disabled:bg-blue-800"
              >
                <Download className="h-4 w-4" />
                <span>
                  {isExportingZip
                    ? "Сжатие ZIP..."
                    : `Скачать ZIP (${archiveYear})`}
                </span>
              </button>

              <button
                onClick={handleUploadArchiveOffsite}
                disabled={isUploadingOffsite}
                className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer disabled:bg-emerald-800"
                title="Зашифровать AES-256 и отправить на Яндекс.Диск"
              >
                <CloudUpload className="h-4 w-4" />
                <span>
                  {isUploadingOffsite
                    ? "Отправка..."
                    : `На Яндекс.Диск (${archiveYear})`}
                </span>
              </button>

              {archiveYear < currentYear && (
                <button
                  onClick={handleOpenCleanupModal}
                  disabled={!latestExportForSelectedYear || isLoadingPreview}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-2.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  title={
                    latestExportForSelectedYear
                      ? "Предпросмотр и безопасная очистка завершённых данных"
                      : "Сначала выгрузите архив за этот год"
                  }
                >
                  <Trash2 className="h-4 w-4 text-rose-400" />
                  <span>
                    {isLoadingPreview
                      ? "Подсчёт..."
                      : `Очистить ${archiveYear}`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {archiveLogs.length > 0 && (
          <div className="pt-3 border-t border-white/10">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
              Последние операции архивации и бэкапов
            </div>
            <div className="flex flex-wrap gap-2">
              {archiveLogs.slice(0, 6).map((log) => (
                <div
                  key={log.id}
                  className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-[11px] text-slate-300 flex items-center gap-2"
                >
                  <span className="font-bold text-white">{log.year}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-[9px] font-black uppercase ${
                      log.actionType === "CLEANUP"
                        ? "bg-rose-500/30 text-rose-200"
                        : log.actionType === "OFFSITE_BACKUP" ||
                          log.actionType === "OFFSITE_ARCHIVE"
                        ? "bg-emerald-500/30 text-emerald-200"
                        : "bg-blue-500/30 text-blue-200"
                    }`}
                  >
                    {log.actionType}
                  </span>
                  <span className="text-slate-400">
                    {new Date(log.createdAt).toLocaleDateString("ru-RU", {
                      timeZone: APP_TIMEZONE,
                    })}
                  </span>
                  {log.sizeBytes ? (
                    <span className="text-slate-400">
                      • {formatBytes(log.sizeBytes)}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Таблица аналитики */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm print:border-slate-300 print:shadow-none">
        <div className="p-5 border-b border-slate-200 bg-slate-50 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 print:hidden">
          <h3 className="font-bold text-slate-800 flex items-center gap-2 text-sm sm:text-base">
            {currentEmployee ? (
              <>
                <UserCheck className="h-5 w-5 text-blue-500" />
                Детальный отчет: {currentEmployee.name}
              </>
            ) : (
              <>
                <Users className="h-5 w-5 text-blue-500" />
                Успеваемость и текущая нагрузка сотрудников
              </>
            )}
          </h3>

          <div className="flex gap-2 w-full sm:w-auto">
            <button
              onClick={() => window.print()}
              className="flex-1 flex items-center justify-center gap-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2 rounded-lg text-xs font-bold transition-colors shadow-sm cursor-pointer"
            >
              <Printer className="h-4 w-4 text-blue-600" />
              Печать в PDF
            </button>
            <button
              onClick={handleExportCSV}
              disabled={isPending}
              className="flex-1 flex items-center justify-center gap-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 px-4 py-2 rounded-lg text-xs font-bold transition-colors shadow-sm cursor-pointer disabled:bg-slate-50"
            >
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
              {isPending ? "Экспорт..." : "Экспорт в Excel"}
            </button>
          </div>
        </div>

        {currentEmployee ? (
          <div className="p-6 space-y-4">
            <div className="grid grid-cols-3 gap-3 max-w-md text-xs border border-slate-100 rounded-xl p-3 bg-slate-50/50 print:border-slate-300">
              <div className="flex flex-col gap-0.5">
                <span className="text-slate-400 font-medium">Активных:</span>
                <span className="font-bold text-slate-800">
                  {personalActiveCount}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-slate-400 font-medium">Выполнено:</span>
                <span className="font-bold text-emerald-600">
                  {personalCompletedCount}
                </span>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-slate-400 font-medium">
                  Заблокировано:
                </span>
                <span className="font-bold text-amber-600">
                  {personalBlockedCount}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto print:overflow-visible">
              <table className="min-w-full divide-y divide-slate-200 text-xs sm:text-sm print:divide-slate-300">
                <thead className="bg-slate-50">
                  <tr>
                    <th className="px-6 py-3 text-left font-semibold text-slate-500 uppercase tracking-wider">
                      Задача
                    </th>
                    <th className="px-6 py-3 text-left font-semibold text-slate-500 uppercase tracking-wider">
                      Поставлена
                    </th>
                    <th className="px-6 py-3 text-left font-semibold text-slate-500 uppercase tracking-wider">
                      Дедлайн
                    </th>
                    <th className="px-6 py-3 text-left font-semibold text-slate-500 uppercase tracking-wider">
                      Статус
                    </th>
                    <th className="px-6 py-3 text-left font-semibold text-slate-500 uppercase tracking-wider">
                      Состояние
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white print:divide-slate-300">
                  {personalTasksList.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-6 py-8 text-center text-slate-400 italic"
                      >
                        Задач за данный отчетный период не найдено
                      </td>
                    </tr>
                  ) : (
                    personalTasksList.map((task) => (
                      <tr
                        key={task.id}
                        className="hover:bg-slate-50/30 transition-colors"
                      >
                        <td className="px-6 py-4 font-semibold text-slate-900 leading-snug">
                          <span className="px-2 py-0.5 bg-slate-900 text-white rounded text-[10px] font-black mr-2">
                            № {task.taskNumber || "—"}
                          </span>
                          {task.title}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-slate-600">
                          {task.createdAt
                            ? formatChitaDate(task.createdAt)
                            : "—"}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-slate-700">
                          {task.deadline
                            ? formatChitaDate(task.deadline)
                            : "—"}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span
                            className="px-2.5 py-0.5 rounded-full font-bold text-[10px] text-white"
                            style={{ backgroundColor: task.statusColor }}
                          >
                            {task.statusName}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          {task.isOverdue ? (
                            <span className="text-red-600 font-bold uppercase text-[10px] flex items-center gap-1">
                              <AlertTriangle className="h-3 w-3" /> Просрочена
                            </span>
                          ) : task.isBlocked ? (
                            <span className="text-amber-600 font-bold uppercase text-[10px] flex items-center gap-1">
                              <Lock className="h-3 w-3" /> Заблокирована
                            </span>
                          ) : task.statusName === "Исполнено" ? (
                            <span className="text-emerald-600 font-bold uppercase text-[10px] flex items-center gap-1">
                              <CheckCircle2 className="h-3 w-3" /> Исполнено
                            </span>
                          ) : (
                            <span className="text-blue-600 font-bold uppercase text-[10px] flex items-center gap-1">
                              Активна
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto print:overflow-visible">
            <table className="min-w-full divide-y divide-slate-200 print:divide-slate-300 text-xs sm:text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Сотрудник / Отчетный период
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Всего задач
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Выполнено
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Просрочено
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Загруженность (В работе)
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wider">
                    Успеваемость
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white print:divide-slate-300">
                {employeeStats.map((emp) => (
                  <tr
                    key={emp.id}
                    className="hover:bg-slate-50/50 transition-colors"
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-3">
                        <div className="flex h-8 w-8 rounded-full bg-slate-100 text-slate-700 font-bold items-center justify-center text-xs print:border print:border-slate-300">
                          {emp.initials}
                        </div>
                        <div>
                          <div className="font-semibold text-slate-900">
                            {emp.name}
                          </div>
                          <div className="text-[10px] text-blue-600 font-bold flex items-center gap-0.5 mt-0.5">
                            <CalendarRange className="h-3 w-3" />
                            {emp.periodLabel}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-slate-700 font-semibold">
                      {emp.total}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap font-bold text-emerald-600">
                      {emp.completed}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap font-bold text-red-500">
                      {emp.overdue > 0 ? emp.overdue : "—"}
                    </td>

                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] px-2.5 py-1 rounded-full border font-bold uppercase tracking-wider ${emp.workloadClass}`}
                        >
                          {emp.workloadText} ({emp.active} зад.)
                        </span>
                        {emp.blocked > 0 && (
                          <span className="text-[10px] text-amber-600 font-semibold">
                            +{emp.blocked} ожидает
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="flex items-center gap-3">
                        <div className="w-24 bg-slate-100 rounded-full h-2 overflow-hidden print:hidden">
                          <div
                            className="bg-blue-600 h-2 rounded-full transition-all"
                            style={{ width: `${emp.completionRate}%` }}
                          />
                        </div>
                        <span className="font-bold text-slate-800 text-xs">
                          {emp.completionRate}%
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* МОДАЛЬНОЕ ОКНО ПОДТВЕРЖДЕНИЯ ОЧИСТКИ С ПРЕДПРОСМОТРОМ */}
      {isDeleteModalOpen && cleanupPreview && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl w-full max-w-lg shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-6 py-4 border-b border-slate-200 bg-rose-50 flex justify-between items-center">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-rose-600" />
                <h3 className="text-sm font-black text-rose-950 uppercase tracking-tight">
                  Очистка базы данных за {archiveYear} год
                </h3>
              </div>
              <button
                onClick={() => setIsDeleteModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleExecuteDeleteArchive}
              className="p-6 space-y-4 overflow-y-auto"
              autoComplete="off"
            >
              {cleanupPreview.latestExport && (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-2xl text-[11px] text-emerald-950 space-y-0.5">
                  <div className="font-bold flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
                    Подтверждённая выгрузка архива найдена
                  </div>
                  <div className="text-emerald-800">
                    Файл: <strong>{cleanupPreview.latestExport.fileName}</strong>{" "}
                    ({formatBytes(cleanupPreview.latestExport.sizeBytes)})
                  </div>
                  {cleanupPreview.latestExport.checksumSha256 && (
                    <div className="text-[10px] font-mono text-emerald-700 truncate">
                      SHA-256: {cleanupPreview.latestExport.checksumSha256}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 bg-rose-50/60 border border-rose-200 rounded-2xl space-y-1.5">
                  <div className="font-extrabold text-rose-900 text-[11px] uppercase">
                    Будет удалено из рабочей БД:
                  </div>
                  <ul className="space-y-1 text-rose-950">
                    <li>
                      • Завершённых разовых задач:{" "}
                      <strong>{cleanupPreview.toDelete.completedTasksCount}</strong>
                    </li>
                    <li>
                      • Ежедневных отчётов:{" "}
                      <strong>{cleanupPreview.toDelete.dailyReportsCount}</strong>
                    </li>
                    <li>
                      • Протоколов совещаний:{" "}
                      <strong>{cleanupPreview.toDelete.protocolsCount}</strong>
                    </li>
                    <li>
                      • Прошедших событий календаря:{" "}
                      <strong>{cleanupPreview.toDelete.calendarEventsCount}</strong>
                    </li>
                    <li>
                      • Сообщений общего чата:{" "}
                      <strong>{cleanupPreview.toDelete.generalMessagesCount}</strong>
                    </li>
                    <li>
                      • Старых уведомлений:{" "}
                      <strong>{cleanupPreview.toDelete.notificationsCount}</strong>
                    </li>
                  </ul>
                </div>

                <div className="p-3.5 bg-emerald-50/60 border border-emerald-200 rounded-2xl space-y-1.5">
                  <div className="font-extrabold text-emerald-900 text-[11px] uppercase">
                    Останутся для работы:
                  </div>
                  <ul className="space-y-1 text-emerald-950">
                    <li>
                      • Незавершённых задач ({archiveYear} г.):{" "}
                      <strong>{cleanupPreview.toKeep.unfinishedTasksCount}</strong>
                    </li>
                    <li>
                      • Регулярных задач:{" "}
                      <strong>{cleanupPreview.toKeep.recurringTasksCount}</strong>
                    </li>
                    <li>
                      • Задач на перспективу:{" "}
                      <strong>{cleanupPreview.toKeep.perspectiveTasksCount}</strong>
                    </li>
                    <li>• Сотрудники, анкеты, права, темы</li>
                    <li>• Контент-план, Заявки, Тимбилдинг</li>
                    <li>• Справочник контактов, ИНФО</li>
                  </ul>
                </div>
              </div>

              <div className="space-y-1 pt-1">
                <label className="block text-xs font-bold text-slate-800">
                  Для подтверждения введите фразу:{" "}
                  <span className="text-rose-600 font-black tracking-wider select-all">
                    УДАЛИТЬ {archiveYear}
                  </span>
                </label>
                <input
                  type="text"
                  required
                  placeholder={`УДАЛИТЬ ${archiveYear}`}
                  value={confirmPhraseInput}
                  onChange={(e) => setConfirmPhraseInput(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold focus:outline-none focus:border-rose-500 text-slate-900"
                />
              </div>

              <div className="flex gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(false)}
                  className="flex-1 px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={
                    isPending ||
                    confirmPhraseInput.trim() !== `УДАЛИТЬ ${archiveYear}`
                  }
                  className="flex-1 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>
                    {isPending ? "Очистка..." : "Подтвердить очистку"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}