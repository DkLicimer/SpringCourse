// src/app/api/archive/offsite/route.ts
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getTodayChitaDateStr } from "@/lib/date";
import { buildYearArchiveBundle } from "@/lib/archiveExport";
import { buildEmailLayout, escapeHtml, isEmailConfigured, sendEmail } from "@/lib/mail";

const execFileAsync = promisify(execFile);
const EMAIL_ATTACHMENT_LIMIT_BYTES = 8 * 1024 * 1024; // 8 МБ с запасом под Base64 (+33%)

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Доступ разрешён только руководителю" }, { status: 403 });
  }

  let body: { year?: number; sendEmailCopy?: boolean } = {};
  try {
    body = (await req.json()) as { year?: number; sendEmailCopy?: boolean };
  } catch {
    // пустое тело допустимо
  }

  const currentChitaYear = parseInt(getTodayChitaDateStr().slice(0, 4), 10);
  const targetYear = Number(body.year ?? currentChitaYear - 1);

  if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2100) {
    return NextResponse.json({ error: "Некорректный архивный год" }, { status: 400 });
  }

  const rcloneRemote = (process.env.BACKUP_RCLONE_REMOTE || "yadisk:taskmanager-backups").trim();
  const passFile = (
    process.env.BACKUP_PASS_FILE ||
    path.join(/*turbopackIgnore: true*/ os.homedir(), ".backup_passphrase")
  ).trim();

  if (!(await fileExists(passFile))) {
    return NextResponse.json(
      {
        error:
          "На сервере не настроен файл мастер-пароля шифрования (~/.backup_passphrase). Персональные данные не могут отправляться в облако в открытом виде.",
      },
      { status: 400 }
    );
  }

  let tmpDir: string | null = null;

  try {
    const bundle = await buildYearArchiveBundle(targetYear);
    tmpDir = await fs.mkdtemp(path.join(/*turbopackIgnore: true*/ os.tmpdir(), "tm-archive-"));

    const rawZipPath = path.join(/*turbopackIgnore: true*/ tmpDir, bundle.filename);
    const encFilename = `${bundle.filename}.enc`;
    const encPath = path.join(/*turbopackIgnore: true*/ tmpDir, encFilename);
    const shaPath = path.join(/*turbopackIgnore: true*/ tmpDir, `${encFilename}.sha256`);

    await fs.writeFile(rawZipPath, bundle.zipBuffer, { mode: 0o600 });

    await execFileAsync(
      "openssl",
      [
        "enc",
        "-aes-256-cbc",
        "-pbkdf2",
        "-iter",
        "100000",
        "-salt",
        "-in",
        rawZipPath,
        "-out",
        encPath,
        "-pass",
        `file:${passFile}`,
      ],
      { timeout: 60_000 }
    );

    const encBuffer = await fs.readFile(encPath);
    const shaContent = `${bundle.checksumSha256}  ${bundle.filename} (unencrypted)\n`;
    await fs.writeFile(shaPath, shaContent, { mode: 0o600 });

    const remoteDir = `${rcloneRemote.replace(/\/+$/, "")}/annual`;
    await execFileAsync("rclone", ["copyto", encPath, `${remoteDir}/${encFilename}`], {
      timeout: 120_000,
    });
    await execFileAsync("rclone", ["copyto", shaPath, `${remoteDir}/${encFilename}.sha256`], {
      timeout: 30_000,
    });

    let emailNotice = "";
    if (body.sendEmailCopy && session.user.email && isEmailConfigured()) {
      const canAttach = encBuffer.length <= EMAIL_ATTACHMENT_LIMIT_BYTES;
      const html = buildEmailLayout({
        badge: "Годовой архив",
        heading: `Годовой архив за ${targetYear} год`,
        greetingName: session.user.name || "Руководитель",
        bodyHtml: `
          <p style="font-size: 14px; line-height: 1.6; margin-top: 0;">
            Годовой архив за <strong>${targetYear}</strong> год успешно сформирован, зашифрован (AES-256) и загружен на Яндекс.Диск (<code>${escapeHtml(
          remoteDir
        )}/${escapeHtml(encFilename)}</code>).
          </p>
          <p style="font-size: 13px; color: #475569;">
            <strong>SHA-256 (исходный ZIP):</strong> <code>${escapeHtml(
              bundle.checksumSha256
            )}</code><br>
            <strong>Размер зашифрованного архива:</strong> ${(encBuffer.length / (1024 * 1024)).toFixed(
              2
            )} МБ
          </p>
          <p style="font-size: 13px; color: #475569;">
            ${
              canAttach
                ? "Зашифрованная копия архива приложена к этому письму. Для расшифровки используйте сохранённый мастер-пароль."
                : "Размер архива превышает лимит почтовых вложений (8 МБ), поэтому вложение не прикреплено — файл надёжно сохранён на Яндекс.Диске."
            }
          </p>
        `,
        ctaText: "Открыть панель отчётов",
        ctaUrl: "/app/dashboard",
      });

      const emailRes = await sendEmail(
        session.user.email,
        `Годовой архив Task Manager за ${targetYear} год`,
        `Архив ${encFilename} загружен на Яндекс.Диск (${remoteDir}). SHA-256: ${bundle.checksumSha256}`,
        html,
        canAttach
          ? [
              {
                filename: encFilename,
                content: encBuffer,
                contentType: "application/octet-stream",
              },
            ]
          : undefined
      );

      emailNotice = emailRes.ok
        ? canAttach
          ? " Зашифрованная копия также отправлена на вашу почту."
          : " Архив > 8 МБ: на почту отправлено уведомление без вложения."
        : ` (Письмо не отправлено: ${emailRes.error || "ошибка SMTP"})`;
    }

    await prisma.archiveLog.create({
      data: {
        year: targetYear,
        actionType: "OFFSITE_ARCHIVE",
        fileName: encFilename,
        checksumSha256: bundle.checksumSha256,
        sizeBytes: encBuffer.length,
        remoteUploaded: true,
        createdById: session.user.id,
        details: {
          ...bundle.stats,
          remotePath: `${remoteDir}/${encFilename}`,
        },
      },
    });

    return NextResponse.json({
      ok: true,
      fileName: encFilename,
      remotePath: `${remoteDir}/${encFilename}`,
      sizeBytes: encBuffer.length,
      checksumSha256: bundle.checksumSha256,
      message: `Архив за ${targetYear} год зашифрован и загружен на Яндекс.Диск (${remoteDir}/${encFilename}).${emailNotice}`,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[archive/offsite] Ошибка выгрузки на Яндекс.Диск:", message);
    return NextResponse.json(
      {
        error: `Не удалось выгрузить архив на Яндекс.Диск: ${message}. Проверьте, что rclone установлен и настроен remote '${rcloneRemote}'.`,
      },
      { status: 500 }
    );
  } finally {
    if (tmpDir) {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}