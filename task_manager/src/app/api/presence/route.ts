// src/app/api/presence/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { activeChats } from "@/lib/presence";

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const body = (await req.json()) as {
      taskId?: string | null;
      clearTaskId?: string | null;
    };

    const taskId = typeof body?.taskId === "string" ? body.taskId.trim() : "";

    if (taskId && taskId.length <= 100) {
      activeChats.set(session.user.id, {
        taskId,
        lastActive: Date.now(),
      });
    } else {
      const clearTaskId =
        typeof body?.clearTaskId === "string" ? body.clearTaskId.trim() : "";
      if (clearTaskId) {
        const current = activeChats.get(session.user.id);
        if (current && current.taskId === clearTaskId) {
          activeChats.delete(session.user.id);
        }
      } else {
        activeChats.delete(session.user.id);
      }
    }

    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Bad Request" }, { status: 400 });
  }
}