-- Добавляем настройки уведомлений, привязку ВКонтакте и ключ дедупликации автонапоминаний.
-- Миграция аддитивная и безопасна для существующих данных.

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "dedupKey" TEXT;

-- AlterTable
ALTER TABLE "User"
    ADD COLUMN "notifyEmail" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "notifyVk" BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN "vkLinkCode" TEXT,
    ADD COLUMN "vkLinkCodeExpiresAt" TIMESTAMP(3),
    ADD COLUMN "vkUserId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Notification_dedupKey_key" ON "Notification"("dedupKey");

-- CreateIndex
CREATE UNIQUE INDEX "User_vkUserId_key" ON "User"("vkUserId");

-- CreateIndex
CREATE UNIQUE INDEX "User_vkLinkCode_key" ON "User"("vkLinkCode");