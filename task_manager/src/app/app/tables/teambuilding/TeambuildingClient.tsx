"use client";

import React, { useState, useTransition } from "react";
import {
  createTeambuildingRow,
  updateTeambuildingRow,
  deleteTeambuildingRow,
  archiveTeambuildingRow,
  unarchiveTeambuildingRow,
  sendTeambuildingEmailBlast,
  respondToEventInvitation,
} from "@/server/actions/tables";
import {
  Plus,
  Trash2,
  Pencil,
  Mail,
  ArrowLeft,
  Search,
  Calendar,
  Landmark,
  Users,
  X,
  CheckCircle2,
  AlertCircle,
  Archive,
  Lock,
  Clock,
  RefreshCw,
  Check,
  Eye,
  UserCheck,
  UserX,
  CalendarDays,
  Bot,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

type TeamRow = {
  id: string;
  eventName: string;
  date: string;
  coFinancing: number;
  personalFunds: string | null;
  participantsCount: number;
  notes: string | null;
  isLocked: boolean;
  isArchived: boolean;
  isRecurring: boolean;
  recurringDayOfWeek: number | null;
  recurringWeeks: number | null;
};

interface TeambuildingClientProps {
  initialRows: TeamRow[];
  canWrite: boolean;
  currentUserId: string;
  isAdmin: boolean;
  userParticipations?: { eventId: string; status: string; reason: string | null; respondedAt: string | null; expiresAt: string | null }[];
}

const DAYS_OF_WEEK = [
  { id: 1, label: "ПН", full: "Понедельник" },
  { id: 2, label: "ВТ", full: "Вторник" },
  { id: 3, label: "СР", full: "Среда" },
  { id: 4, label: "ЧТ", full: "Четверг" },
  { id: 5, label: "ПТ", full: "Пятница" },
  { id: 6, label: "СБ", full: "Суббота" },
  { id: 7, label: "ВС", full: "Воскресенье" },
];

export function TeambuildingClient({
  initialRows,
  canWrite,
  currentUserId,
  isAdmin,
  userParticipations = []
}: TeambuildingClientProps) {
  const router = useRouter();
  const [searchTerm, setSearchTerm] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<TeamRow | null>(null);
  const [isPending, startTransition] = useTransition();
  const [viewingParticipations, setViewingParticipations] = useState<TeamRow | null>(null);
  const [viewingEvent, setViewingEvent] = useState<TeamRow | null>(null);

  const [toast, setToast] = useState<{ message: string; type: "success" | "error" | "info" } | null>(null);
  const showToast = (message: string, type: "success" | "error" | "info" = "success") => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 4000);
  };

  const filteredRows = initialRows.filter((r) =>
    r.eventName.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const handleOpenCreate = () => {
    setEditingRow(null);
    setIsOpen(true);
  };

  const handleOpenEdit = (row: TeamRow) => {
    setEditingRow(row);
    setIsOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const formData = new FormData(e.currentTarget);
    startTransition(async () => {
      try {
        if (editingRow) {
          await updateTeambuildingRow(editingRow.id, formData);
          showToast("Мероприятие успешно обновлено!", "success");
        } else {
          await createTeambuildingRow(formData);
          showToast("Мероприятие успешно добавлено!", "success");
        }
        setIsOpen(false);
        router.refresh();
      } catch (err: any) {
        showToast(err.message || "Ошибка сохранения", "error");
      }
    });
  };

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Удалить мероприятие "${name}"?`)) return;
    startTransition(async () => {
      try {
        await deleteTeambuildingRow(id);
        showToast("Мероприятие удалено", "success");
        router.refresh();
      } catch (err: any) {
        showToast(err.message || "Ошибка удаления", "error");
      }
    });
  };

  const handleArchive = async (id: string, name: string, currentlyArchived: boolean) => {
    const action = currentlyArchived ? "Разархивировать" : "Заархивировать";
    if (!window.confirm(`${action} мероприятие "${name}"?`)) return;
    startTransition(async () => {
      try {
        if (currentlyArchived) {
          await unarchiveTeambuildingRow(id);
          showToast("Мероприятие разархивировано", "success");
        } else {
          await archiveTeambuildingRow(id);
          showToast("Мероприятие перемещено в архив", "success");
        }
        router.refresh();
      } catch (err: any) {
        showToast(err.message || "Ошибка архивирования", "error");
      }
    });
  };

  const handleEmailBlast = async (id: string, name: string) => {
    if (!window.confirm(`Отправить приглашение и оповещение на почту ВСЕМ сотрудникам по мероприятию «${name}»?`)) {
      return;
    }

    startTransition(async () => {
      try {
        await sendTeambuildingEmailBlast(id);
        showToast(`Оповещение по «${name}» успешно разослано всем сотрудникам!`, "success");
      } catch (err: any) {
        showToast(err.message || "Ошибка отправки рассылки", "error");
      }
    });
  };

  const getParticipation = (eventId: string) => {
    return userParticipations.find((p) => p.eventId === eventId);
  };

  const handleRespondParticipation = async (eventId: string, status: "CONFIRMED" | "DECLINED", reason?: string) => {
    startTransition(async () => {
      try {
        await respondToEventInvitation(eventId, currentUserId, status, reason);
        showToast(status === "CONFIRMED" ? "Вы подтвердили участие в мероприятии!" : "Вы отклонили участие в мероприятии.", "success");
        router.refresh();
      } catch (err: any) {
        showToast(err.message || "Ошибка ответа на приглашение", "error");
      }
    });
  };

  // Пункт 12: Создать задачу внутри мероприятия
  const handleCreateTaskForEvent = (eventId: string) => {
    setViewingEvent(null);
    router.push(`/app/tasks?teambuildingId=${eventId}`);
  };

  return (
    <div className="space-y-6">
      {/* Toast уведомления */}
      {toast && (
        <div className={`fixed bottom-6 left-6 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl shadow-2xl border text-xs font-semibold animate-slide-up ${
          toast.type === "success"
            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
            : "bg-rose-50 border-rose-200 text-rose-800"
        }`}>
          {toast.type === "success" ? (
            <CheckCircle2 className="h-4.5 w-4.5 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="h-4.5 w-4.5 text-rose-600 shrink-0" />
          )}
          <span>{toast.message}</span>
          <button onClick={() => setToast(null)} className="ml-2 text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="h-3 w-3" />
          </button>
        </div>
      )}

      {/* Шапка */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div className="space-y-1">
          <Link
            href="/app/tables"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-slate-700 transition-colors mb-1"
          >
            <ArrowLeft className="h-3 w-3" /> Назад к таблицам
          </Link>
          <h2 className="text-2xl font-bold text-slate-800">Мероприятия ДДМ</h2>
          <p className="text-slate-500 text-sm">Реестр плановых корпоративных мероприятий, сметных расходов и оповещений</p>
        </div>

        {canWrite && (
          <>
            <button
              onClick={handleOpenCreate}
              className="flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition-all shadow-xs w-full sm:w-auto cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              Добавить мероприятие
            </button>
            <button
              onClick={handleOpenCreate}
              className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl text-sm font-bold transition-all shadow-xs w-full sm:w-auto cursor-pointer ml-2"
              title="Добавить еженедельное мероприятие (повторяющееся по выбранному дню недели)"
            >
              <CalendarDays className="h-4 w-4" />
              <span>Еженедельное</span>
            </button>
          </>
        )}
      </div>

      {/* Поиск */}
      <div className="relative max-w-md bg-white rounded-xl shadow-xs">
        <Search className="absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
        <input
          type="text"
          placeholder="Поиск по названию мероприятия..."
          className="w-full pl-10 pr-4 py-2.5 bg-white border border-slate-200 rounded-xl text-xs sm:text-sm focus:outline-none focus:border-blue-500 text-slate-800"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
      </div>

      {/* ДЕСКТОПНАЯ ТАБЛИЦА */}
      <div className="hidden md:block bg-white rounded-2xl border border-slate-200 overflow-x-auto shadow-xs">
        <table className="min-w-full divide-y divide-slate-200 text-xs">
          <thead className="bg-slate-50">
            <tr>
              <th className="px-6 py-3.5 text-left font-bold text-slate-500 uppercase tracking-wider">Дата проведения</th>
              <th className="px-6 py-3.5 text-left font-bold text-slate-500 uppercase tracking-wider">Мероприятие</th>
              <th className="px-6 py-3.5 text-left font-bold text-slate-500 uppercase tracking-wider">Кол-во участников</th>
              <th className="px-6 py-3.5 text-left font-bold text-slate-500 uppercase tracking-wider">Софинансирование (руб.)</th>
              <th className="px-6 py-3.5 text-left font-bold text-slate-500 uppercase tracking-wider">Из личных средств</th>
              <th className="px-6 py-3.5 text-left font-bold text-slate-500 uppercase tracking-wider">Примечания</th>
              <th className="px-6 py-3.5 text-center font-bold text-slate-500 uppercase tracking-wider">Статус</th>
              {canWrite && <th className="px-6 py-3.5 text-right font-bold text-slate-500 uppercase tracking-wider">Действия</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 bg-white">
            {filteredRows.length === 0 ? (
              <tr>
                <td colSpan={canWrite ? 8 : 7} className="px-6 py-10 text-center text-slate-400 text-xs italic">
                  Записи не найдены
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => {
                const participation = getParticipation(row.id);
                const isLocked = row.isLocked || row.isArchived;
                return (
                  <tr key={row.id} className={`hover:bg-slate-50/60 transition-colors ${row.isArchived ? "bg-slate-50/30 opacity-80" : ""}`}>
                    <td className="px-6 py-4 whitespace-nowrap font-semibold text-slate-700">
                      <div className="flex items-center gap-1.5">
                        <Calendar className="h-4 w-4 text-slate-400" />
                        {new Date(row.date).toLocaleDateString("ru-RU")}
                      </div>
                    </td>
                    <td className="px-6 py-4 font-bold text-slate-900 text-sm">
                      {row.eventName}
                      {row.isRecurring && (
                        <span className="text-[10px] bg-blue-100 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-full font-bold ml-2">
                          Еженедельно
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-slate-700 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <Users className="h-4 w-4 text-slate-400" /> {row.participantsCount} чел.
                      </span>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap font-bold text-slate-800">
                      <span className="inline-flex items-center gap-1">
                        <Landmark className="h-4 w-4 text-slate-400" />
                        {row.coFinancing.toLocaleString("ru-RU", { minimumFractionDigits: 2 })} ₽
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-500 max-w-xs truncate" title={row.personalFunds || ""}>
                      {row.personalFunds || "—"}
                    </td>
                    <td className="px-6 py-4 text-slate-500 max-w-xs truncate" title={row.notes || ""}>
                      {row.notes || "—"}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-center">
                      {row.isArchived && (
                        <span className="text-[10px] bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full font-bold">
                          В архиве
                        </span>
                      )}
                      {!row.isArchived && row.isLocked && (
                        <span className="text-[10px] bg-rose-100 text-rose-800 border border-rose-200 px-2 py-0.5 rounded-full font-bold">
                          Заблокировано
                        </span>
                      )}
                      {!row.isArchived && !row.isLocked && (
                        <span className="text-[10px] bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full font-bold">
                          Активно
                        </span>
                      )}
                    </td>
                    {canWrite && (
                      <td className="px-6 py-4 whitespace-nowrap text-right">
                        <div className="flex items-center justify-end gap-1">
                          {/* ⚡ КНОПКА ПРЕДПРОСМОТРА (п.14) */}
                          <button
                            onClick={() => setViewingEvent(row)}
                            disabled={isPending}
                            className="p-1.5 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                            title="Предпросмотр мероприятия"
                          >
                            <Eye className="h-4 w-4 text-indigo-500" />
                          </button>
                          {/* ⚡ КНОПКА РАССЫЛКИ НА EMAIL */}
                          <button
                            onClick={() => handleEmailBlast(row.id, row.eventName)}
                            disabled={isPending || row.isArchived}
                            className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                            title={row.isArchived ? "Недоступно в архиве" : "Оповестить всех сотрудников по Email и в портале"}
                          >
                            <Mail className="h-4 w-4 text-blue-500" />
                          </button>
                          {/* ⚡ КНОПКА АРХИВА / РАЗАРХИВА */}
                          <button
                            onClick={() => handleArchive(row.id, row.eventName, row.isArchived)}
                            disabled={isPending}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              row.isArchived
                                ? "text-emerald-600 hover:bg-emerald-50"
                                : "text-amber-600 hover:bg-amber-50"
                            }`}
                            title={row.isArchived ? "Разархивировать" : "В архив"}
                          >
                            {row.isArchived ? <RefreshCw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                          </button>
                          {/* ⚡ КНОПКА РЕДАКТИРОВАНИЯ */}
                          <button
                            onClick={() => handleOpenEdit(row)}
                            disabled={isPending || row.isArchived}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              row.isArchived ? "text-slate-400 hover:bg-slate-100" : "text-slate-400 hover:text-slate-800 hover:bg-slate-100"
                            }`}
                            title={row.isArchived ? "Недоступно в архиве" : "Редактировать"}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          {/* КНОПКА УДАЛЕНИЯ */}
                          <button
                            onClick={() => handleDelete(row.id, row.eventName)}
                            disabled={isPending || row.isArchived}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              row.isArchived ? "text-slate-400 hover:bg-slate-100" : "text-red-500 hover:text-red-700 hover:bg-red-50"
                            }`}
                            title={row.isArchived ? "Недоступно в архиве" : "Удалить"}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* МОБИЛЬНАЯ ВЕРСИЯ */}
      <div className="block md:hidden space-y-3">
        {filteredRows.length === 0 ? (
          <div className="p-8 text-center text-slate-400 text-xs bg-white rounded-2xl border">
            Записи не найдены
          </div>
        ) : (
          filteredRows.map((row) => {
            const participation = getParticipation(row.id);
            const isLocked = row.isLocked || row.isArchived;
            return (
              <div key={row.id} className={`bg-white p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3 ${row.isArchived ? "bg-slate-50/30 opacity-80" : ""}`}>
                <div className="flex justify-between items-start border-b border-slate-100 pb-2.5">
                  <div>
                    <div className="font-bold text-slate-900 text-sm leading-snug">{row.eventName}</div>
                    <div className="text-xs text-slate-400 mt-1 flex items-center gap-1 font-semibold">
                      <Calendar className="h-3.5 w-3.5" />
                      {new Date(row.date).toLocaleDateString("ru-RU")}
                    </div>
                  </div>
                  {canWrite && (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => setViewingEvent(row)}
                        disabled={isPending}
                        className="text-[10px] px-2 py-1 rounded-md transition-colors cursor-pointer text-indigo-600 hover:bg-indigo-50"
                        title="Предпросмотр"
                      >
                        Предпросмотр
                      </button>
                      <button
                        onClick={() => handleArchive(row.id, row.eventName, row.isArchived)}
                        disabled={isPending}
                        className={`text-[10px] px-2 py-1 rounded-md transition-colors cursor-pointer ${
                          row.isArchived
                            ? "text-emerald-600 bg-emerald-50"
                            : "text-amber-600 bg-amber-50"
                        }`}
                        title={row.isArchived ? "Разархивировать" : "В архив"}
                      >
                        {row.isArchived ? "Разархив" : "Архив"}
                      </button>
                      <button
                        onClick={() => handleEmailBlast(row.id, row.eventName)}
                        disabled={isPending || row.isArchived}
                        className={`text-[10px] px-2 py-1 rounded-md transition-colors cursor-pointer ${
                          row.isArchived ? "text-slate-400 bg-slate-100" : "text-blue-500 hover:text-blue-700 hover:bg-blue-50"
                        }`}
                        title="Оповестить всех"
                      >
                        <Mail className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleOpenEdit(row)}
                        disabled={isPending || row.isArchived}
                        className={`text-[10px] px-2 py-1 rounded-md transition-colors cursor-pointer ${
                          row.isArchived ? "text-slate-400 bg-slate-100" : "text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                        }`}
                        title="Редактировать"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => handleDelete(row.id, row.eventName)}
                        disabled={isPending || row.isArchived}
                        className={`text-[10px] px-2 py-1 rounded-md transition-colors cursor-pointer ${
                          row.isArchived ? "text-slate-400 bg-slate-100" : "text-red-500 hover:text-red-700 hover:bg-red-50"
                        }`}
                        title="Удалить"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="bg-slate-50 p-2 rounded-xl border border-slate-100 flex flex-col gap-0.5">
                    <span className="text-slate-400 font-bold text-[9px] uppercase">Участники</span>
                    <span className="font-bold text-slate-800 flex items-center gap-1">
                      <Users className="h-3.5 w-3.5 text-slate-400" /> {row.participantsCount} чел.
                    </span>
                  </div>
                  <div className="bg-slate-50 p-2 rounded-xl border border-slate-100 flex flex-col gap-0.5">
                    <span className="text-slate-400 font-bold text-[9px] uppercase">Софинансирование</span>
                    <span className="font-bold text-slate-800 flex items-center gap-1">
                      <Landmark className="h-3.5 w-3.5 text-slate-400" /> {row.coFinancing.toLocaleString("ru-RU")} ₽
                    </span>
                  </div>
                  <div className="bg-slate-50 p-2 rounded-xl border border-slate-100 flex flex-col gap-0.5">
                    <span className="text-slate-400 font-bold text-[9px] uppercase">Из личных средств</span>
                    <span className="font-bold text-slate-800 truncate">{row.personalFunds || "—"}</span>
                  </div>
                  <div className="bg-slate-50 p-2 rounded-xl border border-slate-100 flex flex-col gap-0.5">
                    <span className="text-slate-400 font-bold text-[9px] uppercase">Статус</span>
                    <span className={`font-bold text-[10px] px-2 py-0.5 rounded-full ${
                      row.isArchived ? "bg-amber-100 text-amber-800" : row.isLocked ? "bg-rose-100 text-rose-800" : "bg-emerald-100 text-emerald-800"
                    }`}>
                      {row.isArchived ? "В архиве" : row.isLocked ? "Заблокировано" : "Активно"}
                    </span>
                  </div>
                </div>

                {row.notes && (
                  <div className="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100 italic leading-relaxed">
                    {row.notes}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* МОДАЛЬНОЕ ОКНО СОЗДАНИЯ / РЕДАКТИРОВАНИЯ */}
      {isOpen && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl w-full max-w-md shadow-2xl border border-slate-200 overflow-hidden">
            <div className="flex justify-between items-center px-6 py-4 border-b border-slate-200 bg-slate-50">
              <h3 className="text-lg font-bold text-slate-800">
                {editingRow ? `Редактировать: ${editingRow.eventName}` : "Запланировать мероприятие"}
              </h3>
              <button onClick={() => setIsOpen(false)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form key={editingRow?.id || "new-team"} onSubmit={handleSubmit} className="p-6 space-y-4" autoComplete="off">
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Название мероприятия *</label>
                  <input
                    type="text"
                    name="eventName"
                    required
                    defaultValue={editingRow?.eventName || ""}
                    placeholder="Например, Осенний выезд на пейнтбол"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 text-slate-800"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Кол-во участников</label>
                    <input
                      type="number"
                      name="participantsCount"
                      defaultValue={editingRow?.participantsCount || 0}
                      placeholder="0"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Софинансирование (руб.)</label>
                    <input
                      type="number"
                      step="0.01"
                      name="coFinancing"
                      defaultValue={editingRow?.coFinancing || 0}
                      placeholder="0.00"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 text-slate-800"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Из личных средств</label>
                    <input
                      type="text"
                      name="personalFunds"
                      defaultValue={editingRow?.personalFunds || ""}
                      placeholder="Сумма из личных средств сотрудников..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Дата проведения *</label>
                    <input
                      type="date"
                      name="date"
                      required
                      defaultValue={editingRow?.date ? editingRow.date.split("T")[0] : ""}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-500 text-slate-800 bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Примечания / Локация</label>
                  <textarea
                    name="notes"
                    rows={2}
                    defaultValue={editingRow?.notes || ""}
                    placeholder="Локация, ответственный за трансфер, сбор в 10:00..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-blue-500 text-slate-800"
                  />
                </div>

                {/* Пункт 9: Еженедельное мероприятие */}
                {editingRow ? (
                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="isRecurring"
                        defaultChecked={editingRow.isRecurring}
                        onChange={(e) => {
                          // Handle via form data
                        }}
                        className="h-4 w-4 text-emerald-600 border-slate-300 rounded focus:ring-emerald-500 cursor-pointer"
                      />
                      <label className="text-xs font-bold text-slate-700 cursor-pointer">Еженедельное повторение</label>
                    </div>
                    {editingRow.isRecurring && (
                      <div className="grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">День недели</label>
                          <select
                            name="recurringDayOfWeek"
                            defaultValue={editingRow.recurringDayOfWeek?.toString() || ""}
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-xl text-xs bg-white focus:outline-none focus:border-blue-500"
                          >
                            <option value="">Не выбран</option>
                            {DAYS_OF_WEEK.map((d) => (
                              <option key={d.id} value={d.id}>{d.full}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-600 mb-1">Количество недель</label>
                          <input
                            type="number"
                            name="recurringWeeks"
                            defaultValue={editingRow.recurringWeeks?.toString() || "4"}
                            min="1"
                            className="w-full px-2 py-1.5 border border-slate-300 rounded-xl text-xs bg-white focus:outline-none focus:border-blue-500"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="isRecurring"
                        defaultChecked={false}
                        className="h-4 w-4 text-emerald-600 border-slate-300 rounded focus:ring-emerald-500 cursor-pointer"
                      />
                      <label className="text-xs font-bold text-slate-700 cursor-pointer">Еженедельное повторение</label>
                    </div>
                    <div id="recurring-fields" className="hidden grid grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">День недели</label>
                        <select
                          name="recurringDayOfWeek"
                          className="w-full px-2 py-1.5 border border-slate-300 rounded-xl text-xs bg-white focus:outline-none focus:border-blue-500"
                        >
                          <option value="">Не выбран</option>
                          {DAYS_OF_WEEK.map((d) => (
                            <option key={d.id} value={d.id}>{d.full}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">Количество недель</label>
                        <input
                          type="number"
                          name="recurringWeeks"
                          defaultValue="4"
                          min="1"
                          className="w-full px-2 py-1.5 border border-slate-300 rounded-xl text-xs bg-white focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Пункт 10: Блокировка и архив (только при редактировании) */}
                {editingRow && (
                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="isLocked"
                        defaultChecked={editingRow.isLocked}
                        className="h-4 w-4 text-rose-600 border-slate-300 rounded focus:ring-rose-500 cursor-pointer"
                      />
                      <label className="text-xs font-bold text-slate-700 cursor-pointer">Заблокировать мероприятие (только чтение)</label>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        name="isArchived"
                        defaultChecked={editingRow.isArchived}
                        className="h-4 w-4 text-amber-600 border-slate-300 rounded focus:ring-amber-500 cursor-pointer"
                      />
                      <label className="text-xs font-bold text-slate-700 cursor-pointer">Переместить в архив</label>
                    </div>
                  </div>
                )}
              </div>
              <div className="flex gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="flex-1 px-4 py-2.5 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={isPending}
                  className="flex-1 px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs disabled:bg-blue-400 cursor-pointer"
                >
                  {isPending ? "Сохранение..." : editingRow ? "Сохранить изменения" : "Запланировать"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Пункт 14: Модал предпросмотра мероприятия с разграничением прав */}
      {viewingEvent && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4 z-50 animate-fade-in">
          <div className="bg-white rounded-3xl w-full max-w-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex justify-between items-center px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="flex items-center gap-2">
                <Calendar className="h-5 w-5 text-blue-600" />
                <h3 className="text-lg font-bold text-slate-800">Предпросмотр мероприятия</h3>
              </div>
              <button onClick={() => setViewingEvent(null)} className="text-slate-400 hover:text-slate-600 cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div>
                  <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Название</h4>
                  <p className="text-lg font-bold text-slate-900">{viewingEvent.eventName}</p>
                </div>
                <div className="flex items-end gap-2">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${
                    viewingEvent.isArchived ? "bg-amber-100 text-amber-800" :
                    viewingEvent.isLocked ? "bg-rose-100 text-rose-800" :
                    "bg-emerald-100 text-emerald-800"
                  }`}>
                    {viewingEvent.isArchived ? "В архиве" : viewingEvent.isLocked ? "Заблокировано" : "Активно"}
                  </span>
                  {viewingEvent.isRecurring && (
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
                      Еженедельно
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 mb-1">
                    <Calendar className="h-4 w-4 text-slate-400" />
                    <span className="font-bold text-slate-900 text-sm">Дата проведения</span>
                  </div>
                  <p className="text-slate-600 text-sm">{new Date(viewingEvent.date).toLocaleDateString("ru-RU", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</p>
                </div>
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 mb-1">
                    <Users className="h-4 w-4 text-slate-400" />
                    <span className="font-bold text-slate-900 text-sm">Участники</span>
                  </div>
                  <p className="text-slate-600 text-sm">{viewingEvent.participantsCount} чел.</p>
                </div>
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 mb-1">
                    <Landmark className="h-4 w-4 text-slate-400" />
                    <span className="font-bold text-slate-900 text-sm">Софинансирование</span>
                  </div>
                  <p className="text-slate-600 text-sm">{viewingEvent.coFinancing.toLocaleString("ru-RU", { minimumFractionDigits: 2 })} ₽</p>
                </div>
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 mb-1">
                    <UserCheck className="h-4 w-4 text-slate-400" />
                    <span className="font-bold text-slate-900 text-sm">Из личных средств</span>
                  </div>
                  <p className="text-slate-600 text-sm">{viewingEvent.personalFunds || "—"}</p>
                </div>
              </div>

              {viewingEvent.notes && (
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 mb-1">
                    <AlertCircle className="h-4 w-4 text-slate-400" />
                    <span className="font-bold text-slate-900 text-sm">Примечания / Локация</span>
                  </div>
                  <p className="text-slate-600 text-sm whitespace-pre-line">{viewingEvent.notes}</p>
                </div>
              )}

              {/* Пункт 11: Статус участия текущего пользователя */}
              {viewingEvent.id && (
                <div className="bg-slate-50 p-3 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-2 mb-1">
                    <UserCheck className="h-4 w-4 text-slate-400" />
                    <span className="font-bold text-slate-900 text-sm">Ваше участие</span>
                  </div>
                  <div className="space-y-2">
                    {(() => {
                      const participation = userParticipations.find((p) => p.eventId === viewingEvent.id);
                      if (!participation) {
                        return (
                          <p className="text-slate-600 text-sm">Приглашение не отправлено или вы ещё не ответили.</p>
                        );
                      }
                      const statusLabel = participation.status === "CONFIRMED" ? "Подтверждено" :
                        participation.status === "DECLINED" ? "Отклонено" : "Ожидает ответа";
                      const statusColor = participation.status === "CONFIRMED" ? "text-emerald-600 bg-emerald-50" :
                        participation.status === "DECLINED" ? "text-rose-600 bg-rose-50" : "text-amber-600 bg-amber-50";
                      return (
                        <>
                          <p className={`font-bold text-sm ${statusColor}`}>{statusLabel}</p>
                          {participation.reason && (
                            <p className="text-xs text-slate-500 italic mt-1">Причина: {participation.reason}</p>
                          )}
                          {participation.status === "PENDING" && (
                            <div className="mt-3 flex gap-2">
                              <button
                                onClick={() => handleRespondParticipation(viewingEvent!.id, "CONFIRMED")}
                                className="flex-1 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                              >
                                Подтвердить участие
                              </button>
                              <button
                                onClick={() => {
                                  const reason = window.prompt("Укажите причину отказа:") || undefined;
                                  if (reason !== undefined) {
                                    handleRespondParticipation(viewingEvent!.id, "DECLINED", reason);
                                  }
                                }}
                                className="flex-1 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                              >
                                Отклонить
                              </button>
                            </div>
                          )}
                        </>
                      );
                    })()}
                  </div>
                </div>
              )}

              {/* Пункт 12: Кнопка создания задачи для мероприятия (для админа) */}
              {isAdmin && canWrite && (
                <div className="bg-blue-50 p-3 rounded-xl border border-blue-200">
                  <div className="flex items-center gap-2 mb-1">
                    <Plus className="h-4 w-4 text-blue-600" />
                    <span className="font-bold text-slate-900 text-sm">Создать задачу для мероприятия</span>
                  </div>
                  <p className="text-xs text-slate-600 mb-3">Создать задачу, привязанную к этому мероприятию (задача будет отмечена как «Общее событие»).</p>
                  <button
                    onClick={() => handleCreateTaskForEvent(viewingEvent.id!)}
                    className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all shadow-xs cursor-pointer"
                  >
                    Создать задачу
                  </button>
                </div>
              )}
            </div>

            <div className="px-6 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2">
              <button
                onClick={() => setViewingEvent(null)}
                className="px-4 py-2 border border-slate-300 text-slate-700 rounded-xl text-xs font-bold hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Закрыть
              </button>
              {canWrite && (
                <button
                  onClick={() => { setViewingEvent(null); setEditingRow(viewingEvent); setIsOpen(true); }}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-colors shadow-xs cursor-pointer"
                >
                  Редактировать
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}