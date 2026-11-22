// src/app/api/vk/callback/route.ts
import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { sendVkMessage } from "@/lib/vk";

interface VkCallbackMessage {
  id?: number;
  from_id?: number;
  peer_id?: number;
  text?: string;
  payload?: string;
}

interface VkCallbackBody {
  type?: string;
  group_id?: number | string;
  secret?: string;
  v?: string;
  object?: {
    message?: VkCallbackMessage;
    user_id?: number;
    from_id?: number;
    peer_id?: number;
    text?: string;
  };
}

function safeCompareSecret(actual: unknown, expected: string): boolean {
  if (typeof actual !== "string") return false;
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function textResponse(body: string, status = 200): NextResponse {
  return new NextResponse(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}

function extractLinkCode(rawText: string): string | null {
  const cleaned = rawText
    .trim()
    .replace(/^(?:привязать|код|link|\/start|start)\s+/i, "")
    .trim();

  const match = cleaned.match(/^([A-Z0-9]{6,10})$/i);
  return match ? match[1].toUpperCase() : null;
}

export async function POST(req: NextRequest) {
  let body: VkCallbackBody;
  try {
    body = (await req.json()) as VkCallbackBody;
  } catch {
    return textResponse("Invalid JSON", 400);
  }

  // 1. Проверяем group_id, если он задан в .env
  const expectedGroupId = process.env.VK_GROUP_ID?.trim();
  if (expectedGroupId && String(body.group_id ?? "") !== expectedGroupId) {
    console.warn(`[vk-callback] Несовпадение group_id: получено ${body.group_id}`);
    return textResponse("Forbidden", 403);
  }

  // 2. Проверяем secret, если он задан в .env
  const expectedSecret = process.env.VK_SECRET_KEY?.trim();
  if (expectedSecret && !safeCompareSecret(body.secret, expectedSecret)) {
    console.warn("[vk-callback] Неверный secret в запросе VK Callback API");
    return textResponse("Forbidden", 403);
  }

  // 3. Подтверждение адреса сервера в настройках сообщества ВК
  if (body.type === "confirmation") {
    const confirmationCode = process.env.VK_CONFIRMATION_CODE?.trim();
    if (!confirmationCode) {
      console.error("[vk-callback] VK_CONFIRMATION_CODE не задан в .env");
      return textResponse("Confirmation code is not configured", 500);
    }
    return textResponse(confirmationCode, 200);
  }

  // 4. Обработка входящего личного сообщения
  if (body.type === "message_new") {
    const msg = body.object?.message ?? body.object;
    const fromId = Number(msg?.from_id || 0);
    const peerId = Number(msg?.peer_id || fromId);
    const rawText = typeof msg?.text === "string" ? msg.text.trim() : "";

    // Игнорируем сообщения от ботов/сообществ и из групповых бесед (peer_id >= 2000000000)
    if (fromId > 0 && peerId === fromId) {
      try {
        await handleIncomingUserMessage(String(fromId), rawText);
      } catch (err) {
        console.error("[vk-callback] Ошибка обработки message_new:", err);
      }
    }

    return textResponse("ok", 200);
  }

  // 5. Логируем событие запрета сообщений от сообщества (не ломая ретраи ВК)
  if (body.type === "message_deny") {
    const userId = body.object?.user_id;
    console.warn(`[vk-callback] Пользователь VK ${userId} запретил сообщения от сообщества.`);
    return textResponse("ok", 200);
  }

  // На остальные типы событий ВК также ожидает "ok"
  return textResponse("ok", 200);
}

async function handleIncomingUserMessage(vkUserId: string, rawText: string) {
  const codeCandidate = rawText ? extractLinkCode(rawText) : null;

  if (codeCandidate) {
    const userByCode = await prisma.user.findFirst({
      where: { vkLinkCode: codeCandidate },
      select: {
        id: true,
        name: true,
        vkLinkCodeExpiresAt: true,
      },
    });

    if (!userByCode) {
      await sendVkMessage(
        vkUserId,
        "❌ Код привязки не найден. Проверьте правильность ввода или попросите руководителя выдать новый код."
      );
      return;
    }

    if (userByCode.vkLinkCodeExpiresAt && userByCode.vkLinkCodeExpiresAt < new Date()) {
      await sendVkMessage(
        vkUserId,
        "⏰ Срок действия кода привязки истёк. Попросите руководителя сгенерировать новый код."
      );
      return;
    }

    await prisma.$transaction(async (tx) => {
      // Если этот аккаунт ВК ранее был привязан к другой учётной записи, освобождаем его
      await tx.user.updateMany({
        where: {
          vkUserId,
          id: { not: userByCode.id },
        },
        data: { vkUserId: null },
      });

      await tx.user.update({
        where: { id: userByCode.id },
        data: {
          vkUserId,
          vkLinkCode: null,
          vkLinkCodeExpiresAt: null,
          notifyVk: true,
        },
      });
    });

    await sendVkMessage(
      vkUserId,
      `✅ Аккаунт успешно привязан!\nСотрудник: ${userByCode.name}\n\nТеперь сюда будут приходить уведомления из Task Manager (ddm-team.ru).`
    );
    return;
  }

  // Если прислали не код (например, «Начать», «Привет», «Статус»)
  const linkedUser = await prisma.user.findUnique({
    where: { vkUserId },
    select: { name: true, notifyVk: true },
  });

  if (linkedUser) {
    const statusText = linkedUser.notifyVk ? "включены" : "приостановлены администратором";
    await sendVkMessage(
      vkUserId,
      `ℹ️ Ваш профиль ВКонтакте привязан к учётной записи: ${linkedUser.name}.\nУведомления в ВК сейчас ${statusText}.`
    );
    return;
  }

  await sendVkMessage(
    vkUserId,
    "👋 Здравствуйте! Это бот уведомлений Task Manager (ddm-team.ru).\n\nДля привязки аккаунта отправьте одноразовый код, полученный у руководителя."
  );
}