// src/app/api/livekit/token/route.ts
import { NextRequest, NextResponse } from "next/server";
import { AccessToken } from "livekit-server-sdk";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const room = searchParams.get("room")?.trim();

  if (!room) {
    return NextResponse.json({ error: "Не указано имя комнаты" }, { status: 400 });
  }

  const apiKey = process.env.LIVEKIT_API_KEY?.trim();
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim();
  const livekitUrl = (
    process.env.LIVEKIT_URL ||
    process.env.NEXT_PUBLIC_LIVEKIT_URL ||
    ""
  ).trim();

  if (!apiKey || !apiSecret || !livekitUrl) {
    return NextResponse.json(
      { error: "LiveKit не настроен в .env (проверьте LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET)" },
      { status: 500 }
    );
  }

  try {
    const connectionUniqueId = `${session.user.id}__${Math.random().toString(36).substring(2, 8)}`;

    const at = new AccessToken(apiKey, apiSecret, {
      identity: connectionUniqueId,
      name: session.user.name || "Сотрудник",
      metadata: JSON.stringify({
        userId: session.user.id,
        name: session.user.name || "Сотрудник",
        role: session.user.role,
        initials: session.user.initials || "СО",
      }),
      ttl: "6h",
    });

    at.addGrant({
      room,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
    });

    const token = await at.toJwt();

    return NextResponse.json({ token, url: livekitUrl });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Ошибка генерации токена LiveKit";
    console.error("Ошибка при генерации токена LiveKit:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}