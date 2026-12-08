// src/components/AudioConferenceModal.tsx
"use client";

import React, { useState, useEffect, useRef } from "react";
import {
  LiveKitRoom,
  useParticipants,
  RoomAudioRenderer,
  useRoomContext,
  useChat,
  useTrackToggle,
  useTracks,
  useConnectionState,
  useMediaDeviceSelect,
  VideoTrack,
  StartAudio,
} from "@livekit/components-react";
import { ConnectionState, Track } from "livekit-client";
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Users,
  FileCheck,
  Plus,
  Trash2,
  Sparkles,
  Radio,
  MessageSquare,
  Send,
  Lock,
  Clock,
  Monitor,
  MonitorOff,
  Volume2,
  AlertCircle,
  RefreshCw,
  Maximize2,
  Minimize2,
  Power,
  ChevronDown,
  Settings,
} from "lucide-react";
import { saveMeetingProtocol, ProtocolDraftTask } from "@/server/actions/protocols";
import {
  checkMeetingRoomStatus,
  startMeetingRoom,
  closeMeetingRoom,
} from "@/server/actions/meetings";
import { useRouter } from "next/navigation";
import { APP_TIMEZONE, formatChitaDate } from "@/lib/date";

interface MeetingUser {
  id: string;
  name: string;
  initials: string;
}

interface MeetingGoal {
  id: string;
  title: string;
  color: string;
}

interface AudioConferenceModalProps {
  roomName: string;
  roomTitle: string;
  calendarEventId?: string;
  isOpen: boolean;
  isMinimized?: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
  onClose: () => void;
  users: MeetingUser[];
  goals: MeetingGoal[];
  currentUserId: string;
  isAdmin: boolean;
}

interface ProtocolDraftStorage {
  agenda: string;
  discussion: string;
  decisions: string;
  tasks: ProtocolDraftTask[];
}

function getParticipantDisplay(name?: string, metadata?: string) {
  let displayName = name || "Сотрудник";
  let displayInitials = displayName.slice(0, 2).toUpperCase();

  if (metadata) {
    try {
      const meta = JSON.parse(metadata) as { name?: string; initials?: string };
      if (meta.name) displayName = meta.name;
      if (meta.initials) displayInitials = meta.initials;
    } catch {
      // игнорируем некорректный JSON
    }
  }

  return { displayName, displayInitials };
}

function getConnectionLabel(state: ConnectionState): { text: string; colorClass: string } {
  switch (state) {
    case ConnectionState.Connected:
      return { text: "Связь установлена", colorClass: "text-emerald-400" };
    case ConnectionState.Reconnecting:
      return { text: "Переподключение...", colorClass: "text-amber-400" };
    case ConnectionState.Disconnected:
      return { text: "Отключено", colorClass: "text-rose-400" };
    default:
      return { text: "Подключение...", colorClass: "text-blue-400" };
  }
}

function RoomControlsAndDrafting({
  roomName,
  roomTitle,
  calendarEventId,
  users,
  goals,
  currentUserId,
  isAdmin,
  roomError,
  isMinimized,
  onMinimize,
  onExpand,
  onLeave,
}: {
  roomName: string;
  roomTitle: string;
  calendarEventId?: string;
  users: MeetingUser[];
  goals: MeetingGoal[];
  currentUserId: string;
  isAdmin: boolean;
  roomError: string | null;
  isMinimized: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
  onLeave: () => void;
}) {
  const router = useRouter();
  const room = useRoomContext();
  const participants = useParticipants();
  const connectionState = useConnectionState();
  const screenTracks = useTracks([Track.Source.ScreenShare], { onlySubscribed: false });
  const cameraTracks = useTracks([Track.Source.Camera], { onlySubscribed: false });

  const {
    toggle: rawToggleMic,
    enabled: isMicrophoneEnabled,
    pending: micPending,
  } = useTrackToggle({
    source: Track.Source.Microphone,
  });

  const {
    toggle: rawToggleCam,
    enabled: isCameraEnabled,
    pending: camPending,
  } = useTrackToggle({
    source: Track.Source.Camera,
  });

  const {
    toggle: rawToggleScreen,
    enabled: isScreenShareEnabled,
    pending: screenPending,
  } = useTrackToggle({
    source: Track.Source.ScreenShare,
  });

  // Выбор устройств
  const [showDevices, setShowDevices] = useState(false);
  const {
    devices: audioInputDevices,
    activeDeviceId: activeMicId,
    setActiveMediaDevice: setActiveMic,
  } = useMediaDeviceSelect({ kind: "audioinput", room });

  const {
    devices: audioOutputDevices,
    activeDeviceId: activeSpeakerId,
    setActiveMediaDevice: setActiveSpeaker,
  } = useMediaDeviceSelect({ kind: "audiooutput", room });

  const {
    devices: videoInputDevices,
    activeDeviceId: activeCameraId,
    setActiveMediaDevice: setActiveCamera,
  } = useMediaDeviceSelect({ kind: "videoinput", room });

  const { chatMessages, send, isSending } = useChat();
  const [chatInputText, setChatInputText] = useState("");
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const [activeTab, setActiveTab] = useState<"protocol" | "chat">("protocol");
  const [lastReadMessageCount, setLastReadMessageCount] = useState(0);
  const [isScreenExpanded, setIsScreenExpanded] = useState(false);
  const [mediaError, setMediaError] = useState<string | null>(null);

  useEffect(() => {
    if (activeTab === "chat" && !isMinimized) {
      setLastReadMessageCount(chatMessages.length);
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [activeTab, chatMessages.length, isMinimized]);

  const unreadChatCount =
    activeTab === "chat" && !isMinimized
      ? 0
      : Math.max(0, chatMessages.length - lastReadMessageCount);

  const [agenda, setAgenda] = useState("");
  const [discussion, setDiscussion] = useState("");
  const [decisions, setDecisions] = useState("");
  const [tasks, setTasks] = useState<ProtocolDraftTask[]>([]);
  const loadedDraftRoomRef = useRef<string | null>(null);

  const [taskTitle, setTaskTitle] = useState("");
  const [taskGoalId, setTaskGoalId] = useState(goals[0]?.id || "");
  const [taskAssigneeId, setTaskAssigneeId] = useState("");
  const [taskDeadline, setTaskDeadline] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  // Восстановление черновика протокола из localStorage при входе в комнату
  useEffect(() => {
    const storageKey = `conference_protocol_draft_${roomName}`;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ProtocolDraftStorage>;
        setAgenda(parsed.agenda || "");
        setDiscussion(parsed.discussion || "");
        setDecisions(parsed.decisions || "");
        setTasks(Array.isArray(parsed.tasks) ? parsed.tasks : []);
      } else {
        setAgenda("");
        setDiscussion("");
        setDecisions("");
        setTasks([]);
      }
    } catch {
      // игнорируем ошибки localStorage
    }
    loadedDraftRoomRef.current = roomName;
  }, [roomName]);

  // Автосохранение черновика протокола
  useEffect(() => {
    if (loadedDraftRoomRef.current !== roomName) return;
    const storageKey = `conference_protocol_draft_${roomName}`;
    try {
      const hasContent =
        agenda.trim() || discussion.trim() || decisions.trim() || tasks.length > 0;
      if (hasContent) {
        const payload: ProtocolDraftStorage = { agenda, discussion, decisions, tasks };
        localStorage.setItem(storageKey, JSON.stringify(payload));
      } else {
        localStorage.removeItem(storageKey);
      }
    } catch {
      // игнорируем ошибки localStorage
    }
  }, [roomName, agenda, discussion, decisions, tasks]);

  useEffect(() => {
    if (goals.length > 0 && !taskGoalId) {
      setTaskGoalId(goals[0].id);
    }
  }, [goals, taskGoalId]);

  const activeScreenTrack = screenTracks[0] ?? null;

  const speakingParticipants = participants.filter((p) => p.isSpeaking);
  const speakingLabel =
    speakingParticipants.length > 0
      ? speakingParticipants
          .map((p) => getParticipantDisplay(p.name, p.metadata).displayName.split(" ")[0])
          .join(", ")
      : null;

  const toggleMic = async () => {
    setMediaError(null);
    try {
      await rawToggleMic();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      console.error("Ошибка микрофона:", err);
      setMediaError(
        msg
          ? `Не удалось включить микрофон: ${msg}`
          : "Не удалось получить доступ к микрофону. Проверьте разрешения в браузере."
      );
    }
  };

  const toggleCam = async () => {
    setMediaError(null);
    try {
      await rawToggleCam();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      console.error("Ошибка камеры:", err);
      setMediaError(
        msg
          ? `Не удалось включить камеру: ${msg}`
          : "Не удалось получить доступ к камере. Проверьте разрешения в браузере."
      );
    }
  };

  const toggleScreenShare = async () => {
    setMediaError(null);
    try {
      await rawToggleScreen();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "";
      console.error("Ошибка демонстрации экрана:", err);
      setMediaError(
        msg
          ? `Демонстрация экрана не запущена: ${msg}`
          : "Не удалось начать демонстрацию экрана."
      );
    }
  };

  const handleCleanExit = async () => {
    try {
      // Пункт 5: Таймаут отключения комнаты, чтобы не висеть вечно при разрыве соединения
      await Promise.race([
        room.disconnect(),
        new Promise<void>((_, reject) =>
          setTimeout(() => reject(new Error("room.disconnect timeout")), 5000)
        ),
      ]);
    } catch {
      // игнорируем ошибку при закрытии
    }
    onLeave();
  };

  const handleCloseRoomForAll = async () => {
    if (
      !window.confirm(
        "Закрыть комнату совещания для всех участников (без оформления протокола)?"
      )
    ) {
      return;
    }
    try {
      await closeMeetingRoom(roomName);
    } catch (err) {
      console.error("Ошибка закрытия комнаты:", err);
    }
    await handleCleanExit();
  };

  const handleSendChatMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInputText.trim() || isSending) return;
    const msg = chatInputText.trim();
    setChatInputText("");
    try {
      await send(msg);
    } catch (err) {
      console.error("Ошибка отправки сообщения:", err);
    }
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !taskAssigneeId || !taskGoalId) {
      alert("Заполните название задачи, тему и выберите ответственного!");
      return;
    }

    if (!taskDeadline) {
      alert("Укажите обязательный срок выполнения (дедлайн) поручения!");
      return;
    }

    setTasks((prev) => [
      ...prev,
      {
        title: taskTitle.trim(),
        goalId: taskGoalId,
        assigneeIds: [taskAssigneeId],
        deadline: taskDeadline,
        isPriority: false,
      },
    ]);

    setTaskTitle("");
    setTaskDeadline("");
  };

  const handleRemoveTask = (index: number) => {
    setTasks((prev) => prev.filter((_, i) => i !== index));
  };

  const handleFinalizeMeeting = async () => {
    if (!window.confirm("Завершить совещание, закрыть комнату и подписать официальный протокол?")) {
      return;
    }

    setIsSaving(true);
    try {
      const attendeeIds: string[] = [];
      participants.forEach((p) => {
        if (p.metadata) {
          try {
            const meta = JSON.parse(p.metadata) as { userId?: string };
            if (meta.userId && !attendeeIds.includes(meta.userId)) {
              attendeeIds.push(meta.userId);
            }
          } catch {
            // игнорируем
          }
        }
      });

      if (!attendeeIds.includes(currentUserId)) {
        attendeeIds.push(currentUserId);
      }

      const protocol = await saveMeetingProtocol({
        calendarEventId,
        title: roomTitle,
        agenda,
        discussionText: discussion,
        decisionsText: decisions,
        attendeeIds,
        tasksToCreate: tasks,
        status: "SIGNED",
      });

      try {
        localStorage.removeItem(`conference_protocol_draft_${roomName}`);
      } catch {
        // игнорируем
      }

      await closeMeetingRoom(roomName);
      alert(`Протокол № ${protocol.protocolNumber} успешно сформирован! Задачи созданы.`);
      await handleCleanExit();
      router.push(`/app/protocols/${protocol.id}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Ошибка при сохранении протокола";
      alert(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const connStatus = getConnectionLabel(connectionState);

  return (
    <>
      {/* Свёрнутая плавающая панель поверх всех страниц портала */}
      {isMinimized && (
        <div className="fixed bottom-6 left-4 sm:left-6 z-40 print:hidden bg-slate-900 text-white border border-slate-700 rounded-2xl shadow-2xl px-3.5 py-2.5 flex items-center gap-3 max-w-[calc(100vw-6rem)] sm:max-w-lg animate-slide-up">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span
              className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                connectionState === ConnectionState.Connected ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            <span
              className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                connectionState === ConnectionState.Connected ? "bg-emerald-500" : "bg-amber-500"
              }`}
            />
          </span>

          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-white truncate">{roomTitle}</div>
            <div className="text-[10px] text-slate-400 truncate flex items-center gap-1.5">
              {speakingLabel ? (
                <span className="text-emerald-400 font-bold">Говорит: {speakingLabel}</span>
              ) : (
                <span className={connStatus.colorClass}>{connStatus.text}</span>
              )}
              <span>• Участников: {participants.length}</span>
            </div>
          </div>

          <StartAudio
            label="Звук"
            className="px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-xl text-[11px] font-black animate-pulse cursor-pointer shrink-0"
          />

          <button
            type="button"
            onClick={toggleMic}
            disabled={micPending}
            className={`p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
              isMicrophoneEnabled
                ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                : "bg-rose-600 hover:bg-rose-700 text-white"
            }`}
            title={isMicrophoneEnabled ? "Выключить микрофон" : "Включить микрофон"}
          >
            {isMicrophoneEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
          </button>

          {onExpand && (
            <button
              type="button"
              onClick={onExpand}
              className="px-2.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              title="Развернуть окно совещания"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Открыть</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCleanExit}
            className="p-2 bg-slate-800 hover:bg-rose-600/30 text-rose-400 rounded-xl border border-slate-700 cursor-pointer shrink-0"
            title="Выйти из совещания"
          >
            <PhoneOff className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Развёрнутое модальное окно (не размонтируется при сворачивании, чтобы сохранить звук и черновики) */}
      <div
        className={`fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md items-center justify-center p-2 sm:p-4 print:hidden ${
          isMinimized ? "hidden" : "flex animate-fade-in"
        }`}
      >
        <div className="bg-slate-900 rounded-3xl w-full max-w-6xl h-[90vh] shadow-2xl border border-slate-800 overflow-hidden flex flex-col">
          <div className="flex flex-col lg:flex-row h-full relative min-h-0">
            {/* Левая часть: Медиа и участники */}
            <div className="flex-1 bg-slate-900 text-white p-4 sm:p-6 flex flex-col justify-between border-r border-slate-800 min-h-0 overflow-hidden">
              <div className="flex justify-between items-center border-b border-slate-800 pb-3 shrink-0 gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="relative flex h-3 w-3 shrink-0">
                    <span
                      className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
                        connectionState === ConnectionState.Connected
                          ? "bg-emerald-400"
                          : "bg-amber-400"
                      }`}
                    />
                    <span
                      className={`relative inline-flex rounded-full h-3 w-3 ${
                        connectionState === ConnectionState.Connected
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                      }`}
                    />
                  </span>
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm tracking-wide text-white truncate">
                      {roomTitle}
                    </h3>
                    <div
                      className={`text-[11px] flex items-center gap-1 font-semibold ${connStatus.colorClass}`}
                    >
                      <Volume2 className="h-3 w-3 shrink-0" />
                      <span>{connStatus.text}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <StartAudio
                    label="Включить звук"
                    className="px-3 py-1.5 bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-full text-xs font-black animate-pulse cursor-pointer shadow-md"
                  />
                  <div className="text-xs text-slate-300 flex items-center gap-1.5 bg-slate-800 px-3 py-1.5 rounded-full border border-slate-700 font-bold">
                    <Users className="h-3.5 w-3.5 text-blue-400" />
                    <span>{participants.length}</span>
                  </div>
                  {onMinimize && (
                    <button
                      type="button"
                      onClick={onMinimize}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-full border border-slate-700 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      title="Свернуть и продолжить работу на портале"
                    >
                      <ChevronDown className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">Свернуть</span>
                    </button>
                  )}
                </div>
              </div>

              {(roomError || mediaError) && (
                <div className="mt-3 p-3 bg-rose-500/15 border border-rose-500/40 rounded-xl text-xs text-rose-200 flex items-center gap-2 shrink-0">
                  <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
                  <span>{mediaError || roomError}</span>
                </div>
              )}

              {/* Панель выбора устройств (микрофон / динамики / камера) */}
              {showDevices && (
                <div className="mt-3 p-3.5 bg-slate-800/90 border border-slate-700 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs shrink-0">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                      Микрофон
                    </label>
                    <select
                      value={activeMicId}
                      onChange={(e) => {
                        void setActiveMic(e.target.value).catch((err) =>
                          setMediaError(err instanceof Error ? err.message : "Ошибка выбора микрофона")
                        );
                      }}
                      className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      {audioInputDevices.length === 0 && <option value="">По умолчанию</option>}
                      {audioInputDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Микрофон ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {audioOutputDevices.length > 0 && (
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        Динамики / Наушники
                      </label>
                      <select
                        value={activeSpeakerId}
                        onChange={(e) => {
                          void setActiveSpeaker(e.target.value).catch((err) =>
                            setMediaError(
                              err instanceof Error ? err.message : "Ошибка выбора динамиков"
                            )
                          );
                        }}
                        className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-blue-500"
                      >
                        {audioOutputDevices.map((d, idx) => (
                          <option key={d.deviceId || idx} value={d.deviceId}>
                            {d.label || `Устройство ${idx + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {videoInputDevices.length > 0 && (
                    <div>
                      <label className="block text-[10px] font-bold text-slate-400 uppercase mb-1">
                        Камера
                      </label>
                      <select
                        value={activeCameraId}
                        onChange={(e) => {
                          void setActiveCamera(e.target.value).catch((err) =>
                            setMediaError(err instanceof Error ? err.message : "Ошибка выбора камеры")
                          );
                        }}
                        className="w-full px-2.5 py-1.5 bg-slate-900 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-blue-500"
                      >
                        {videoInputDevices.map((d, idx) => (
                          <option key={d.deviceId || idx} value={d.deviceId}>
                            {d.label || `Камера ${idx + 1}`}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {/* Основная область: Демонстрация экрана + Участники (с поддержкой видео) */}
              <div className="flex-1 overflow-y-auto py-4 space-y-4 min-h-0">
                {activeScreenTrack && (
                  <div className="bg-slate-950 border border-slate-700 rounded-2xl overflow-hidden flex flex-col">
                    <div className="px-3 py-2 bg-slate-800/80 flex items-center justify-between text-xs">
                      <span className="font-bold text-blue-300 flex items-center gap-1.5 truncate">
                        <Monitor className="h-3.5 w-3.5 shrink-0" />
                        Экран:{" "}
                        {
                          getParticipantDisplay(
                            activeScreenTrack.participant.name,
                            activeScreenTrack.participant.metadata
                          ).displayName
                        }
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsScreenExpanded((v) => !v)}
                        className="p-1 text-slate-300 hover:text-white hover:bg-slate-700 rounded-lg cursor-pointer"
                        title={isScreenExpanded ? "Обычный размер" : "Увеличить экран"}
                      >
                        {isScreenExpanded ? (
                          <Minimize2 className="h-4 w-4" />
                        ) : (
                          <Maximize2 className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                    <div
                      className={
                        isScreenExpanded
                          ? "h-[46vh] bg-black"
                          : "h-[240px] sm:h-[280px] bg-black"
                      }
                    >
                      <VideoTrack
                        trackRef={activeScreenTrack}
                        className="w-full h-full object-contain"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {participants.map((p) => {
                    const isSpeaking = p.isSpeaking;
                    const isMuted = !p.isMicrophoneEnabled;
                    const { displayName, displayInitials } = getParticipantDisplay(
                      p.name,
                      p.metadata
                    );
                    const camTrack = cameraTracks.find(
                      (t) =>
                        t.participant.sid === p.sid &&
                        t.publication &&
                        !t.publication.isMuted
                    );

                    return (
                      <div
                        key={p.sid}
                        className={`flex flex-col items-center justify-center p-3 rounded-2xl border transition-all overflow-hidden ${
                          isSpeaking
                            ? "bg-emerald-950/50 border-emerald-500 ring-2 ring-emerald-500/50 shadow-lg scale-[1.02]"
                            : "bg-slate-800/60 border-slate-700/50"
                        }`}
                      >
                        {camTrack ? (
                          <div className="relative w-full h-24 rounded-xl overflow-hidden bg-black">
                            <VideoTrack
                              trackRef={camTrack}
                              className="w-full h-full object-cover"
                            />
                            {isMuted && (
                              <div
                                className="absolute bottom-1.5 right-1.5 bg-rose-600 text-white p-1 rounded-full shadow"
                                title="Микрофон выключен"
                              >
                                <MicOff className="h-3 w-3" />
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="relative">
                            <div
                              className={`h-12 w-12 rounded-full font-extrabold flex items-center justify-center text-sm shadow-md transition-all ${
                                isSpeaking
                                  ? "bg-gradient-to-tr from-emerald-600 to-teal-500 text-white ring-4 ring-emerald-400/40"
                                  : "bg-gradient-to-tr from-blue-600 to-indigo-600 text-white"
                              }`}
                            >
                              {displayInitials}
                            </div>
                            {isMuted && (
                              <div
                                className="absolute -bottom-1 -right-1 bg-rose-600 text-white p-1 rounded-full ring-2 ring-slate-900 shadow"
                                title="Микрофон выключен"
                              >
                                <MicOff className="h-3 w-3" />
                              </div>
                            )}
                            {isSpeaking && (
                              <div
                                className="absolute -bottom-1 -right-1 bg-emerald-500 text-white p-1 rounded-full ring-2 ring-slate-900 shadow animate-pulse"
                                title="Говорит"
                              >
                                <Radio className="h-3 w-3" />
                              </div>
                            )}
                          </div>
                        )}
                        <span
                          className="font-bold text-xs text-slate-200 mt-2 text-center truncate max-w-[115px]"
                          title={displayName}
                        >
                          {displayName}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-0.5">
                          {p.isLocal
                            ? "(Вы)"
                            : isSpeaking
                            ? "Говорит..."
                            : isMuted
                            ? "Без звука"
                            : "Слушает"}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Нижняя панель управления */}
              <div className="flex flex-wrap items-center justify-center gap-2 pt-3 border-t border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={toggleMic}
                  disabled={micPending}
                  className={`px-3.5 py-2.5 rounded-2xl font-bold flex items-center gap-2 text-xs transition-all shadow-md cursor-pointer ${
                    isMicrophoneEnabled
                      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                      : "bg-rose-600 hover:bg-rose-700 text-white"
                  }`}
                >
                  {isMicrophoneEnabled ? (
                    <Mic className="h-4 w-4" />
                  ) : (
                    <MicOff className="h-4 w-4" />
                  )}
                  <span>
                    {micPending
                      ? "Подключение..."
                      : isMicrophoneEnabled
                      ? "Микрофон"
                      : "Микрофон выкл."}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={toggleCam}
                  disabled={camPending}
                  className={`px-3.5 py-2.5 rounded-2xl font-bold flex items-center gap-1.5 text-xs transition-all border cursor-pointer ${
                    isCameraEnabled
                      ? "bg-blue-600 text-white border-blue-500"
                      : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                  }`}
                  title={isCameraEnabled ? "Выключить камеру" : "Включить камеру"}
                >
                  {isCameraEnabled ? (
                    <Video className="h-4 w-4" />
                  ) : (
                    <VideoOff className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">Камера</span>
                </button>

                <button
                  type="button"
                  onClick={toggleScreenShare}
                  disabled={screenPending}
                  className={`px-3.5 py-2.5 rounded-2xl font-bold flex items-center gap-1.5 text-xs transition-all border cursor-pointer ${
                    isScreenShareEnabled
                      ? "bg-blue-600 text-white border-blue-500"
                      : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                  }`}
                  title="Демонстрация экрана"
                >
                  {isScreenShareEnabled ? (
                    <MonitorOff className="h-4 w-4" />
                  ) : (
                    <Monitor className="h-4 w-4" />
                  )}
                  <span className="hidden sm:inline">
                    {isScreenShareEnabled ? "Стоп экран" : "Экран"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowDevices((v) => !v)}
                  className={`px-3 py-2.5 rounded-2xl font-bold flex items-center gap-1.5 text-xs transition-all border cursor-pointer ${
                    showDevices
                      ? "bg-slate-700 text-white border-slate-500"
                      : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700"
                  }`}
                  title="Выбор микрофона, динамиков и камеры"
                >
                  <Settings className="h-4 w-4" />
                  <span className="hidden md:inline">Устройства</span>
                </button>

                <button
                  type="button"
                  onClick={handleCleanExit}
                  className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 rounded-2xl font-bold flex items-center gap-1.5 text-xs transition-all cursor-pointer"
                >
                  <PhoneOff className="h-4 w-4 text-rose-400" />
                  <span>Выйти</span>
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    onClick={handleCloseRoomForAll}
                    className="px-3.5 py-2.5 bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30 rounded-2xl font-bold flex items-center gap-1.5 text-xs transition-all cursor-pointer"
                    title="Закрыть комнату для всех без создания протокола"
                  >
                    <Power className="h-4 w-4" />
                    <span className="hidden sm:inline">Закрыть комнату</span>
                  </button>
                )}
              </div>
            </div>

            {/* Правая часть: Протокол и чат */}
            <div className="w-full lg:w-[460px] bg-white p-5 flex flex-col justify-between overflow-y-auto space-y-4 shrink-0">
              <div className="space-y-4">
                <div className="flex bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setActiveTab("protocol")}
                    className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                      activeTab === "protocol"
                        ? "bg-white text-blue-600 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <FileCheck className="h-4 w-4" />
                    Протокол и задачи
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab("chat")}
                    className={`flex-1 py-2 px-3 rounded-lg flex items-center justify-center gap-1.5 transition-all cursor-pointer relative ${
                      activeTab === "chat"
                        ? "bg-white text-blue-600 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <MessageSquare className="h-4 w-4" />
                    <span>Чат звонка</span>
                    {unreadChatCount > 0 && (
                      <span className="px-1.5 py-0.2 bg-red-500 text-white rounded-full text-[9px] font-black animate-pulse">
                        {unreadChatCount}
                      </span>
                    )}
                  </button>
                </div>

                <div
                  style={{ display: activeTab === "chat" ? "flex" : "none" }}
                  className="flex-col h-[460px] bg-slate-50/50 rounded-2xl border border-slate-200 overflow-hidden"
                >
                  <div className="flex-1 p-3.5 overflow-y-auto space-y-2.5 text-xs">
                    {chatMessages.length === 0 ? (
                      <div className="h-full flex flex-col items-center justify-center text-slate-400 text-center p-4">
                        <MessageSquare className="h-6 w-6 text-blue-400 mb-1 opacity-60" />
                        <span>
                          Сообщений пока нет.
                          <br />
                          Напишите сообщение участникам совещания!
                        </span>
                      </div>
                    ) : (
                      chatMessages.map((m, idx) => {
                        const { displayName } = getParticipantDisplay(
                          m.from?.name,
                          m.from?.metadata
                        );
                        const senderIdentity = m.from?.identity || "";
                        const isMe =
                          senderIdentity.startsWith(currentUserId) || Boolean(m.from?.isLocal);

                        return (
                          <div
                            key={`${m.id ?? m.timestamp}-${idx}`}
                            className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                          >
                            <div className="flex items-center gap-1 text-[10px] text-slate-400 mb-0.5 px-1">
                              <span className="font-bold text-slate-700">
                                {isMe ? "Вы" : displayName}
                              </span>
                              <span>
                                •{" "}
                                {new Date(m.timestamp).toLocaleTimeString("ru-RU", {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                  timeZone: APP_TIMEZONE,
                                })}
                              </span>
                            </div>
                            <div
                              className={`p-2.5 rounded-2xl text-xs max-w-[85%] whitespace-pre-line leading-relaxed shadow-xs ${
                                isMe
                                  ? "bg-blue-600 text-white rounded-br-none"
                                  : "bg-white border border-slate-200 text-slate-800 rounded-bl-none font-medium"
                              }`}
                            >
                              {m.message}
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  <form
                    onSubmit={handleSendChatMessage}
                    className="p-2.5 bg-white border-t border-slate-200 flex gap-2 items-center"
                  >
                    <input
                      type="text"
                      placeholder="Написать в чат совещания..."
                      value={chatInputText}
                      onChange={(e) => setChatInputText(e.target.value)}
                      className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-xs text-slate-800 focus:outline-none focus:border-blue-500 bg-slate-50"
                    />
                    <button
                      type="submit"
                      disabled={!chatInputText.trim() || isSending}
                      className="p-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl disabled:bg-blue-300 transition-colors cursor-pointer"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                </div>

                <div
                  style={{ display: activeTab === "protocol" ? "block" : "none" }}
                  className="space-y-3.5"
                >
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Повестка дня
                    </label>
                    <input
                      type="text"
                      placeholder="1. Итоги недели; 2. План мероприятий..."
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-blue-500 text-slate-800"
                      value={agenda}
                      onChange={(e) => setAgenda(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Ключевые тезисы / Слушали
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Краткие тезисы выступлений..."
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-blue-500 text-slate-800"
                      value={discussion}
                      onChange={(e) => setDiscussion(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Решения / Постановили
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Принятые решения..."
                      className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs focus:outline-none focus:border-blue-500 text-slate-800"
                      value={decisions}
                      onChange={(e) => setDecisions(e.target.value)}
                    />
                  </div>

                  <div className="border-t pt-3 space-y-2">
                    <span className="text-[11px] font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1">
                      <Sparkles className="h-3.5 w-3.5 text-blue-500" />
                      Поручения по итогам ({tasks.length})
                    </span>

                    {isAdmin && (
                      <form
                        onSubmit={handleAddTask}
                        className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2"
                      >
                        <input
                          type="text"
                          required
                          placeholder="Что необходимо сделать?"
                          className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                          value={taskTitle}
                          onChange={(e) => setTaskTitle(e.target.value)}
                        />

                        <div className="grid grid-cols-2 gap-2">
                          <select
                            required
                            value={taskAssigneeId}
                            onChange={(e) => setTaskAssigneeId(e.target.value)}
                            className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                          >
                            <option value="">Кому поручить...</option>
                            {users.map((u) => (
                              <option key={u.id} value={u.id}>
                                {u.name}
                              </option>
                            ))}
                          </select>

                          <select
                            value={taskGoalId}
                            onChange={(e) => setTaskGoalId(e.target.value)}
                            className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                          >
                            {goals.map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.title}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex gap-2 items-center">
                          <input
                            type="date"
                            required
                            className="flex-1 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                            value={taskDeadline}
                            onChange={(e) => setTaskDeadline(e.target.value)}
                          />
                          <button
                            type="submit"
                            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" /> Добавить
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="space-y-1.5 max-h-32 overflow-y-auto">
                      {tasks.map((t, idx) => {
                        const assignee = users.find((u) => u.id === t.assigneeIds[0]);
                        return (
                          <div
                            key={idx}
                            className="p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-bold text-slate-900 truncate">{t.title}</div>
                              <div className="text-[10px] text-slate-500">
                                {assignee?.name || "Сотрудник"} • До{" "}
                                {formatChitaDate(t.deadline)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRemoveTask(idx)}
                              className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {isAdmin && activeTab === "protocol" && (
                <div className="pt-3 border-t">
                  <button
                    type="button"
                    onClick={handleFinalizeMeeting}
                    disabled={isSaving}
                    className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-all shadow-md flex items-center justify-center gap-1.5 cursor-pointer disabled:bg-emerald-300"
                  >
                    <FileCheck className="h-4 w-4" />
                    {isSaving ? "Генерация протокола..." : "Завершить и подписать протокол"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

export function AudioConferenceModal({
  roomName,
  roomTitle,
  calendarEventId,
  isOpen,
  isMinimized = false,
  onMinimize,
  onExpand,
  onClose,
  users,
  goals,
  currentUserId,
  isAdmin,
}: AudioConferenceModalProps) {
  const [token, setToken] = useState<string>("");
  const [serverUrl, setServerUrl] = useState<string>("");
  const [isRoomActive, setIsRoomActive] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    if (!isOpen) {
      setToken("");
      setServerUrl("");
      setIsRoomActive(false);
      setLoadError(null);
      setRoomError(null);
      return;
    }

    setToken("");
    setServerUrl("");
    setIsRoomActive(false);
    setLoadError(null);
    setRoomError(null);

    let isMounted = true;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const fetchTokenAndUrl = async () => {
      const res = await fetch(`/api/livekit/token?room=${encodeURIComponent(roomName)}`);
      const data = (await res.json()) as { token?: string; url?: string; error?: string };

      if (!res.ok || !data.token || !data.url) {
        throw new Error(data.error || "Не удалось получить параметры подключения к LiveKit");
      }

      if (isMounted) {
        setToken(data.token);
        setServerUrl(data.url);
      }
    };

    const initAsAdmin = async () => {
      setLoadError(null);
      try {
        await startMeetingRoom(roomName, roomTitle);
        if (!isMounted) return;
        setIsRoomActive(true);
        await fetchTokenAndUrl();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : "Ошибка запуска комнаты";
        if (isMounted) setLoadError(msg);
      }
    };

    const pollAsEmployee = async () => {
      try {
        const status = await checkMeetingRoomStatus(roomName);
        if (!isMounted) return;

        if (status.isActive) {
          if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
          }
          setIsRoomActive(true);
          await fetchTokenAndUrl();
        }
      } catch (err: unknown) {
        if (pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        const msg = err instanceof Error ? err.message : "Ошибка подключения к комнате";
        if (isMounted) setLoadError(msg);
      }
    };

    if (isAdmin) {
      void initAsAdmin();
    } else {
      setLoadError(null);
      void pollAsEmployee();
      pollTimer = setInterval(() => {
        void pollAsEmployee();
      }, 2500);
    }

    return () => {
      isMounted = false;
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [isOpen, roomName, roomTitle, isAdmin, retryNonce]);

  if (!isOpen) return null;

  if (token && serverUrl && !loadError) {
    return (
      <LiveKitRoom
        token={token}
        serverUrl={serverUrl}
        connect={true}
        audio={false}
        video={false}
        onError={(err) => setRoomError(err.message)}
        onDisconnected={() => {
          // Пункт 5: Обработка отключения от комнаты LiveKit
          console.log("[LiveKit] Отключено от комнаты:", roomName);
        }}
      >
        <RoomAudioRenderer />
        <RoomControlsAndDrafting
          roomName={roomName}
          roomTitle={roomTitle}
          calendarEventId={calendarEventId}
          users={users}
          goals={goals}
          currentUserId={currentUserId}
          isAdmin={isAdmin}
          roomError={roomError}
          isMinimized={isMinimized}
          onMinimize={onMinimize}
          onExpand={onExpand}
          onLeave={onClose}
        />
      </LiveKitRoom>
    );
  }

  if (isMinimized) {
    return (
      <div className="fixed bottom-6 left-4 sm:left-6 z-40 print:hidden bg-slate-900 text-white border border-slate-700 rounded-2xl shadow-2xl px-3.5 py-2.5 flex items-center gap-3 max-w-[calc(100vw-6rem)] sm:max-w-md animate-slide-up">
        <Clock className="h-4 w-4 text-blue-400 animate-spin shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-white truncate">{roomTitle}</div>
          <div className="text-[10px] text-slate-400 truncate">
            {loadError ? "Ошибка подключения" : !isRoomActive && !isAdmin ? "Ожидание запуска..." : "Подключение..."}
          </div>
        </div>
        {onExpand && (
          <button
            type="button"
            onClick={onExpand}
            className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold cursor-pointer shrink-0"
          >
            Открыть
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 bg-slate-800 hover:bg-rose-600/30 text-rose-400 rounded-xl border border-slate-700 cursor-pointer shrink-0"
          title="Закрыть"
        >
          <PhoneOff className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-2 sm:p-4 animate-fade-in print:hidden">
      <div className="bg-slate-900 rounded-3xl w-full max-w-6xl h-[90vh] shadow-2xl border border-slate-800 overflow-hidden flex flex-col">
        {loadError ? (
          <div className="h-full flex flex-col items-center justify-center text-white p-6 text-center space-y-4">
            <div className="p-4 bg-rose-500/15 rounded-full border border-rose-500/30">
              <AlertCircle className="h-10 w-10 text-rose-400" />
            </div>
            <div>
              <h3 className="text-lg font-bold">Не удалось подключиться к совещанию</h3>
              <p className="text-rose-300 text-sm mt-1 max-w-md">{loadError}</p>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                Закрыть
              </button>
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" /> Повторить
              </button>
            </div>
          </div>
        ) : !isRoomActive && !isAdmin ? (
          <div className="h-full flex flex-col items-center justify-center text-white p-6 text-center space-y-4">
            <div className="p-4 bg-slate-800 rounded-full border border-slate-700">
              <Lock className="h-10 w-10 text-amber-400 animate-pulse" />
            </div>
            <div>
              <h3 className="text-xl font-bold">{roomTitle}</h3>
              <p className="text-slate-400 text-sm mt-1 max-w-md">
                Совещание ещё не начато руководителем. Вы можете свернуть это окно и продолжать работу — когда руководитель откроет комнату, вы подключитесь автоматически.
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs text-blue-400 bg-slate-800/80 px-4 py-2 rounded-xl border border-slate-700">
              <Clock className="h-4 w-4 animate-spin" />
              <span>Ожидание запуска комнаты...</span>
            </div>
            <div className="flex gap-3 pt-2">
              {onMinimize && (
                <button
                  type="button"
                  onClick={onMinimize}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <ChevronDown className="h-4 w-4" /> Свернуть и ждать на портале
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition-all cursor-pointer"
              >
                Закрыть окно
              </button>
            </div>
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-white space-y-3">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500" />
            <p className="text-xs text-slate-400">Подключение к аудиокомнате...</p>
          </div>
        )}
      </div>
    </div>
  );
}