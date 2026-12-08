-- Журнал годовых архивов, очисток и внесерверных бэкапов.
-- Миграция аддитивная и безопасна для существующих данных.

CREATE TABLE "ArchiveLog" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "actionType" TEXT NOT NULL,
    "fileName" TEXT,
    "checksumSha256" TEXT,
    "sizeBytes" INTEGER,
    "remoteUploaded" BOOLEAN NOT NULL DEFAULT false,
    "details" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ArchiveLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ArchiveLog_year_actionType_idx" ON "ArchiveLog"("year", "actionType");

ALTER TABLE "ArchiveLog"
    ADD CONSTRAINT "ArchiveLog_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;