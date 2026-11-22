// src/components/ActiveMeetingsPill.tsx
"use client";

import React, { useEffect, useState, useCallback } from "react";
import { Radio, Mic } from "lucide-react";
import { getActiveMeetingRooms, ActiveRoomInfo } from "@/server/actions/meetings";
import { useConference } from "@/components/ConferenceProvider";

export function ActiveMeetingsPill() {
  const { activeConference, isMinimized, openConference, expandConference } = useConference();
  const [rooms, setRooms] = useState<ActiveRoomInfo[]>([]);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  const fetchRooms = useCallback(async () => {
    try {
      const data = await getActiveMeetingRooms();
      setRooms(data);
    } catch {
      // игнорируем временную ошибку сети
    }
  }, []);

  useEffect(() => {
    fetchRooms();
    const interval = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") {
        void fetchRooms();
      }
    }, 20000);
    return () => clearInterval(interval);
  }, [fetchRooms]);

  if (rooms.length === 0) return null;

  const handleJoinRoom = (room: ActiveRoomInfo) => {
    setIsDropdownOpen(false);
    if (activeConference?.roomName === room.roomName) {
      if (isMinimized) expandConference();
      return;
    }

    const calendarEventId = room.roomName.startsWith("event-")
      ? room.roomName.slice("event-".length)
      : undefined;

    openConference({
      roomName: room.roomName,
      roomTitle: room.title,
      calendarEventId,
    });
  };

  if (rooms.length === 1) {
    const room = rooms[0];
    const isAlreadyInThisRoom = activeConference?.roomName === room.roomName;

    return (
      <button
        type="button"
        onClick={() => handleJoinRoom(room)}
        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer border shrink-0 ${
          isAlreadyInThisRoom
            ? "bg-emerald-600 text-white border-emerald-700 shadow-xs"
            : "bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200 animate-pulse"
        }`}
        title={`${room.title} (начал: ${room.startedByName})`}
      >
        <Radio className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden md:inline truncate max-w-[140px]">{room.title}</span>
        <span className="sm:inline">
          {isAlreadyInThisRoom ? (isMinimized ? "Вернуться" : "В звонке") : "Войти"}
        </span>
      </button>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setIsDropdownOpen((v) => !v)}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-bold bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 transition-all cursor-pointer shrink-0 animate-pulse"
      >
        <Radio className="h-3.5 w-3.5 shrink-0" />
        <span className="hidden sm:inline">Совещания ({rooms.length})</span>
      </button>

      {isDropdownOpen && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setIsDropdownOpen(false)}
          />
          <div className="absolute right-0 mt-2 w-72 bg-white rounded-2xl border border-slate-200 shadow-xl z-50 overflow-hidden divide-y divide-slate-100">
            <div className="px-4 py-2.5 bg-slate-50 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
              Активные совещания
            </div>
            {rooms.map((room) => {
              const isCurrent = activeConference?.roomName === room.roomName;
              return (
                <button
                  key={room.roomName}
                  type="button"
                  onClick={() => handleJoinRoom(room)}
                  className="w-full px-4 py-3 text-left hover:bg-slate-50 flex items-center justify-between gap-2 text-xs cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{room.title}</div>
                    <div className="text-[10px] text-slate-500 truncate">
                      Ведёт: {room.startedByName}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[10px] flex items-center gap-1 shrink-0">
                    <Mic className="h-3 w-3" />
                    {isCurrent ? "Открыть" : "Войти"}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}