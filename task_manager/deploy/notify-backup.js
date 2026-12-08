// deploy/notify-backup.js
// Использование:
//   node deploy/notify-backup.js ok <fileName> <sizeBytes> <sha256>
//   node deploy/notify-backup.js fail "<message>"
const crypto = require("node:crypto");
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.cwd());

delete process.env.PGUSER;
delete process.env.PGPASSWORD;
delete process.env.PGHOST;
delete process.env.PGPORT;
delete process.env.PGDATABASE;

const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");
const pg = require("pg");
const nodemailer = require("nodemailer");

async function sendAdminAlerts(prisma, text) {
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    select: { id: true, name: true, email: true, vkUserId: true, notifyEmail: true, notifyVk: true },
  });

  for (const admin of admins) {
    try {
      await prisma.notification.create({
        data: {
          userId: admin.id,
          text,
          link: "/app/dashboard",
        },
      });
    } catch {
      // игнорируем
    }

    if (admin.notifyEmail && admin.email && process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      try {
        const port = Number(process.env.SMTP_PORT || 465);
        const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST.trim(),
          port,
          secure,
          auth: { user: process.env.SMTP_USER.trim(), pass: process.env.SMTP_PASS.trim() },
          connectionTimeout: 10000,
          greetingTimeout: 10000,
          socketTimeout: 15000,
        });
        const from = process.env.SMTP_FROM?.trim() || `"Task Manager" <${process.env.SMTP_USER.trim()}>`;
        await transporter.sendMail({
          from,
          to: admin.email,
          subject: "⚠️ Ошибка резервного копирования | Task Manager",
          text,
        });
      } catch (err) {
        console.error("[notify-backup] Email error:", err.message || err);
      }
    }

    if (admin.notifyVk && admin.vkUserId && process.env.VK_GROUP_TOKEN) {
      try {
        const body = new URLSearchParams({
          access_token: process.env.VK_GROUP_TOKEN.trim(),
          v: process.env.VK_API_VERSION?.trim() || "5.199",
          peer_id: String(admin.vkUserId),
          random_id: String(crypto.randomInt(1, 2147483647)),
          message: `🚨 ${text}`,
          dont_parse_links: "1",
        });
        await fetch("https://api.vk.com/method/messages.send", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: body.toString(),
          signal: AbortSignal.timeout(8000),
        });
      } catch (err) {
        console.error("[notify-backup] VK error:", err.message || err);
      }
    }
  }
}

async function main() {
  const status = process.argv[2];
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }

  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const adapter = new PrismaPg(pool);
  const prisma = new PrismaClient({ adapter });

  try {
    const chitaYear = Number(
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Chita", year: "numeric" }).format(new Date())
    );

    if (status === "ok") {
      const fileName = process.argv[3] || null;
      const sizeBytes = Number(process.argv[4] || 0) || null;
      const checksumSha256 = process.argv[5] || null;

      await prisma.archiveLog.create({
        data: {
          year: chitaYear,
          actionType: "OFFSITE_BACKUP",
          fileName,
          sizeBytes,
          checksumSha256,
          remoteUploaded: true,
        },
      });
    } else {
      const msg = process.argv[3] || "Сбой ночного внесерверного бэкапа на Яндекс.Диск.";
      await sendAdminAlerts(prisma, msg);
    }
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("[notify-backup] fatal:", err.message || err);
  process.exit(1);
});