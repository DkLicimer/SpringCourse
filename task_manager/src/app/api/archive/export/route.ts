// src/app/api/archive/export/route.ts
import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { getTodayChitaDateStr } from "@/lib/date";
import { buildYearArchiveBundle } from "@/lib/archiveExport";

export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session || session.user.role !== "ADMIN") {
    return NextResponse.json({ error: "Доступ разрешен только руководителю" }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const currentChitaYear = parseInt(getTodayChitaDateStr().slice(0, 4), 10);
  const targetYear = parseInt(searchParams.get("year") || String(currentChitaYear - 1), 10);

  if (!Number.isInteger(targetYear) || targetYear < 2000 || targetYear > 2100) {
    return NextResponse.json({ error: "Некорректный архивный год" }, { status: 400 });
  }

  try {
    const bundle = await buildYearArchiveBundle(targetYear);

    await prisma.archiveLog
      .create({
        data: {
          year: targetYear,
          actionType: "EXPORT",
          fileName: bundle.filename,
          checksumSha256: bundle.checksumSha256,
          sizeBytes: bundle.zipBuffer.length,
          remoteUploaded: false,
          createdById: session.user.id,
          details: bundle.stats,
        },
      })
      .catch((err) => console.error("[archive/export] Ошибка записи в ArchiveLog:", err));

    return new NextResponse(bundle.zipBuffer as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${bundle.filename}"`,
        "Content-Length": String(bundle.zipBuffer.length),
        "X-Archive-Sha256": bundle.checksumSha256,
        "Cache-Control": "no-store",
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("Ошибка при создании годового архива:", message);
    return NextResponse.json({ error: "Ошибка сервера при экспорте: " + message }, { status: 500 });
  }
}