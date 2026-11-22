// src/components/ConferenceProvider.tsx
"use client";

import React, { createContext, useContext, useState, useCallback } from "react";
import { AudioConferenceModal } from "@/components/AudioConferenceModal";

export interface MeetingUser {
  id: string;
  name: string;
  initials: string;
}

export interface MeetingGoal {
  id: string;
  title: string;
  color: string;
}

export interface OpenConferenceInput {
  roomName: string;
  roomTitle: string;
  calendarEventId?: string;
}

interface ConferenceContextValue {
  activeConference: OpenConferenceInput | null;
  isMinimized: boolean;
  openConference: (input: OpenConferenceInput) => void;
  closeConference: () => void;
  minimizeConference: () => void;
  expandConference: () => void;
}

const ConferenceContext = createContext<ConferenceContextValue | null>(null);

export function useConference(): ConferenceContextValue {
  const ctx = useContext(ConferenceContext);
  if (!ctx) {
    throw new Error("useConference должен использоваться внутри ConferenceProvider");
  }
  return ctx;
}

interface ConferenceProviderProps {
  children: React.ReactNode;
  currentUserId: string;
  isAdmin: boolean;
  users: MeetingUser[];
  goals: MeetingGoal[];
}

export function ConferenceProvider({
  children,
  currentUserId,
  isAdmin,
  users,
  goals,
}: ConferenceProviderProps) {
  const [activeConference, setActiveConference] = useState<OpenConferenceInput | null>(null);
  const [isMinimized, setIsMinimized] = useState(false);

  const openConference = useCallback(
    (input: OpenConferenceInput) => {
      if (activeConference) {
        if (activeConference.roomName === input.roomName) {
          setIsMinimized(false);
          return;
        }
        const ok = window.confirm(
          `Вы уже подключены к комнате «${activeConference.roomTitle}». Отключиться от неё и перейти в «${input.roomTitle}»?`
        );
        if (!ok) return;
      }
      setActiveConference(input);
      setIsMinimized(false);
    },
    [activeConference]
  );

  const closeConference = useCallback(() => {
    setActiveConference(null);
    setIsMinimized(false);
  }, []);

  const minimizeConference = useCallback(() => {
    setIsMinimized(true);
  }, []);

  const expandConference = useCallback(() => {
    setIsMinimized(false);
  }, []);

  return (
    <ConferenceContext.Provider
      value={{
        activeConference,
        isMinimized,
        openConference,
        closeConference,
        minimizeConference,
        expandConference,
      }}
    >
      {children}

      {activeConference && (
        <AudioConferenceModal
          roomName={activeConference.roomName}
          roomTitle={activeConference.roomTitle}
          calendarEventId={activeConference.calendarEventId}
          isOpen={true}
          isMinimized={isMinimized}
          onMinimize={minimizeConference}
          onExpand={expandConference}
          onClose={closeConference}
          users={users}
          goals={goals}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
        />
      )}
    </ConferenceContext.Provider>
  );
}