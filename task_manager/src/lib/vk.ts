// src/lib/vk.ts
import crypto from "node:crypto";

const VK_API_BASE = "https://api.vk.com/method";
const VK_API_VERSION = process.env.VK_API_VERSION?.trim() || "5.199";

export interface SendVkResult {
  ok: boolean;
  skipped?: boolean;
  messageId?: number;
  errorCode?: number;
  error?: string;
}

export function isVkConfigured(): boolean {
  return Boolean(process.env.VK_GROUP_TOKEN?.trim());
}

function truncateVkMessage(text: string, maxLength = 3900): string {
  const normalized = text.trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 3)}...`;
}

function explainVkError(code: number | undefined, fallback: string): string {
  switch (code) {
    case 5:
      return "Неверный или отозванный VK_GROUP_TOKEN";
    case 7:
      return "Нет прав у токена сообщества на отправку сообщений";
    case 15:
      return "Доступ к отправке сообщений запрещён";
    case 901:
      return "Пользователь запретил сообщения от сообщества (код 901)";
    case 902:
      return "Настройки приватности пользователя запрещают сообщения (код 902)";
    default:
      return fallback;
  }
}

export async function sendVkMessage(
  vkUserId: string | number,
  message: string
): Promise<SendVkResult> {
  const peerId = String(vkUserId ?? "").trim();
  if (!/^\d+$/.test(peerId)) {
    return { ok: false, skipped: true, error: "Некорректный vkUserId" };
  }

  const token = process.env.VK_GROUP_TOKEN?.trim();
  if (!token) {
    console.warn(`[vk] VK_GROUP_TOKEN не задан. Сообщение пользователю ${peerId} пропущено.`);
    return { ok: false, skipped: true, error: "VK_GROUP_TOKEN не настроен в .env" };
  }

  const textToSend = truncateVkMessage(message);
  if (!textToSend) {
    return { ok: false, skipped: true, error: "Пустое сообщение" };
  }

  try {
    const randomId = crypto.randomInt(1, 2_147_483_647);
    const body = new URLSearchParams({
      access_token: token,
      v: VK_API_VERSION,
      peer_id: peerId,
      random_id: String(randomId),
      message: textToSend,
      dont_parse_links: "1",
    });

    const response = await fetch(`${VK_API_BASE}/messages.send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      const errorText = `HTTP ${response.status} от api.vk.com`;
      console.error(`[vk] ${errorText} (peer_id=${peerId})`);
      return { ok: false, error: errorText };
    }

    const data = (await response.json()) as {
      response?: number;
      error?: { error_code?: number; error_msg?: string };
    };

    if (data.error) {
      const code = data.error.error_code;
      const msg = explainVkError(code, data.error.error_msg || "Ошибка VK API");
      console.warn(`[vk] Не удалось отправить сообщение peer_id=${peerId}: ${msg}`);
      return { ok: false, errorCode: code, error: msg };
    }

    console.log(`[vk] Сообщение отправлено peer_id=${peerId} (msg_id: ${data.response ?? "ok"})`);
    return { ok: true, messageId: data.response };
  } catch (err: unknown) {
    const errorMessage =
      err instanceof Error ? err.message : String(err || "Сетевая ошибка VK API");
    console.error(`[vk] Ошибка запроса к api.vk.com (peer_id=${peerId}):`, errorMessage);
    return { ok: false, error: errorMessage };
  }
}