// src/server/actions/meetings.ts
"use server";

import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { RoomServiceClient } from "livekit-server-sdk";

export interface ActiveRoomInfo {
  roomName: string;
  startedById: string;
  startedByName: string;
  title: string;
  startedAt: number;
}

declare global {
  var activeMeetingRoomsGlobal: Map<string, Omit<ActiveRoomInfo, "roomName">> | undefined;
  var lastLiveKitSyncAtGlobal: number | undefined;
}

const activeRooms: Map<string, Omit<ActiveRoomInfo, "roomName">> =
  globalThis.activeMeetingRoomsGlobal ?? new Map<string, Omit<ActiveRoomInfo, "roomName">>();

if (process.env.NODE_ENV !== "production") {
  globalThis.activeMeetingRoomsGlobal = activeRooms;
}

function getRoomServiceClient(): RoomServiceClient | null {
  const rawUrl = (process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL || "").trim();
  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();

  if (!rawUrl || !apiKey || !apiSecret) return null;

  const httpUrl = rawUrl.replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://");
  return new RoomServiceClient(httpUrl, apiKey, apiSecret);
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("LiveKit API timeout")), ms)
    ),
  ]);
}

function parseRoomMetadata(raw?: string): Partial<Omit<ActiveRoomInfo, "roomName">> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Partial<Omit<ActiveRoomInfo, "roomName">>;
  } catch {
    return {};
  }
}

async function syncActiveRoomsFromLiveKit(force = false) {
  const now = Date.now();
  const lastSync = globalThis.lastLiveKitSyncAtGlobal ?? 0;
  if (!force && now - lastSync < 15_000) return;

  const client = getRoomServiceClient();
  if (!client) return;

  globalThis.lastLiveKitSyncAtGlobal = now;
  try {
    const rooms = await withTimeout(client.listRooms(), 3500);
    for (const r of rooms) {
      if (!r.name) continue;
      if (r.numParticipants > 0 || r.metadata) {
        const meta = parseRoomMetadata(r.metadata);
        if (!activeRooms.has(r.name)) {
          activeRooms.set(r.name, {
            startedById: meta.startedById || "",
            startedByName: meta.startedByName || "Руководитель",
            title:
              meta.title ||
              (r.name === "general-team-room" ? "Общая планерка команды" : "Совещание"),
            startedAt:
              meta.startedAt ||
              (r.creationTime ? Number(r.creationTime) * 1000 : Date.now()),
          });
        }
      }
    }
  } catch (err) {
    console.warn("[meetings] Не удалось синхронизировать комнаты из LiveKit:", err);
  }
}

export async function checkMeetingRoomStatus(roomName: string) {
  const session = await getServerSession(authOptions);
  if (!session) {
    throw new Error("Вы не авторизованы");
  }

  let room = activeRooms.get(roomName);

  if (!room) {
    const client = getRoomServiceClient();
    if (client) {
      try {
        const rooms = await withTimeout(client.listRooms([roomName]), 3500);
        const found = rooms.find((r) => r.name === roomName);
        if (found && (found.numParticipants > 0 || found.metadata)) {
          const meta = parseRoomMetadata(found.metadata);
          room = {
            startedById: meta.startedById || "",
            startedByName: meta.startedByName || "Руководитель",
            title:
              meta.title ||
              (roomName === "general-team-room" ? "Общая планерка команды" : "Совещание"),
            startedAt:
              meta.startedAt ||
              (found.creationTime ? Number(found.creationTime) * 1000 : Date.now()),
          };
          activeRooms.set(roomName, room);
        }
      } catch {
        // игнорируем сетевую ошибку, чтобы не ломать опрос
      }
    }
  }

  if (!room) {
    return { isActive: false as const };
  }

  return {
    isActive: true as const,
    startedByName: room.startedByName,
    title: room.title,
    startedAt: room.startedAt,
  };
}

export async function getActiveMeetingRooms(): Promise<ActiveRoomInfo[]> {
  const session = await getServerSession(authOptions);
  if (!session) return [];

  await syncActiveRoomsFromLiveKit(false);

  const list: ActiveRoomInfo[] = [];
  for (const [roomName, info] of activeRooms.entries()) {
    list.push({
      roomName,
      ...info,
    });
  }

  return list.sort((a, b) => b.startedAt - a.startedAt);
}

export async function startMeetingRoom(roomName: string, title: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Только руководитель или администратор может запускать совещание");
  }

  const info: Omit<ActiveRoomInfo, "roomName"> = {
    startedById: session.user.id,
    startedByName: session.user.name || "Руководитель",
    title,
    startedAt: Date.now(),
  };

  activeRooms.set(roomName, info);

  const client = getRoomServiceClient();
  if (client) {
    try {
      await withTimeout(
        client.createRoom({
          name: roomName,
          metadata: JSON.stringify(info),
          emptyTimeout: 600,
        }),
        3500
      );
    } catch (err) {
      console.warn("[meetings] Предупреждение createRoom в LiveKit:", err);
    }
  }

  revalidatePath("/app/calendar");
  return { success: true };
}

export async function closeMeetingRoom(roomName: string) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    throw new Error("Недостаточно прав для закрытия комнаты");
  }

  activeRooms.delete(roomName);

  // Пункт 5: Сброс таймера синхронизации, чтобы следующая синхронизация подтянула актуальное состояние комнат
  globalThis.lastLiveKitSyncAtGlobal = 0;

  const client = getRoomServiceClient();
  if (client) {
    try {
      await withTimeout(client.deleteRoom(roomName), 3500);
    } catch (err) {
      console.warn("[meetings] Предупреждение deleteRoom в LiveKit:", err);
    }
  }

  revalidatePath("/app/calendar");
  return { success: true };
}