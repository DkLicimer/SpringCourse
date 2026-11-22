// Проверка отправки почты с ТЕМИ ЖЕ настройками, что использует приложение (.env).
//   cd ~/app && node deploy/test-mail.js получатель@example.com
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.cwd());
const nodemailer = require("nodemailer");

const to = process.argv[2];
if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
  console.error("Использование: node deploy/test-mail.js получатель@example.com");
  process.exit(1);
}

const host = process.env.SMTP_HOST;
const port = Number(process.env.SMTP_PORT || 465);
const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
const user = process.env.SMTP_USER;
const pass = process.env.SMTP_PASS;
const rawFrom = (process.env.SMTP_FROM || "").trim();
const from = rawFrom
  ? rawFrom.includes("<")
    ? rawFrom
    : `"Task Manager" <${rawFrom}>`
  : `"Task Manager" <${user}>`;

if (!host || !user || !pass) {
  console.error("В .env не заданы SMTP_HOST / SMTP_USER / SMTP_PASS. Выполните: bash deploy/set-env.sh smtp");
  process.exit(1);
}

const transporter = nodemailer.createTransport({
  host,
  port,
  secure,
  auth: { user, pass },
  connectionTimeout: 10000,
  greetingTimeout: 10000,
  socketTimeout: 15000,
});

(async () => {
  console.log(`Сервер: ${host}:${port} (secure=${secure}), логин: ${user}, From: ${from}`);
  try {
    await transporter.verify();
    console.log("✔ Подключение и аутентификация выполнены.");
    const info = await transporter.sendMail({
      from,
      to,
      subject: "Проверка почты Task Manager",
      text: "Если вы читаете это письмо, отправка уведомлений из приложения настроена правильно.",
    });
    console.log("✔ Письмо отправлено:", info.response || info.messageId);
    console.log("Проверьте ящик получателя, в том числе папку «Спам».");
  } catch (e) {
    console.error("✖ Ошибка:", e.code || "", e.message);
    if (["ETIMEDOUT", "ECONNREFUSED", "ESOCKET", "ECONNECTION"].includes(e.code)) {
      console.error("→ Сервер не может подключиться к почтовому серверу: проверьте порт 465/443 или хост.");
    } else if (e.code === "EAUTH") {
      console.error("→ Неверный логин или пароль SMTP.");
    }
    process.exit(1);
  }
})();