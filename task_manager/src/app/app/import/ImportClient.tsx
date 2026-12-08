// src/app/app/import/ImportClient.tsx
"use client";

import React, { useState, useTransition, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  ArchiveMeetingProtocol,
  ArchiveSnapshot,
  ArchiveTask,
  LiveDbContext,
  MatchKind,
  findCalendarMatch,
  findContentPlanMatch,
  findContactMatch,
  findPassportMatch,
  findPostRequestMatch,
  findTeambuildingMatch,
  getPassportDiffFields,
  matchArchiveGoal,
  matchArchiveTask,
  matchArchiveUser,
} from "@/lib/archiveImportTypes";
import {
  getLiveImportContext,
  importCalendarEventsAction,
  importDailyReportsAction,
  importGeneralMessagesAction,
  importGoalsAndTasksAction,
  importProtocolsAction,
  importReferenceTablesAction,
  importUsersAndPassportsAction,
  PassportImportItem,
  UserImportDecision,
} from "@/server/actions/archiveImport";
import { APP_TIMEZONE, formatChitaDate, getTodayChitaDateStr } from "@/lib/date";
import {
  Upload,
  Users,
  CheckSquare,
  Table,
  Calendar,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Search,
  Eye,
  X,
  Copy,
  RefreshCw,
  ArrowRight,
  Sparkles,
  MessageSquare,
  FileCheck2,
  Clock,
  FileText,
  CalendarCheck,
  Archive,
} from "lucide-react";

interface ImportClientProps {
  initialLiveContext: LiveDbContext;
}

type TabKey = "users" | "tasks" | "tables" | "calendar" | "records";

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 10; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function getDefaultDeadlineStr(daysAhead = 3): string {
  const d = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "11";
  const day = parts.find((p) => p.type === "day")?.value ?? "25";
  return `${y}-${m}-${day}`;
}

function formatChitaDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleString("ru-RU", {
    timeZone: APP_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getSnapshotArchiveLabel(snap: ArchiveSnapshot | null): string {
  if (!snap) return "10.10.2026";
  if (snap.archiveYear) return String(snap.archiveYear);
  if (snap.snapshotDate) {
    const formatted = formatChitaDate(snap.snapshotDate);
    if (formatted && formatted !== "—") return formatted;
  }
  return "10.10.2026";
}

function MatchBadge({ kind, reason }: { kind: MatchKind; reason?: string }) {
  if (kind === "EXACT") {
    return (
      <span
        title={reason}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 border border-blue-200"
      >
        Уже есть
      </span>
    );
  }
  if (kind === "SIMILAR") {
    return (
      <span
        title={reason}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300"
      >
        <AlertTriangle className="h-3 w-3 text-amber-700" /> Похожее в базе
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
      Новое
    </span>
  );
}

export function ImportClient({ initialLiveContext }: ImportClientProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [liveContext, setLiveContext] = useState<LiveDbContext>(initialLiveContext);
  const [snapshot, setSnapshot] = useState<ArchiveSnapshot | null>(null);
  const [fileName, setFileName] = useState<string>("");
  const [activeTab, setActiveTab] = useState<TabKey>("users");

  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 5000);
  };

  const [userIdMap, setUserIdMap] = useState<Record<string, string>>({});
  const [userDecisions, setUserDecisions] = useState<Record<string, UserImportDecision>>({});
  const [passportItems, setPassportItems] = useState<Record<string, PassportImportItem>>({});

  // Темы и задачи
  const [goalDecisions, setGoalDecisions] = useState<
    Record<string, { mode: "LINK" | "CREATE"; targetLiveGoalId?: string }>
  >({});
  const [selectedTaskIds, setSelectedTaskIds] = useState<Record<string, boolean>>({});
  const [taskOverrides, setTaskOverrides] = useState<
    Record<string, { restoreMode: "ACTIVE" | "ARCHIVE"; newDeadline: string }>
  >({});
  const [defaultNewDeadline, setDefaultNewDeadline] = useState<string>(() => getDefaultDeadlineStr(3));
  const [defaultActiveStatus, setDefaultActiveStatus] = useState<"status-todo" | "status-in-progress">("status-todo");
  const [includeComments, setIncludeComments] = useState(true);
  const [includeReports, setIncludeReports] = useState(true);
  const [notifyOnTaskReturn, setNotifyOnTaskReturn] = useState(false);

  const [taskSearch, setTaskSearch] = useState("");
  const [taskArchStateFilter, setTaskArchStateFilter] = useState<"all" | "open" | "done">("all");
  const [taskMatchFilter, setTaskMatchFilter] = useState<"all" | "NEW" | "SIMILAR" | "EXACT">("all");
  const [previewTask, setPreviewTask] = useState<ArchiveTask | null>(null);

  // Справочники и календарь
  const [selectedContactIds, setSelectedContactIds] = useState<Record<string, boolean>>({});
  const [selectedTeamIds, setSelectedTeamIds] = useState<Record<string, boolean>>({});
  const [selectedContentIds, setSelectedContentIds] = useState<Record<string, boolean>>({});
  const [selectedPostReqIds, setSelectedPostReqIds] = useState<Record<string, boolean>>({});
  const [importFocus, setImportFocus] = useState(false);
  const [selectedEventIds, setSelectedEventIds] = useState<Record<string, boolean>>({});

  // Отчёты, протоколы, общий чат
  const [selectedProtocolIds, setSelectedProtocolIds] = useState<Record<string, boolean>>({});
  const [selectedReportIds, setSelectedReportIds] = useState<Record<string, boolean>>({});
  const [selectedChatIds, setSelectedChatIds] = useState<Record<string, boolean>>({});
  const [previewProtocol, setPreviewProtocol] = useState<ArchiveMeetingProtocol | null>(null);
  const [recordsSearch, setRecordsSearch] = useState("");

  const archiveLabel = useMemo(() => getSnapshotArchiveLabel(snapshot), [snapshot]);

  const initializeFromSnapshot = (snap: ArchiveSnapshot, live: LiveDbContext) => {
    const label = getSnapshotArchiveLabel(snap);
    const uDec: Record<string, UserImportDecision> = {};
    const initialMap: Record<string, string> = {};

    for (const u of snap.users) {
      const m = matchArchiveUser(u, live.users);
      if (m.matched) {
        uDec[u.id] = {
          archiveUser: u,
          mode: "LINK",
          targetLiveUserId: m.matched.id,
          mergeEmptyFields: true,
        };
        initialMap[u.id] = m.matched.id;
      } else {
        uDec[u.id] = {
          archiveUser: u,
          mode: "CREATE",
          email: u.email,
          name: u.name,
          initials: u.initials,
          department: u.department || "Основное подразделение",
          newPassword: generateTempPassword(),
          isAssignable: true,
          notifyEmail: true,
          notifyVk: true,
          reportingPeriodType: u.reportingPeriodType || "MONTH",
          includeDuties: true,
          tableAccesses: u.tableAccesses,
        };
      }
    }

    const pItems: Record<string, PassportImportItem> = {};
    for (const sp of snap.socialPassports) {
      const m = findPassportMatch(sp, live);
      const diffFields = getPassportDiffFields(sp, m.matched);
      if (m.matched) {
        pItems[sp.id] = {
          archivePassport: sp,
          mode: diffFields.length > 0 ? "FILL_EMPTY" : "SKIP",
          targetLivePassportId: m.matched.id,
          targetLiveUserId: m.matched.userId,
        };
      } else {
        pItems[sp.id] = {
          archivePassport: sp,
          mode: "CREATE",
          targetLiveUserId: sp.userId ? initialMap[sp.userId] || null : null,
        };
      }
    }

    const gDec: Record<string, { mode: "LINK" | "CREATE"; targetLiveGoalId?: string }> = {};
    for (const g of snap.goals) {
      const m = matchArchiveGoal(g, live.goals);
      if ((m.kind === "EXACT" || m.kind === "SIMILAR") && m.matched) {
        gDec[g.id] = { mode: "LINK", targetLiveGoalId: m.matched.id };
      } else {
        gDec[g.id] = { mode: "CREATE" };
      }
    }

    const tSel: Record<string, boolean> = {};
    const tOv: Record<string, { restoreMode: "ACTIVE" | "ARCHIVE"; newDeadline: string }> = {};
    for (const t of snap.tasks) {
      const m = matchArchiveTask(t, live.tasks, label);
      const wasDone = t.assignments.length > 0 && t.assignments.every((a) => a.statusId === "status-done");
      tSel[t.id] = m.kind === "NEW" && !wasDone;
      tOv[t.id] = {
        restoreMode: wasDone ? "ARCHIVE" : "ACTIVE",
        newDeadline: getDefaultDeadlineStr(3),
      };
    }

    const cSel: Record<string, boolean> = {};
    for (const c of snap.contacts) {
      cSel[c.id] = findContactMatch(c, live).kind === "NEW";
    }
    const tbSel: Record<string, boolean> = {};
    for (const tb of snap.teambuildings) {
      tbSel[tb.id] = findTeambuildingMatch(tb, live).kind === "NEW";
    }
    const cpSel: Record<string, boolean> = {};
    for (const cp of snap.contentPlans) {
      cpSel[cp.id] = findContentPlanMatch(cp, live).kind === "NEW";
    }
    const prSel: Record<string, boolean> = {};
    for (const pr of snap.postRequests) {
      prSel[pr.id] = findPostRequestMatch(pr, live).kind === "NEW";
    }
    const evSel: Record<string, boolean> = {};
    for (const ev of snap.calendarEvents) {
      evSel[ev.id] = findCalendarMatch(ev, live).kind === "NEW";
    }

    const existingProtocolNums = new Set(live.protocols.map((p) => p.protocolNumber));
    const protSel: Record<string, boolean> = {};
    for (const p of snap.meetingProtocols || []) {
      protSel[p.id] = !existingProtocolNums.has(p.protocolNumber);
    }

    const existingReportKeys = new Set(live.dailyReports.map((r) => `${r.userId}|${r.dateStr}`));
    const repSel: Record<string, boolean> = {};
    for (const r of snap.dailyReports || []) {
      const liveUid = initialMap[r.userId];
      repSel[r.id] = liveUid ? !existingReportKeys.has(`${liveUid}|${r.dateStr}`) : false;
    }

    setUserDecisions(uDec);
    setUserIdMap(initialMap);
    setPassportItems(pItems);
    setGoalDecisions(gDec);
    setSelectedTaskIds(tSel);
    setTaskOverrides(tOv);
    setSelectedContactIds(cSel);
    setSelectedTeamIds(tbSel);
    setSelectedContentIds(cpSel);
    setSelectedPostReqIds(prSel);
    setImportFocus(false);
    setSelectedEventIds(evSel);
    setSelectedProtocolIds(protSel);
    setSelectedReportIds(repSel);
    setSelectedChatIds({});
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ArchiveSnapshot;
      if (!Array.isArray(parsed.users) || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.goals)) {
        throw new Error("Файл не похож на снимок базы Task Manager (ожидается snapshot_YYYY.json)");
      }

      setFileName(file.name);
      setSnapshot(parsed);
      initializeFromSnapshot(parsed, liveContext);
      showToast(`Архив «${file.name}» загружен и сравнён с текущей базой`, "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Не удалось прочитать JSON-файл";
      showToast(msg, "error");
    }
  };

  const refreshLiveContext = async () => {
    startTransition(async () => {
      try {
        const fresh = await getLiveImportContext();
        setLiveContext(fresh);
        if (snapshot) {
          setSelectedTaskIds((prev) => {
            const next = { ...prev };
            for (const t of snapshot.tasks) {
              if (matchArchiveTask(t, fresh.tasks, archiveLabel).kind === "EXACT") {
                next[t.id] = false;
              }
            }
            return next;
          });
        }
        showToast("Сверка с текущей базой обновлена", "info");
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Ошибка обновления контекста";
        showToast(msg, "error");
      }
    });
  };

  const effectiveUserIdMap = useMemo(() => {
    const map: Record<string, string> = { ...userIdMap };
    for (const [oldId, dec] of Object.entries(userDecisions)) {
      if (dec.mode === "LINK" && dec.targetLiveUserId) {
        map[oldId] = dec.targetLiveUserId;
      }
    }
    return map;
  }, [userIdMap, userDecisions]);

  const archiveUsersById = useMemo(() => {
    const map: Record<string, string> = {};
    if (snapshot) {
      for (const u of snapshot.users) map[u.id] = u.name;
    }
    return map;
  }, [snapshot]);

  const archiveGoalsById = useMemo(() => {
    const map: Record<string, { title: string; color: string }> = {};
    if (snapshot) {
      for (const g of snapshot.goals) map[g.id] = { title: g.title, color: g.color };
    }
    return map;
  }, [snapshot]);

  const liveUsersById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const u of liveContext.users) map[u.id] = u.name;
    return map;
  }, [liveContext.users]);

  const filteredTasks = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.tasks.filter((t) => {
      const wasDone = t.assignments.length > 0 && t.assignments.every((a) => a.statusId === "status-done");
      if (taskArchStateFilter === "open" && wasDone) return false;
      if (taskArchStateFilter === "done" && !wasDone) return false;

      const match = matchArchiveTask(t, liveContext.tasks, archiveLabel);
      if (taskMatchFilter !== "all" && match.kind !== taskMatchFilter) return false;

      if (taskSearch.trim()) {
        const q = taskSearch.toLowerCase();
        const inTitle = t.title.toLowerCase().includes(q);
        const inNum = String(t.taskNumber).includes(q.replace(/^[#№\s]+/, ""));
        const inDesc = (t.description || "").toLowerCase().includes(q);
        if (!inTitle && !inNum && !inDesc) return false;
      }
      return true;
    });
  }, [snapshot, liveContext.tasks, taskArchStateFilter, taskMatchFilter, taskSearch, archiveLabel]);

  const selectedTasksCount = useMemo(
    () => Object.values(selectedTaskIds).filter(Boolean).length,
    [selectedTaskIds]
  );

  const recordsTotalCount = useMemo(() => {
    if (!snapshot) return 0;
    return (
      (snapshot.meetingProtocols?.length || 0) +
      (snapshot.dailyReports?.length || 0) +
      (snapshot.generalMessages?.length || 0)
    );
  }, [snapshot]);

  const filteredProtocols = useMemo(() => {
    const list = snapshot?.meetingProtocols || [];
    if (!recordsSearch.trim()) return list;
    const q = recordsSearch.toLowerCase();
    return list.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.protocolNumber.toLowerCase().includes(q) ||
        (p.decisionsText || "").toLowerCase().includes(q)
    );
  }, [snapshot, recordsSearch]);

  const filteredReports = useMemo(() => {
    const list = snapshot?.dailyReports || [];
    if (!recordsSearch.trim()) return list;
    const q = recordsSearch.toLowerCase();
    return list.filter((r) => {
      const author = (archiveUsersById[r.userId] || "").toLowerCase();
      return (
        r.dateStr.includes(q) ||
        author.includes(q) ||
        (r.generalComment || "").toLowerCase().includes(q)
      );
    });
  }, [snapshot, recordsSearch, archiveUsersById]);

  const filteredChat = useMemo(() => {
    const list = snapshot?.generalMessages || [];
    if (!recordsSearch.trim()) return list;
    const q = recordsSearch.toLowerCase();
    return list.filter((m) => {
      const author = (archiveUsersById[m.userId] || "").toLowerCase();
      return author.includes(q) || m.text.toLowerCase().includes(q);
    });
  }, [snapshot, recordsSearch, archiveUsersById]);

  // =========================================================================
  // ОБРАБОТЧИКИ СОХРАНЕНИЯ
  // =========================================================================

  const handleSaveUsersAndPassports = () => {
    if (!snapshot) return;
    startTransition(async () => {
      try {
        const res = await importUsersAndPassportsAction({
          userDecisions: Object.values(userDecisions),
          passportItems: Object.values(passportItems),
        });

        setUserIdMap((prev) => ({ ...prev, ...res.userIdMap }));
        const fresh = await getLiveImportContext();
        setLiveContext(fresh);

        setUserDecisions((prev) => {
          const next = { ...prev };
          for (const [oldId, liveId] of Object.entries(res.userIdMap)) {
            if (next[oldId]) {
              next[oldId] = {
                ...next[oldId],
                mode: "LINK",
                targetLiveUserId: liveId,
              };
            }
          }
          return next;
        });

        if (res.errors.length > 0) {
          showToast(
            `Создано: ${res.createdUsers}, связано: ${res.linkedUsers}, анкеты: +${res.createdPassports}/обн.${res.updatedPassports}. Ошибки: ${res.errors.join("; ")}`,
            "error"
          );
        } else {
          showToast(
            `Готово! Сотрудники: создано ${res.createdUsers}, связано ${res.linkedUsers}. Анкеты: создано ${res.createdPassports}, дополнено ${res.updatedPassports}.`,
            "success"
          );
        }
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка импорта сотрудников", "error");
      }
    });
  };

  const handleImportTasks = () => {
    if (!snapshot) return;
    const chosenTasks = snapshot.tasks.filter((t) => selectedTaskIds[t.id]);
    if (chosenTasks.length === 0) {
      showToast("Отметьте хотя бы одну задачу для переноса", "error");
      return;
    }

    startTransition(async () => {
      try {
        const gDecisions = snapshot.goals.map((g) => ({
          archiveGoal: g,
          mode: goalDecisions[g.id]?.mode || "CREATE",
          targetLiveGoalId: goalDecisions[g.id]?.targetLiveGoalId,
        }));

        const taskPayloads = chosenTasks.map((t) => {
          const ov = taskOverrides[t.id];
          const mappedAssignees = t.assignments
            .map((a) => effectiveUserIdMap[a.userId])
            .filter((id): id is string => Boolean(id));

          return {
            archiveTask: t,
            restoreMode: ov?.restoreMode ?? "ACTIVE",
            newDeadline: ov?.newDeadline || defaultNewDeadline,
            targetStatusId: defaultActiveStatus,
            assigneeLiveIds: mappedAssignees,
            includeComments,
            includeReports,
          };
        });

        const res = await importGoalsAndTasksAction({
          goalDecisions: gDecisions,
          tasks: taskPayloads,
          userIdMap: effectiveUserIdMap,
          archiveUserNames: archiveUsersById,
          notifyAssignees: notifyOnTaskReturn,
          archiveLabel,
        });

        const fresh = await getLiveImportContext();
        setLiveContext(fresh);
        setSelectedTaskIds((prev) => {
          const next = { ...prev };
          for (const ct of chosenTasks) {
            if (matchArchiveTask(ct, fresh.tasks, archiveLabel).kind === "EXACT") {
              next[ct.id] = false;
            }
          }
          return next;
        });

        if (res.errors.length > 0) {
          showToast(
            `Перенесено задач: ${res.importedTasks} (дублей пропущено: ${res.skippedDuplicates}). Не перенесены: ${res.errors.slice(0, 2).join("; ")}`,
            "error"
          );
        } else {
          showToast(
            `Успешно перенесено задач: ${res.importedTasks} (новых тем: ${res.createdGoals}, пропущено дублей: ${res.skippedDuplicates})`,
            "success"
          );
        }
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка переноса задач", "error");
      }
    });
  };

  const handleImportTables = () => {
    if (!snapshot) return;
    const contacts = snapshot.contacts.filter((c) => selectedContactIds[c.id]);
    const teambuildings = snapshot.teambuildings.filter((t) => selectedTeamIds[t.id]);
    const contentPlans = snapshot.contentPlans.filter((c) => selectedContentIds[c.id]);
    const postRequests = snapshot.postRequests.filter((p) => selectedPostReqIds[p.id]);

    if (
      contacts.length === 0 &&
      teambuildings.length === 0 &&
      contentPlans.length === 0 &&
      postRequests.length === 0 &&
      !importFocus
    ) {
      showToast("Выберите хотя бы одну запись для переноса", "error");
      return;
    }

    startTransition(async () => {
      try {
        const stats = await importReferenceTablesAction({
          contacts,
          teambuildings,
          contentPlans,
          postRequests,
          globalFocus: importFocus ? snapshot.globalFocus : null,
          userIdMap: effectiveUserIdMap,
        });

        const fresh = await getLiveImportContext();
        setLiveContext(fresh);
        setSelectedContactIds({});
        setSelectedTeamIds({});
        setSelectedContentIds({});
        setSelectedPostReqIds({});
        setImportFocus(false);

        showToast(
          `Перенесено: контакты ${stats.contacts}, мероприятия ${stats.teambuildings}, контент-план ${stats.contentPlans}, заявки ${stats.postRequests}${
            stats.focusUpdated ? ", акценты обновлены" : ""
          }`,
          "success"
        );
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка переноса таблиц", "error");
      }
    });
  };

  const handleImportCalendar = () => {
    if (!snapshot) return;
    const chosen = snapshot.calendarEvents.filter((ev) => selectedEventIds[ev.id]);
    if (chosen.length === 0) {
      showToast("Выберите хотя бы одно событие календаря", "error");
      return;
    }

    startTransition(async () => {
      try {
        const res = await importCalendarEventsAction({
          events: chosen,
          userIdMap: effectiveUserIdMap,
        });
        const fresh = await getLiveImportContext();
        setLiveContext(fresh);
        setSelectedEventIds({});
        showToast(`Перенесено событий календаря: ${res.imported}`, "success");
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка импорта календаря", "error");
      }
    });
  };

  const handleImportProtocols = () => {
    if (!snapshot) return;
    const chosen = (snapshot.meetingProtocols || []).filter((p) => selectedProtocolIds[p.id]);
    if (chosen.length === 0) {
      showToast("Выберите хотя бы один протокол", "error");
      return;
    }

    startTransition(async () => {
      try {
        const res = await importProtocolsAction({
          protocols: chosen,
          userIdMap: effectiveUserIdMap,
        });
        const fresh = await getLiveImportContext();
        setLiveContext(fresh);
        setSelectedProtocolIds({});
        showToast(
          `Протоколов перенесено: ${res.imported} (дублей пропущено: ${res.skippedDuplicates})`,
          "success"
        );
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка переноса протоколов", "error");
      }
    });
  };

  const handleImportDailyReports = () => {
    if (!snapshot) return;
    const chosen = (snapshot.dailyReports || []).filter((r) => selectedReportIds[r.id]);
    if (chosen.length === 0) {
      showToast("Выберите хотя бы один ежедневный отчёт", "error");
      return;
    }

    startTransition(async () => {
      try {
        const res = await importDailyReportsAction({
          reports: chosen,
          userIdMap: effectiveUserIdMap,
        });
        const fresh = await getLiveImportContext();
        setLiveContext(fresh);
        setSelectedReportIds({});
        showToast(
          `Отчётов за день перенесено: ${res.imported} (дублей: ${res.skippedDuplicates}, без привязки сотрудника: ${res.skippedUnmapped})`,
          res.imported > 0 ? "success" : "info"
        );
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка переноса отчётов", "error");
      }
    });
  };

  const handleImportChatMessages = () => {
    if (!snapshot) return;
    const chosen = (snapshot.generalMessages || []).filter((m) => selectedChatIds[m.id]);
    if (chosen.length === 0) {
      showToast("Выберите хотя бы одно сообщение чата", "error");
      return;
    }

    startTransition(async () => {
      try {
        const res = await importGeneralMessagesAction({
          messages: chosen,
          userIdMap: effectiveUserIdMap,
        });
        setSelectedChatIds({});
        showToast(
          `Сообщений чата перенесено: ${res.imported} (дублей пропущено: ${res.skippedDuplicates})`,
          "success"
        );
        router.refresh();
      } catch (err: unknown) {
        showToast(err instanceof Error ? err.message : "Ошибка переноса чата", "error");
      }
    });
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div
          className={`fixed bottom-6 left-6 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-2xl border text-xs font-semibold animate-slide-up max-w-lg ${
            toast.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : toast.type === "error"
              ? "bg-rose-50 border-rose-200 text-rose-800"
              : "bg-blue-50 border-blue-200 text-blue-800"
          }`}
        >
          {toast.type === "success" && <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />}
          {toast.type === "error" && <AlertCircle className="h-4.5 w-4.5 text-rose-600 shrink-0" />}
          {toast.type === "info" && <RefreshCw className="h-4.5 w-4.5 text-blue-600 shrink-0" />}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} className="ml-2 text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Шапка */}
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">Импорт и просмотр архива</h2>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Загрузите файл <code className="bg-slate-100 px-1.5 py-0.5 rounded">snapshot_YYYY.json</code> из годового ZIP-архива для просмотра, сравнения с текущей БД и выборочного восстановления
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={isPending}
            onClick={refreshLiveContext}
            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isPending ? "animate-spin" : ""}`} />
            Обновить сверку
          </button>

          <label className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer shadow-xs">
            <Upload className="h-4 w-4" />
            <span>{snapshot ? `Загружен: ${fileName}` : "Загрузить JSON архива"}</span>
            <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>

      {/* Сводка текущей базы */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-slate-700">
          <span className="font-bold text-slate-900">Сейчас в живой базе:</span>
          <span>Сотрудников: <strong>{liveContext.users.length}</strong></span>
          <span>• Анкет: <strong>{liveContext.passports.length}</strong></span>
          <span>• Тем: <strong>{liveContext.goals.length}</strong></span>
          <span>• Задач: <strong>{liveContext.tasks.length}</strong></span>
          <span>• Отчётов: <strong>{liveContext.dailyReports.length}</strong></span>
          <span>• Протоколов: <strong>{liveContext.protocols.length}</strong></span>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">Новое</span>
          <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold">Похоже (проверьте)</span>
          <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold">Уже есть</span>
        </div>
      </div>

      {!snapshot ? (
        <div className="bg-white rounded-3xl border-2 border-dashed border-slate-300 p-12 text-center space-y-4">
          <div className="inline-flex p-4 bg-blue-50 text-blue-600 rounded-2xl">
            <Upload className="h-8 w-8" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-800">Загрузите файл снимка архива (.json)</h3>
            <p className="text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Распакуйте годовой ZIP-архив (<code className="bg-slate-100 px-1.5 py-0.5 rounded">TaskManager_Archive_YYYY.zip</code>) и выберите файл{" "}
              <code className="bg-slate-100 px-1.5 py-0.5 rounded">snapshot_YYYY.json</code>. Система покажет все архивные данные в удобном виде без обязательного импорта в БД.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer shadow-xs">
            <Upload className="h-4 w-4" />
            Выбрать JSON-файл
            <input type="file" accept=".json,application/json" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      ) : (
        <>
          {/* Вкладки */}
          <div className="flex flex-wrap gap-2 bg-white p-2 rounded-2xl border border-slate-200 shadow-xs">
            <button
              onClick={() => setActiveTab("users")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
                activeTab === "users" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Users className="h-4 w-4" />
              1. Сотрудники и анкеты ({snapshot.users.length} / {snapshot.socialPassports.length})
            </button>

            <button
              onClick={() => setActiveTab("tasks")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
                activeTab === "tasks" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <CheckSquare className="h-4 w-4" />
              2. Темы и Задачи ({snapshot.goals.length} / {snapshot.tasks.length})
            </button>

            <button
              onClick={() => setActiveTab("tables")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
                activeTab === "tables" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Table className="h-4 w-4" />
              3. Справочники и Контент ({snapshot.contacts.length + snapshot.teambuildings.length + snapshot.contentPlans.length + snapshot.postRequests.length})
            </button>

            <button
              onClick={() => setActiveTab("calendar")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
                activeTab === "calendar" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Calendar className="h-4 w-4" />
              4. Календарь ({snapshot.calendarEvents.length})
            </button>

            <button
              onClick={() => setActiveTab("records")}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer transition-all ${
                activeTab === "records" ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Archive className="h-4 w-4" />
              5. Отчёты, Протоколы и Чат ({recordsTotalCount})
            </button>
          </div>

          {/* ================================================================= */}
          {/* ВКЛАДКА 1: СОТРУДНИКИ И СОСТАВ КОЛЛЕКТИВА */}
          {/* ================================================================= */}
          {activeTab === "users" && (
            <div className="space-y-6">
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-950 flex items-start gap-2.5">
                <AlertTriangle className="h-4.5 w-4.5 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <strong>Сначала проверьте сопоставление сотрудников:</strong> если сотрудники в текущей БД уже есть (обычная ситуация после ежегодной очистки), система автоматически связала их по Email/ФИО. Выберите действие, если нужно создать недостающих или дополнить анкеты.
                </div>
              </div>

              <div className="space-y-3">
                {snapshot.users.map((archUser) => {
                  const dec = userDecisions[archUser.id];
                  if (!dec) return null;
                  const match = matchArchiveUser(archUser, liveContext.users);
                  const linkedLive = dec.targetLiveUserId
                    ? liveContext.users.find((u) => u.id === dec.targetLiveUserId)
                    : undefined;

                  return (
                    <div
                      key={archUser.id}
                      className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3 text-xs"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-sm text-slate-900">{archUser.name}</span>
                            <span className="px-2 py-0.5 bg-slate-100 rounded text-[10px] font-bold text-slate-700">
                              {archUser.initials}
                            </span>
                            <span className="text-slate-500">{archUser.email}</span>
                            {archUser.department && (
                              <span className="text-[10px] text-blue-700 bg-blue-50 px-2 py-0.5 rounded font-semibold">
                                {archUser.department}
                              </span>
                            )}
                            <MatchBadge kind={match.kind} reason={match.reason} />
                          </div>
                          {match.reason && (
                            <div className="text-[11px] text-slate-500">{match.reason}</div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={dec.mode}
                            onChange={(e) => {
                              const mode = e.target.value as "LINK" | "CREATE" | "SKIP";
                              setUserDecisions((prev) => ({
                                ...prev,
                                [archUser.id]: {
                                  ...prev[archUser.id],
                                  mode,
                                  newPassword: prev[archUser.id].newPassword || generateTempPassword(),
                                  isAssignable: prev[archUser.id].isAssignable ?? true,
                                  notifyEmail: prev[archUser.id].notifyEmail ?? true,
                                  notifyVk: prev[archUser.id].notifyVk ?? true,
                                },
                              }));
                            }}
                            className="px-3 py-1.5 border border-slate-300 rounded-xl font-bold bg-white text-slate-800 cursor-pointer"
                          >
                            <option value="LINK">Связать с существующим в новой БД</option>
                            <option value="CREATE">Создать заново (новые правила)</option>
                            <option value="SKIP">Пропустить (не переносить)</option>
                          </select>
                        </div>
                      </div>

                      {dec.mode === "LINK" && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-2 flex-1">
                            <ArrowRight className="h-4 w-4 text-blue-600 shrink-0" />
                            <select
                              value={dec.targetLiveUserId || ""}
                              onChange={(e) =>
                                setUserDecisions((prev) => ({
                                  ...prev,
                                  [archUser.id]: { ...prev[archUser.id], targetLiveUserId: e.target.value },
                                }))
                              }
                              className="w-full max-w-md px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-semibold"
                            >
                              <option value="">-- Выберите сотрудника новой БД --</option>
                              {liveContext.users.map((lu) => (
                                <option key={lu.id} value={lu.id}>
                                  {lu.name} ({lu.email})
                                </option>
                              ))}
                            </select>
                          </div>

                          <label className="flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
                            <input
                              type="checkbox"
                              checked={dec.mergeEmptyFields ?? true}
                              onChange={(e) =>
                                setUserDecisions((prev) => ({
                                  ...prev,
                                  [archUser.id]: { ...prev[archUser.id], mergeEmptyFields: e.target.checked },
                                }))
                              }
                            />
                            Дополнить пустые обязанности / отдел
                          </label>
                        </div>
                      )}

                      {dec.mode === "LINK" && linkedLive && linkedLive.name !== archUser.name && (
                        <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900">
                          <strong>Отличие ФИО:</strong> в архиве «{archUser.name}» ↔ сейчас в базе «{linkedLive.name}». Данные в текущей базе сохранятся как есть.
                        </div>
                      )}

                      {dec.mode === "CREATE" && (
                        <div className="p-4 bg-emerald-50/40 border border-emerald-200 rounded-xl space-y-3">
                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">ФИО</label>
                              <input
                                type="text"
                                value={dec.name ?? archUser.name}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], name: e.target.value },
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Email</label>
                              <input
                                type="email"
                                value={dec.email ?? archUser.email}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], email: e.target.value },
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Отдел</label>
                              <input
                                type="text"
                                value={dec.department ?? archUser.department ?? ""}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], department: e.target.value },
                                  }))
                                }
                                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-bold text-slate-500 mb-1">Новый пароль</label>
                              <div className="flex gap-1">
                                <input
                                  type="text"
                                  value={dec.newPassword ?? ""}
                                  onChange={(e) =>
                                    setUserDecisions((prev) => ({
                                      ...prev,
                                      [archUser.id]: { ...prev[archUser.id], newPassword: e.target.value },
                                    }))
                                  }
                                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    const pw = dec.newPassword || generateTempPassword();
                                    navigator.clipboard?.writeText(
                                      `Логин: ${dec.email ?? archUser.email}\nПароль: ${pw}`
                                    );
                                    showToast("Логин и пароль скопированы", "info");
                                  }}
                                  className="px-2 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                                  title="Копировать логин и пароль"
                                >
                                  <Copy className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 pt-1 text-slate-700 font-semibold">
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={dec.isAssignable ?? true}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], isAssignable: e.target.checked },
                                  }))
                                }
                              />
                              Выдавать задачи (isAssignable)
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={dec.notifyEmail ?? true}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], notifyEmail: e.target.checked },
                                  }))
                                }
                              />
                              Email-уведомления
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={dec.notifyVk ?? true}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], notifyVk: e.target.checked },
                                  }))
                                }
                              />
                              VK-уведомления
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={dec.includeDuties ?? true}
                                onChange={(e) =>
                                  setUserDecisions((prev) => ({
                                    ...prev,
                                    [archUser.id]: { ...prev[archUser.id], includeDuties: e.target.checked },
                                  }))
                                }
                              />
                              Перенести обязанности
                            </label>
                            <select
                              value={dec.reportingPeriodType ?? "MONTH"}
                              onChange={(e) =>
                                setUserDecisions((prev) => ({
                                  ...prev,
                                  [archUser.id]: { ...prev[archUser.id], reportingPeriodType: e.target.value },
                                }))
                              }
                              className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px]"
                            >
                              <option value="MONTH">Период: Месяц</option>
                              <option value="QUARTER">Период: Квартал</option>
                            </select>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <div className="flex items-center justify-between border-b pb-3">
                  <div>
                    <h3 className="font-extrabold text-slate-900 text-sm">
                      Анкеты «Состав коллектива» ({snapshot.socialPassports.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Для существующих сотрудников в режиме «Дополнить пустые поля» заполнятся только недостающие данные
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-slate-100 text-xs">
                  {snapshot.socialPassports.map((sp) => {
                    const pItem = passportItems[sp.id];
                    if (!pItem) return null;
                    const match = findPassportMatch(sp, liveContext);
                    const diffFields = getPassportDiffFields(sp, match.matched);

                    return (
                      <div key={sp.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-slate-900">{sp.fullName}</span>
                            <span className="text-slate-500">{sp.department}</span>
                            <MatchBadge kind={match.kind} reason={match.reason} />
                          </div>
                          {diffFields.length > 0 ? (
                            <div className="text-[11px] text-emerald-700 font-medium">
                              В архиве есть, в текущей базе пусто: {diffFields.join(", ")}
                            </div>
                          ) : match.matched ? (
                            <div className="text-[11px] text-slate-400">Все заполненные поля архива уже есть в базе</div>
                          ) : null}
                        </div>

                        <select
                          value={pItem.mode}
                          onChange={(e) =>
                            setPassportItems((prev) => ({
                              ...prev,
                              [sp.id]: {
                                ...prev[sp.id],
                                mode: e.target.value as "CREATE" | "FILL_EMPTY" | "SKIP",
                              },
                            }))
                          }
                          className="px-3 py-1.5 border border-slate-300 rounded-xl font-bold bg-white cursor-pointer"
                        >
                          {match.matched && <option value="FILL_EMPTY">Дополнить только пустые поля</option>}
                          {!match.matched && <option value="CREATE">Создать анкету в «Составе коллектива»</option>}
                          <option value="SKIP">Пропустить</option>
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleSaveUsersAndPassports}
                  className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs sm:text-sm font-bold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isPending ? "Применение..." : "Применить настройки сотрудников и анкет"}
                </button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* ВКЛАДКА 2: ТЕМЫ И ЗАДАЧИ */}
          {/* ================================================================= */}
          {activeTab === "tasks" && (
            <div className="space-y-6">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h3 className="font-extrabold text-slate-900 text-sm">
                  Сопоставление тем ({snapshot.goals.length})
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {snapshot.goals.map((g) => {
                    const match = matchArchiveGoal(g, liveContext.goals);
                    const gDec = goalDecisions[g.id] || { mode: "CREATE" };
                    return (
                      <div key={g.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="h-3 w-3 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                            <span className="font-bold text-slate-900 truncate">{g.title}</span>
                            <MatchBadge kind={match.kind} reason={match.reason} />
                          </div>
                        </div>
                        <select
                          value={gDec.mode === "LINK" && gDec.targetLiveGoalId ? gDec.targetLiveGoalId : "__CREATE__"}
                          onChange={(e) => {
                            const val = e.target.value;
                            setGoalDecisions((prev) => ({
                              ...prev,
                              [g.id]:
                                val === "__CREATE__"
                                  ? { mode: "CREATE" }
                                  : { mode: "LINK", targetLiveGoalId: val },
                            }));
                          }}
                          className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px] font-semibold max-w-[180px]"
                        >
                          <option value="__CREATE__">+ Создать новую тему</option>
                          {liveContext.goals.map((lg) => (
                            <option key={lg.id} value={lg.id}>
                              → {lg.title}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...selectedTaskIds };
                        for (const t of filteredTasks) {
                          const wasDone = t.assignments.length > 0 && t.assignments.every((a) => a.statusId === "status-done");
                          if (!wasDone && matchArchiveTask(t, liveContext.tasks, archiveLabel).kind !== "EXACT") {
                            next[t.id] = true;
                          }
                        }
                        setSelectedTaskIds(next);
                      }}
                      className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 rounded-xl font-bold cursor-pointer"
                    >
                      Выбрать незакрытые новые
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...selectedTaskIds };
                        for (const t of filteredTasks) {
                          if (matchArchiveTask(t, liveContext.tasks, archiveLabel).kind !== "EXACT") {
                            next[t.id] = true;
                          }
                        }
                        setSelectedTaskIds(next);
                      }}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl font-bold cursor-pointer"
                    >
                      Выбрать все в фильтре
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedTaskIds({})}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl font-bold cursor-pointer"
                    >
                      Снять всё
                    </button>
                  </div>

                  <span className="font-bold text-slate-700">
                    Выбрано для переноса: <strong className="text-blue-600">{selectedTasksCount}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 p-3.5 rounded-2xl border border-slate-200">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Новый дедлайн (для возврата в работу)</label>
                    <input
                      type="date"
                      min={getTodayChitaDateStr()}
                      value={defaultNewDeadline}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDefaultNewDeadline(val);
                        setTaskOverrides((prev) => {
                          const next = { ...prev };
                          for (const id of Object.keys(next)) {
                            next[id] = { ...next[id], newDeadline: val };
                          }
                          return next;
                        });
                      }}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-slate-500 mb-1">Статус при возврате в работу</label>
                    <select
                      value={defaultActiveStatus}
                      onChange={(e) => setDefaultActiveStatus(e.target.value as "status-todo" | "status-in-progress")}
                      className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="status-todo">В очереди</option>
                      <option value="status-in-progress">Взял в работу</option>
                    </select>
                  </div>

                  <div className="flex flex-col justify-center gap-1.5">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={includeComments}
                        onChange={(e) => setIncludeComments(e.target.checked)}
                      />
                      Перенести переписку (комментарии)
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={includeReports}
                        onChange={(e) => setIncludeReports(e.target.checked)}
                      />
                      Перенести отчёты исполнителей
                    </label>
                  </div>

                  <div className="flex flex-col justify-center gap-1.5">
                    <label className="flex items-center gap-2 cursor-pointer font-semibold text-blue-800">
                      <input
                        type="checkbox"
                        checked={notifyOnTaskReturn}
                        onChange={(e) => setNotifyOnTaskReturn(e.target.checked)}
                      />
                      Уведомить (Email/VK) при возврате в работу
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="relative">
                    <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      placeholder="Поиск по старому №, названию, описанию..."
                      value={taskSearch}
                      onChange={(e) => setTaskSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-xl bg-slate-50"
                    />
                  </div>
                  <select
                    value={taskArchStateFilter}
                    onChange={(e) => setTaskArchStateFilter(e.target.value as "all" | "open" | "done")}
                    className="px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold"
                  >
                    <option value="all">Все по статусу в архиве ({snapshot.tasks.length})</option>
                    <option value="open">Незавершённые в архиве</option>
                    <option value="done">Были исполнены в архиве</option>
                  </select>
                  <select
                    value={taskMatchFilter}
                    onChange={(e) => setTaskMatchFilter(e.target.value as "all" | "NEW" | "SIMILAR" | "EXACT")}
                    className="px-3 py-2 border border-slate-200 rounded-xl bg-slate-50 font-semibold"
                  >
                    <option value="all">Все по сверке с новой базой</option>
                    <option value="NEW">Только новые (нет в базе)</option>
                    <option value="SIMILAR">Похожие (название отличается)</option>
                    <option value="EXACT">Уже есть / перенесены</option>
                  </select>
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-2xl">
                  <table className="min-w-full divide-y divide-slate-200 text-xs">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-3 text-left w-8"></th>
                        <th className="px-3 py-3 text-left font-bold text-slate-500">Старый № / Задача</th>
                        <th className="px-3 py-3 text-left font-bold text-slate-500">Сверка с новой БД</th>
                        <th className="px-3 py-3 text-left font-bold text-slate-500">Исполнители</th>
                        <th className="px-3 py-3 text-left font-bold text-slate-500">Как перенести</th>
                        <th className="px-3 py-3 text-right font-bold text-slate-500">Детали</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {filteredTasks.map((t) => {
                        const match = matchArchiveTask(t, liveContext.tasks, archiveLabel);
                        const wasDone = t.assignments.length > 0 && t.assignments.every((a) => a.statusId === "status-done");
                        const goalInfo = archiveGoalsById[t.goalId];
                        const ov = taskOverrides[t.id] || {
                          restoreMode: wasDone ? "ARCHIVE" : "ACTIVE",
                          newDeadline: defaultNewDeadline,
                        };

                        return (
                          <tr key={t.id} className="hover:bg-slate-50/60">
                            <td className="px-3 py-3">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedTaskIds[t.id])}
                                onChange={(e) =>
                                  setSelectedTaskIds((prev) => ({ ...prev, [t.id]: e.target.checked }))
                                }
                                className="h-4 w-4 cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-3 max-w-sm">
                              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                                <span className="px-1.5 py-0.5 bg-slate-900 text-white rounded text-[10px] font-black">
                                  №{t.taskNumber}
                                </span>
                                {goalInfo && (
                                  <span
                                    className="px-1.5 py-0.5 rounded text-[9px] font-bold text-white"
                                    style={{ backgroundColor: goalInfo.color }}
                                  >
                                    {goalInfo.title}
                                  </span>
                                )}
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                                    wasDone
                                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                      : "bg-amber-50 text-amber-800 border border-amber-200"
                                  }`}
                                >
                                  {wasDone ? "В архиве: Исполнено" : "В архиве: В работе"}
                                </span>
                              </div>
                              <div className="font-bold text-slate-900">{t.title}</div>
                              <div className="text-[10px] text-slate-400 mt-0.5">
                                Дедлайн был: {formatChitaDate(t.deadline)} • Комментариев: {t.comments.length}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="space-y-1">
                                <MatchBadge kind={match.kind} reason={match.reason} />
                                {match.reason && (
                                  <div className="text-[10px] text-slate-500 max-w-[220px]">{match.reason}</div>
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="space-y-0.5">
                                {t.assignments.map((a) => {
                                  const liveId = effectiveUserIdMap[a.userId];
                                  const liveName = liveId ? liveUsersById[liveId] : null;
                                  const oldName = archiveUsersById[a.userId] || "Сотрудник";
                                  return (
                                    <div key={a.id} className="text-[11px]">
                                      {liveName ? (
                                        <span className="text-slate-800 font-medium">{liveName}</span>
                                      ) : (
                                        <span className="text-rose-600 font-bold" title="Сотрудник пропущен на вкладке 1">
                                          {oldName} (не сопоставлен!)
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="px-3 py-3">
                              <div className="flex flex-col gap-1">
                                <select
                                  value={ov.restoreMode}
                                  onChange={(e) =>
                                    setTaskOverrides((prev) => ({
                                      ...prev,
                                      [t.id]: {
                                        ...ov,
                                        restoreMode: e.target.value as "ACTIVE" | "ARCHIVE",
                                      },
                                    }))
                                  }
                                  className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px] font-bold"
                                >
                                  <option value="ACTIVE">Вернуть в работу</option>
                                  <option value="ARCHIVE">В архив (Исполнено)</option>
                                </select>
                                {ov.restoreMode === "ACTIVE" && (
                                  <input
                                    type="date"
                                    min={getTodayChitaDateStr()}
                                    value={ov.newDeadline}
                                    onChange={(e) =>
                                      setTaskOverrides((prev) => ({
                                        ...prev,
                                        [t.id]: { ...ov, newDeadline: e.target.value },
                                      }))
                                    }
                                    className="px-2 py-1 border border-slate-300 rounded-lg bg-white text-[11px]"
                                  />
                                )}
                              </div>
                            </td>
                            <td className="px-3 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setPreviewTask(t)}
                                className="p-1.5 hover:bg-slate-100 text-blue-600 rounded-lg cursor-pointer inline-flex items-center gap-1 font-bold"
                              >
                                <Eye className="h-4 w-4" /> Открыть
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    disabled={isPending || selectedTasksCount === 0}
                    onClick={handleImportTasks}
                    className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs sm:text-sm font-bold shadow-md cursor-pointer disabled:opacity-50"
                  >
                    {isPending ? "Перенос задач..." : `Перенести выбранные задачи (${selectedTasksCount})`}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* ВКЛАДКА 3: СПРАВОЧНИКИ И КОНТЕНТ */}
          {/* ================================================================= */}
          {activeTab === "tables" && (
            <div className="space-y-5 text-xs">
              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h3 className="font-extrabold text-slate-900 text-sm">
                  Справочник контактов ({snapshot.contacts.length})
                </h3>
                <div className="divide-y divide-slate-100">
                  {snapshot.contacts.map((c) => {
                    const match = findContactMatch(c, liveContext);
                    return (
                      <label key={c.id} className="py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedContactIds[c.id])}
                            onChange={(e) =>
                              setSelectedContactIds((prev) => ({ ...prev, [c.id]: e.target.checked }))
                            }
                          />
                          <div>
                            <div className="font-bold text-slate-900">{c.fullName}</div>
                            <div className="text-slate-500">
                              {c.department} • {c.position} {c.phone ? `• ${c.phone}` : ""}
                            </div>
                          </div>
                        </div>
                        <MatchBadge kind={match.kind} reason={match.reason} />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h3 className="font-extrabold text-slate-900 text-sm">
                  Командообразование ({snapshot.teambuildings.length})
                </h3>
                <div className="divide-y divide-slate-100">
                  {snapshot.teambuildings.map((tb) => {
                    const match = findTeambuildingMatch(tb, liveContext);
                    return (
                      <label key={tb.id} className="py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedTeamIds[tb.id])}
                            onChange={(e) =>
                              setSelectedTeamIds((prev) => ({ ...prev, [tb.id]: e.target.checked }))
                            }
                          />
                          <div>
                            <div className="font-bold text-slate-900">{tb.eventName}</div>
                            <div className="text-slate-500">
                              {formatChitaDate(tb.date)} • Бюджет: {tb.budget.toLocaleString("ru-RU")} ₽ • Участников: {tb.participantsCount}
                            </div>
                          </div>
                        </div>
                        <MatchBadge kind={match.kind} reason={match.reason} />
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <h3 className="font-extrabold text-slate-900 text-sm">
                  Контент-план ({snapshot.contentPlans.length}) и Заявки на посты ({snapshot.postRequests.length})
                </h3>
                <div className="divide-y divide-slate-100">
                  {snapshot.contentPlans.map((cp) => {
                    const match = findContentPlanMatch(cp, liveContext);
                    return (
                      <label key={cp.id} className="py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedContentIds[cp.id])}
                            onChange={(e) =>
                              setSelectedContentIds((prev) => ({ ...prev, [cp.id]: e.target.checked }))
                            }
                          />
                          <div>
                            <div className="font-bold text-slate-900">[Контент-план] {cp.topic}</div>
                            <div className="text-slate-500">
                              {formatChitaDate(cp.publishDate)} • {cp.platform} • {cp.status}
                            </div>
                          </div>
                        </div>
                        <MatchBadge kind={match.kind} reason={match.reason} />
                      </label>
                    );
                  })}

                  {snapshot.postRequests.map((pr) => {
                    const match = findPostRequestMatch(pr, liveContext);
                    return (
                      <label key={pr.id} className="py-2.5 flex items-center justify-between gap-3 cursor-pointer">
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedPostReqIds[pr.id])}
                            onChange={(e) =>
                              setSelectedPostReqIds((prev) => ({ ...prev, [pr.id]: e.target.checked }))
                            }
                          />
                          <div>
                            <div className="font-bold text-slate-900">[Заявка на пост] {pr.topic}</div>
                            <div className="text-slate-500">
                              {formatChitaDate(pr.requestedDate)} • {pr.platform} • {pr.status}
                            </div>
                          </div>
                        </div>
                        <MatchBadge kind={match.kind} reason={match.reason} />
                      </label>
                    );
                  })}
                </div>
              </div>

              {snapshot.globalFocus && (
                <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-2">
                  <label className="flex items-center gap-2.5 font-extrabold text-slate-900 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={importFocus}
                      onChange={(e) => setImportFocus(e.target.checked)}
                    />
                    <Sparkles className="h-4 w-4 text-blue-600" />
                    Перенести «Главные акценты команды» из архива (заменит текущий баннер)
                  </label>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 text-[11px] text-slate-600">
                    <div className="p-3 bg-slate-50 rounded-xl border">
                      <strong className="block text-slate-800 mb-1">Фокус недели:</strong>
                      {snapshot.globalFocus.focusWeek || "—"}
                    </div>
                    <div className="p-3 bg-slate-50 rounded-xl border">
                      <strong className="block text-slate-800 mb-1">Внимание штата:</strong>
                      {snapshot.globalFocus.staffAttention || "—"}
                    </div>
                    <div className="p-3 bg-slate-50 rounded-xl border">
                      <strong className="block text-slate-800 mb-1">Важное сейчас:</strong>
                      {snapshot.globalFocus.importantNow || "—"}
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleImportTables}
                  className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs sm:text-sm font-bold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isPending ? "Импорт..." : "Перенести выбранные справочники"}
                </button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* ВКЛАДКА 4: КАЛЕНДАРЬ ВСТРЕЧ */}
          {/* ================================================================= */}
          {activeTab === "calendar" && (
            <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                <div>
                  <h3 className="font-extrabold text-slate-900 text-sm">
                    События календаря ({snapshot.calendarEvents.length})
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    При переносе уведомления в Email/VK не отправляются
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const next: Record<string, boolean> = {};
                      for (const ev of snapshot.calendarEvents) {
                        if (findCalendarMatch(ev, liveContext).kind === "NEW") next[ev.id] = true;
                      }
                      setSelectedEventIds(next);
                    }}
                    className="px-3 py-1.5 bg-blue-50 text-blue-800 rounded-xl font-bold cursor-pointer"
                  >
                    Выбрать новые
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedEventIds({})}
                    className="px-3 py-1.5 bg-slate-100 text-slate-600 rounded-xl font-bold cursor-pointer"
                  >
                    Снять всё
                  </button>
                </div>
              </div>

              <div className="divide-y divide-slate-100">
                {snapshot.calendarEvents.map((ev) => {
                  const match = findCalendarMatch(ev, liveContext);
                  return (
                    <label key={ev.id} className="py-3 flex items-center justify-between gap-3 cursor-pointer">
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedEventIds[ev.id])}
                          onChange={(e) =>
                            setSelectedEventIds((prev) => ({ ...prev, [ev.id]: e.target.checked }))
                          }
                        />
                        <div>
                          <div className="font-bold text-slate-900">{ev.title}</div>
                          <div className="text-slate-500">
                            {formatChitaDateTime(ev.startTime)} – {formatChitaDateTime(ev.endTime)} • Организатор:{" "}
                            {archiveUsersById[ev.bookedById] || "Сотрудник"}
                          </div>
                        </div>
                      </div>
                      <MatchBadge kind={match.kind} reason={match.reason} />
                    </label>
                  );
                })}
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleImportCalendar}
                  className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl text-xs sm:text-sm font-bold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isPending ? "Перенос..." : "Перенести выбранные встречи"}
                </button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* ВКЛАДКА 5: ПРОТОКОЛЫ, ЕЖЕДНЕВНЫЕ ОТЧЁТЫ И ОБЩИЙ ЧАТ */}
          {/* ================================================================= */}
          {activeTab === "records" && (
            <div className="space-y-6 text-xs">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 max-w-md">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Поиск по протоколам, отчётам и сообщениям чата..."
                    value={recordsSearch}
                    onChange={(e) => setRecordsSearch(e.target.value)}
                    className="w-full pl-8 pr-3 py-2 border border-slate-200 rounded-xl bg-slate-50"
                  />
                </div>
                <span className="text-[11px] text-slate-500">
                  Вы можете просто читать архив здесь или выборочно восстановить записи в живую БД.
                </span>
              </div>

              {/* 1. Протоколы совещаний */}
              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                  <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                    <FileText className="h-4 w-4 text-blue-600" />
                    Протоколы совещаний ({filteredProtocols.length})
                  </h3>
                  {filteredProtocols.length > 0 && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const existingNums = new Set(liveContext.protocols.map((p) => p.protocolNumber));
                          const next: Record<string, boolean> = {};
                          for (const p of filteredProtocols) {
                            if (!existingNums.has(p.protocolNumber)) next[p.id] = true;
                          }
                          setSelectedProtocolIds(next);
                        }}
                        className="px-3 py-1 bg-blue-50 text-blue-800 rounded-xl font-bold cursor-pointer"
                      >
                        Выбрать новые
                      </button>
                      <button
                        type="button"
                        onClick={handleImportProtocols}
                        disabled={isPending}
                        className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold cursor-pointer disabled:opacity-50"
                      >
                        Восстановить выбранные ({Object.values(selectedProtocolIds).filter(Boolean).length})
                      </button>
                    </div>
                  )}
                </div>

                {filteredProtocols.length === 0 ? (
                  <div className="py-6 text-center text-slate-400 italic">
                    В этом снимке нет протоколов совещаний
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {filteredProtocols.map((p) => {
                      const exists = liveContext.protocols.some(
                        (lp) => lp.protocolNumber === p.protocolNumber
                      );
                      return (
                        <div key={p.id} className="py-3 flex items-center justify-between gap-3">
                          <label className="flex items-center gap-3 cursor-pointer min-w-0 flex-1">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedProtocolIds[p.id])}
                              onChange={(e) =>
                                setSelectedProtocolIds((prev) => ({ ...prev, [p.id]: e.target.checked }))
                              }
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="px-2 py-0.5 bg-blue-50 text-blue-800 border border-blue-200 rounded font-black text-[10px]">
                                  {p.protocolNumber}
                                </span>
                                <span className="font-bold text-slate-900 truncate">{p.title}</span>
                                <MatchBadge kind={exists ? "EXACT" : "NEW"} />
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {formatChitaDate(p.meetingDate)} • Председатель:{" "}
                                {archiveUsersById[p.chairmanId] || "Руководитель"} • Участников:{" "}
                                {p.attendeeIds.length}
                              </div>
                            </div>
                          </label>
                          <button
                            type="button"
                            onClick={() => setPreviewProtocol(p)}
                            className="px-2.5 py-1.5 hover:bg-slate-100 text-blue-600 rounded-lg font-bold flex items-center gap-1 shrink-0 cursor-pointer"
                          >
                            <Eye className="h-4 w-4" /> Читать
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 2. Ежедневные отчёты */}
              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                  <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                    <CalendarCheck className="h-4 w-4 text-emerald-600" />
                    Ежедневные отчёты ({filteredReports.length})
                  </h3>
                  {filteredReports.length > 0 && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const existingKeys = new Set(
                            liveContext.dailyReports.map((r) => `${r.userId}|${r.dateStr}`)
                          );
                          const next: Record<string, boolean> = {};
                          for (const r of filteredReports) {
                            const liveUid = effectiveUserIdMap[r.userId];
                            if (liveUid && !existingKeys.has(`${liveUid}|${r.dateStr}`)) {
                              next[r.id] = true;
                            }
                          }
                          setSelectedReportIds(next);
                        }}
                        className="px-3 py-1 bg-emerald-50 text-emerald-800 rounded-xl font-bold cursor-pointer"
                      >
                        Выбрать новые
                      </button>
                      <button
                        type="button"
                        onClick={handleImportDailyReports}
                        disabled={isPending}
                        className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold cursor-pointer disabled:opacity-50"
                      >
                        Восстановить выбранные ({Object.values(selectedReportIds).filter(Boolean).length})
                      </button>
                    </div>
                  )}
                </div>

                {filteredReports.length === 0 ? (
                  <div className="py-6 text-center text-slate-400 italic">
                    В этом снимке нет ежедневных отчётов
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                    {filteredReports.map((r) => {
                      const liveUid = effectiveUserIdMap[r.userId];
                      const exists = liveUid
                        ? liveContext.dailyReports.some(
                            (lr) => lr.userId === liveUid && lr.dateStr === r.dateStr
                          )
                        : false;
                      const tasksArr = Array.isArray(r.tasksData) ? r.tasksData : [];

                      return (
                        <label key={r.id} className="py-3 flex items-start justify-between gap-3 cursor-pointer">
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              className="mt-1"
                              checked={Boolean(selectedReportIds[r.id])}
                              onChange={(e) =>
                                setSelectedReportIds((prev) => ({ ...prev, [r.id]: e.target.checked }))
                              }
                            />
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-black text-slate-900">{r.dateStr}</span>
                                <span className="font-bold text-blue-700">
                                  {archiveUsersById[r.userId] || "Сотрудник"}
                                </span>
                                <MatchBadge kind={exists ? "EXACT" : "NEW"} />
                              </div>
                              {r.generalComment && (
                                <p className="text-slate-600 whitespace-pre-line">{r.generalComment}</p>
                              )}
                              {tasksArr.length > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  Отмечено задач: <strong>{tasksArr.length}</strong>
                                </div>
                              )}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* 3. Общий чат команды */}
              <div className="bg-white rounded-3xl border border-slate-200 p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                  <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                    <MessageSquare className="h-4 w-4 text-indigo-600" />
                    Общий чат команды ({filteredChat.length})
                  </h3>
                  {filteredChat.length > 0 && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next: Record<string, boolean> = {};
                          for (const m of filteredChat) next[m.id] = true;
                          setSelectedChatIds(next);
                        }}
                        className="px-3 py-1 bg-indigo-50 text-indigo-800 rounded-xl font-bold cursor-pointer"
                      >
                        Выбрать все
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedChatIds({})}
                        className="px-3 py-1 bg-slate-100 text-slate-600 rounded-xl font-bold cursor-pointer"
                      >
                        Снять
                      </button>
                      <button
                        type="button"
                        onClick={handleImportChatMessages}
                        disabled={isPending}
                        className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold cursor-pointer disabled:opacity-50"
                      >
                        Восстановить выбранные ({Object.values(selectedChatIds).filter(Boolean).length})
                      </button>
                    </div>
                  )}
                </div>

                {filteredChat.length === 0 ? (
                  <div className="py-6 text-center text-slate-400 italic">
                    В этом снимке нет сообщений общего чата
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-96 overflow-y-auto">
                    {filteredChat.map((m) => (
                      <label key={m.id} className="py-2.5 flex items-start gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          className="mt-1"
                          checked={Boolean(selectedChatIds[m.id])}
                          onChange={(e) =>
                            setSelectedChatIds((prev) => ({ ...prev, [m.id]: e.target.checked }))
                          }
                        />
                        <div className="space-y-0.5">
                          <div className="text-[11px] text-slate-500">
                            <strong className="text-slate-800">
                              {archiveUsersById[m.userId] || "Сотрудник"}
                            </strong>{" "}
                            • {formatChitaDateTime(m.createdAt)}
                          </div>
                          <div className="text-slate-800 whitespace-pre-line">{m.text}</div>
                        </div>
                      </label>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ================================================================= */}
      {/* МОДАЛКА ПРЕДПРОСМОТРА И СРАВНЕНИЯ ЗАДАЧИ */}
      {/* ================================================================= */}
      {previewTask && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl w-full max-w-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 bg-slate-900 text-white rounded-lg text-xs font-black">
                  Старый №{previewTask.taskNumber}
                </span>
                <h3 className="font-bold text-slate-900 text-base">{previewTask.title}</h3>
              </div>
              <button onClick={() => setPreviewTask(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5 text-xs">
              {(() => {
                const match = matchArchiveTask(previewTask, liveContext.tasks, archiveLabel);
                if (!match.matched) return null;
                return (
                  <div className="p-4 bg-amber-50 border border-amber-300 rounded-2xl space-y-2">
                    <div className="font-extrabold text-amber-900 flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4 text-amber-700" />
                      Сравнение с задачей в текущей базе ({match.reason})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                      <div className="p-3 bg-white rounded-xl border border-amber-200">
                        <div className="font-bold text-slate-400 uppercase text-[9px] mb-1">В архиве</div>
                        <div className="font-bold text-slate-900">№{previewTask.taskNumber} {previewTask.title}</div>
                        <div className="text-slate-500 mt-1">Дедлайн: {formatChitaDate(previewTask.deadline)}</div>
                      </div>
                      <div className="p-3 bg-white rounded-xl border border-blue-200">
                        <div className="font-bold text-blue-600 uppercase text-[9px] mb-1">Сейчас в новой базе</div>
                        <div className="font-bold text-slate-900">
                          №{match.matched.taskNumber} {match.matched.title}
                        </div>
                        <div className="text-slate-500 mt-1">
                          Дедлайн: {formatChitaDate(match.matched.deadline)} • {match.matched.isDone ? "Исполнена" : "В работе"}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              <div className="flex flex-wrap gap-4 text-slate-500">
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" /> Создана: <strong>{formatChitaDateTime(previewTask.createdAt)}</strong>
                </span>
                <span className="flex items-center gap-1">
                  <Clock className="h-3.5 w-3.5" /> Дедлайн: <strong>{formatChitaDate(previewTask.deadline)}</strong>
                </span>
              </div>

              {previewTask.description && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl whitespace-pre-line text-slate-700 leading-relaxed">
                  {previewTask.description}
                </div>
              )}

              {previewTask.adminNotes && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900">
                  <strong>Примечание руководителя:</strong> {previewTask.adminNotes}
                </div>
              )}

              <div className="space-y-2">
                <h4 className="font-bold text-slate-500 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <FileCheck2 className="h-4 w-4 text-emerald-600" /> Исполнители и отчёты ({previewTask.assignments.length})
                </h4>
                {previewTask.assignments.map((a) => (
                  <div key={a.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1">
                    <div className="flex justify-between font-bold">
                      <span>{archiveUsersById[a.userId] || "Сотрудник"}</span>
                      <span>
                        {a.statusId === "status-done"
                          ? "Исполнено"
                          : a.statusId === "status-in-progress"
                          ? "Взял в работу"
                          : "В очереди"}
                      </span>
                    </div>
                    {a.stepInstruction && (
                      <div className="text-blue-700">Указание: {a.stepInstruction}</div>
                    )}
                    {a.reportText && (
                      <div className="p-2 bg-white border rounded-lg text-slate-700 whitespace-pre-line">
                        <strong>Отчёт:</strong> {a.reportText}
                      </div>
                    )}
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <h4 className="font-bold text-slate-500 uppercase tracking-wider text-[11px] flex items-center gap-1.5">
                  <MessageSquare className="h-4 w-4 text-blue-600" /> Переписка ({previewTask.comments.length})
                </h4>
                {previewTask.comments.length === 0 ? (
                  <div className="text-slate-400 italic">Комментариев не было</div>
                ) : (
                  previewTask.comments.map((c) => (
                    <div key={c.id} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl">
                      <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                        <strong className="text-slate-700">{archiveUsersById[c.userId] || "Пользователь"}</strong>
                        <span>{formatChitaDateTime(c.createdAt)}</span>
                      </div>
                      <div className="text-slate-800 whitespace-pre-line">{c.text}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewTask(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* МОДАЛКА ЧТЕНИЯ АРХИВНОГО ПРОТОКОЛА */}
      {/* ================================================================= */}
      {previewProtocol && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-0.5 bg-blue-600 text-white rounded-lg text-xs font-black">
                  {previewProtocol.protocolNumber}
                </span>
                <h3 className="font-bold text-slate-900 text-base">{previewProtocol.title}</h3>
              </div>
              <button onClick={() => setPreviewProtocol(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs text-slate-800">
              <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-2xl border border-slate-200">
                <div><strong>Дата:</strong> {formatChitaDate(previewProtocol.meetingDate)}</div>
                <div><strong>Место:</strong> {previewProtocol.location || "Онлайн-аудиокомната"}</div>
                <div><strong>Председатель:</strong> {archiveUsersById[previewProtocol.chairmanId] || "—"}</div>
                <div>
                  <strong>Участники:</strong>{" "}
                  {previewProtocol.attendeeIds.map((id) => archiveUsersById[id] || id).join(", ") || "—"}
                </div>
              </div>

              {previewProtocol.agenda && (
                <div>
                  <div className="font-bold uppercase text-[10px] text-slate-400 mb-1">Повестка дня</div>
                  <p className="p-3 bg-slate-50 rounded-xl border whitespace-pre-line">{previewProtocol.agenda}</p>
                </div>
              )}

              {previewProtocol.discussionText && (
                <div>
                  <div className="font-bold uppercase text-[10px] text-slate-400 mb-1">Слушали</div>
                  <p className="p-3 bg-slate-50 rounded-xl border whitespace-pre-line">{previewProtocol.discussionText}</p>
                </div>
              )}

              {previewProtocol.decisionsText && (
                <div>
                  <div className="font-bold uppercase text-[10px] text-slate-400 mb-1">Постановили / Решения</div>
                  <p className="p-3 bg-blue-50/50 rounded-xl border border-blue-200 whitespace-pre-line">
                    {previewProtocol.decisionsText}
                  </p>
                </div>
              )}
            </div>

            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex justify-end">
              <button
                type="button"
                onClick={() => setPreviewProtocol(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}