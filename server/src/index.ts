import path from "node:path";
import { GrammyError } from "grammy";
import { createApi } from "./api.ts";
import { createBot } from "./bot.ts";
import { config, drawDirOf, drawReadDirOf } from "./config.ts";
import { Store } from "./db.ts";
import { callLlm, isOpenRouter, llmReady, onLlmCall, onLlmUsage, setLiteModel } from "./llm.ts";
import { sendUserCopy } from "./backup.ts";
import { SelfDeletes } from "./self-delete.ts";
import type { User } from "./db.ts";
import { Pipeline } from "./pipeline.ts";
import { callDraw, drawReady } from "./draw.ts";
import { WIDGET_UPDATES } from "./widget.ts";
import { Push } from "./push.ts";
import { Scheduler } from "./scheduler.ts";
import { makeSend } from "./send.ts";
import { DbCopies, dbFileBytes, NO_KEY_NOTE, sendEach, takeUpgradeSnapshot } from "./snapshot.ts";
import { botWebhook, trackUpdates, webhookSecret } from "./webhook.ts";
import { keepTrying } from "./tg-net.ts";
import { Alerts, noteSendFailure } from "./alerts.ts";
import { desktopTokenNote, isAdmin } from "./auth.ts";
import { flushFeatures } from "./feature-events.ts";
import { AiGate } from "./access.ts";
import { Billing, billingSecret } from "./billing.ts";
import { installLogRedaction } from "./log-redact.ts";
import { loadTariffs, watchTariffs } from "./tariffs.ts";
import { loadSwitches, watchSwitches } from "./switches.ts";
import { loadPrompts, watchPrompts } from "./prompts.ts";
import { loadRina, rinaDefaults, watchRina } from "./rina.ts";
import { noteBotUpdate, noteLlmCall, ServerMeter } from "./server-metrics.ts";
import { OpenRouterBill } from "./openrouter-bill.ts";

// Запуск. Чего не хватает в .env — та часть выключена, остальное работает.
// База: DATABASE_URL (Postgres на Render) или файл SQLite из DB_FILE.

// Сначала — чтобы ни одна строка лога (и падение) не вывела токен бота или ключи.
installLogRedaction([config.telegramToken, config.llm.apiKey, config.stt.apiKey, config.drawing.apiKey, config.drawing.openrouterKey,
  config.databaseUrl, config.push.privateKey, config.openrouterManagementKey,
  // Запасной DESKTOP_TOKEN не действует (ревью Б-11), но если строка осталась в .env — её значение в лог тоже не попадёт.
  process.env.DESKTOP_TOKEN?.trim() ?? ""]);
{
  const note = desktopTokenNote(config.desktopTokenLeft);
  if (note) console.warn(note);
}

// Папка снимков (snapshot.ts): ночные копии и копии «перед обновлением схемы» — рядом с файлом SQLite; у Postgres — нет.
const snapshotDir = config.dbFile && !config.databaseUrl ? path.join(path.dirname(config.dbFile), "snapshots") : null;
// Папка нарисованных картинок (шаг 55, ревью Н-14): у SQLite — рядом с базой, у Postgres — картинки в базе (DRAW_DIR меняет).
const drawDir = drawDirOf(config);
// Откуда читать уже лежащие файлами картинки, когда новые пишутся в базу (DRAW_DIR=db после жизни с папкой).
const drawReadDir = drawReadDirOf(config);
// Есть непройденные шаги схемы — сначала копия базы (Н-13); не снялась или база от более новой версии — не запускаемся.
const store = await Store.open(config.databaseUrl || config.dbFile, {
  drawDir,
  drawReadDir,
  beforeMigrate: async (s, from, to) => {
    const file = snapshotDir ? await takeUpgradeSnapshot(s, snapshotDir, from, to) : null;
    console.log(`[start] схема базы ${from} → ${to}: ` + (file ? `копия перед обновлением — snapshots/${path.basename(file)}`
      : s.driver.dialect === "sqlite" ? "без копии (база не в файле)" : "копию делает провайдер базы (Postgres)"));
  },
}).catch((e: Error) => {
  console.error(`[start] база не открыта, сервер не запущен: ${e.message}`);
  process.exit(1);
});
console.log(`[start] база: ${config.databaseUrl ? "Postgres" : "SQLite " + config.dbFile}`);
// Прежние картинки — из базы в файлы (шаг 55). Не вышло (диск полон, нет прав) — остаются в базе и отдаются оттуда, сервер работает.
if (drawDir) {
  try {
    const moved = await store.moveDrawingsToFiles();
    console.log(`[start] картинки: файлами в ${drawDir}` + (moved ? `, перенесено из базы: ${moved}` : ""));
    // Место в файле SQLite после переноса освобождается только сжатием — один раз, сразу после переноса.
    if (moved && store.driver.dialect === "sqlite") await store.raw("VACUUM");
  } catch (e) {
    console.error(`[start] картинки не перенесены в ${drawDir}: ${(e as Error).message}`);
  }
} else {
  // Новые — в базу. Картинки, что уже лежат файлами (раньше была папка), — обратно в базу, иначе они перестали бы отдаваться.
  try {
    const { moved, left } = await store.moveDrawingsToDb();
    console.log("[start] картинки: в базе (папки нет: Postgres или DRAW_DIR=db)" + (moved ? `, возвращено из файлов: ${moved}` : ""));
    if (left) console.error(`[start] картинки: ${left} шт. записаны файлами, а файлов нет` + (drawReadDir ? ` в ${drawReadDir}` : "")
      + " — они не отдаются; задайте DRAW_DIR = папка, где они лежат");
  } catch (e) {
    console.error(`[start] картинки не возвращены из файлов в базу: ${(e as Error).message}`);
  }
}
// Тарифы из базы (tariffs.ts): прочитать сейчас и перечитывать раз в минуту — админка меняет их без выкладки.
await loadTariffs(store);
watchTariffs(store);
// Переключатели функций (этап 6, switches.ts): из базы при запуске и раз в минуту — как тарифы.
await loadSwitches(store);
watchSwitches(store);
// Промпты (prompts.ts): действующие версии из базы при запуске и раз в минуту — админка правит тексты для ИИ без выкладки.
await loadPrompts(store);
watchPrompts(store);
// «Редактор Рины» (rina.ts): набор «как в коде» из desktop/renderer/rina-default.js (нет файла — падаем при запуске, а не на первом
// опросе), действующая версия из базы при запуске и раз в минуту — тег уходит программе на ПК в /api/today.
rinaDefaults();
await loadRina(store);
watchRina(store);
const pipeline = new Pipeline(store, callLlm, config.publicUrl);
// Рисование — только при DRAWING=on и ключе (draw.ts drawReady, решение 65); иначе «Рисовать я пока не умею.».
if (drawReady()) pipeline.draw = callDraw;
// Платный доступ (access.ts): одна проверка перед ИИ — в конвейере (сообщения, поправки, повтор), планировщике, боте и API.
const gate = new AiGate(store);
pipeline.gate = gate;
// «Записать в профиль?» (you.ts aboutOffer) — как уведомление с кнопками: Telegram, push, облачко виджета.
pipeline.onAbout = (u, text, buttons) => send(u, text, "neutral", buttons, "note");
// Расход модели, рисования и голоса — по дням и назначениям (таблица llm_usage), на сайте — «Настройки» → «Расход».
onLlmUsage((x) => void store.addUsage(new Date(), x).catch((e) => console.error("[usage]", e)));
// Каждая попытка (и удачная, и упавшая) — строкой в журнал llm_calls: время ответа, цена, код ошибки (админка → «Здоровье»).
onLlmCall((x) => {
  noteLlmCall(Boolean(x.error)); // и в «вызовы модели в минуту» нагрузки сервера (server-metrics.ts)
  void store.addLlmCall(new Date(), x).catch((e) => console.error("[llm calls]", e));
});

// Дешёвая модель вместо основной — если владелец выбрал её командой /model.
setLiteModel((await store.kvGet("model:lite")) === "1");

if (!llmReady()) console.warn("[start] LLM_API_KEY не задан — разбор сообщений не работает");

const push = new Push(store, config.push);
if (!push.ready) console.warn("[start] VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY не заданы — push выключен (npm --workspace server run vapid)");

let scheduler: Scheduler | null = null;
let webhook: ((req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => unknown) | undefined;

const tg = config.telegramToken ? createBot(store, pipeline, () => scheduler) : null;
let updates: ReturnType<typeof trackUpdates> | null = null;
if (tg) {
  // Апдейты бота в минуту (server-metrics.ts): и вебхук, и long polling идут через handleUpdate. Поздние ошибки — в журнал,
  // идущие разборы остановка дожидается (webhook.ts trackUpdates).
  updates = trackUpdates(tg.bot, { onUpdate: noteBotUpdate });
  if (config.publicUrl) webhook = botWebhook(tg.bot, config.telegramToken);
} else console.warn("[start] TELEGRAM_BOT_TOKEN не задан — бот выключен");
// Подписка Telegram Stars (billing.ts): без бота ссылок на оплату нет, сроки всё равно кончаются по расписанию.
const billing = tg?.billing ?? new Billing(store, null, { secret: billingSecret(config.telegramToken || "no-bot") });

// Уведомление уходит всюду, где пользователь есть: в Telegram и на все push-подписки браузеров.
// Сборка — send.ts. Сбой отправки в Telegram — в счёт правила send_fail (alerts.ts; «бот заблокирован» не в счёт) и дальше, как раньше.
const { send, deliver } = makeSend({ store, push, telegram: tg?.send, onTelegramFail: noteSendFailure });
// Письма о подписке, ответы на обращения и письма об аккаунте (billing.notify) — тем же путём: лента, Web Push, Telegram.
billing.deliver = deliver;
// Копия записей человека в Telegram — как часто он выбрал (backup.ts sendUserCopy: никогда, раз в неделю, каждый день), ночью
// без звука; на сайте — «Скачать копию».
const backup = tg
  ? (u: User, now: Date) => sendUserCopy({ store, sendFile: (x, name, data, caption) => tg.sendFile(x, name, data, caption, { silent: true }).then(() => {}) }, u, now)
  : undefined;
// Код входа в админку сайта (admin.ts) и оповещения владельцу (alerts.ts) — только в Telegram, не в ленту уведомлений: её видит и виджет на ПК.
const adminCode = tg ? async (u: User, text: string) => void (await tg.send(u, text, "neutral").catch((e) => { noteSendFailure(e); throw e; })) : undefined;
/** Все админы (isAdmin) с Telegram — получатели оповещений и ночной копии базы. */
const owners = async () => (await store.users()).filter((u) => isAdmin(u, "session"));
// Оповещения владельцу по порогам (alerts.ts): правила в базе, проверка раз в 5 минут из такта планировщика.
const alerts = new Alerts(store, {
  notify: async (text) => {
    let n = 0;
    if (adminCode) for (const u of await owners()) await adminCode(u, text).then(() => n++, (e) => console.error("[alerts]", e));
    return n;
  },
  dbBytes: () => (config.databaseUrl ? null : dbFileBytes(config.dbFile)),
  webhookErrorAt: tg && config.publicUrl ? async () => ((await tg.bot.api.getWebhookInfo()).last_error_date ?? 0) * 1000 || null : undefined,
});
// Ночная копия всей базы (snapshot.ts): 04:00 по поясу владельца, снимок в snapshots/ рядом с базой, сжатый — владельцу в Telegram.
const copies = new DbCopies(store, {
  dir: snapshotDir,
  dbFile: config.databaseUrl ? null : config.dbFile,
  // Шифрование того, что уходит с сервера (ревью Б-13, backup-crypt.ts): на сервере только открытый ключ.
  publicKey: config.backupPublicKey,
  send: tg
    ? async (name, data, caption) => sendEach((await owners()).filter((u) => u.chat_id), async (u) => {
      const msg = await tg.sendFile(u, name, data, caption);
      // Копия в чате живёт DB_COPY_MSG_KEEP_MS, потом бот её убирает (password.ts SecretMessages, kind dbcopy): удалённый
      // аккаунт не лежит в старых копиях в Telegram бессрочно.
      if (msg) await tg.secrets.add({ user: u.id, chat: String(u.chat_id), msg, at: Date.now(), kind: "dbcopy" })
        .catch((e) => console.error("[snapshot] копия в чате не запомнена:", (e as Error)?.message ?? e));
    })
    : undefined,
});
if (copies.mode === "sqlite" && copies.encryption !== "on") {
  console.warn(`[start] ${copies.encryption === "bad" ? `копии базы не уходят с сервера: ${copies.keyProblem}` : NO_KEY_NOTE}`);
}
// «Счёт OpenRouter» (openrouter-bill.ts): управляющим ключом — /activity и /credits; «потрачено сегодня/неделя/месяц» — ключами
// самого сервера, которые идут через OpenRouter (LLM, рисование, голос). Раз в час из такта планировщика и по кнопке в админке.
const openrouter = new OpenRouterBill(store, {
  key: config.openrouterManagementKey,
  usageKeys: [isOpenRouter(config.llm.baseUrl) ? config.llm.apiKey : "", config.drawing.apiKey ? "" : config.drawing.openrouterKey,
    isOpenRouter(config.stt.baseUrl) ? config.stt.apiKey : ""],
});
// Удаление аккаунта самим человеком (self-delete.ts): в срок — тот же путь, что у админки (сперва отменить продление подписки),
// накануне — письмо. Раз в 10 минут из такта.
const selfDeletes = new SelfDeletes({
  store,
  cancelSub: (x) => billing.cancel(x),
  tellChat: (chat, text) => billing.tellChat(chat, text).then(() => {}),
  forget: (x) => gate.forget(x),
  // Письма — тем же путём, что письма об аккаунте и подписке (лента, Web Push, Telegram; текст экранируется).
  say: (x, text) => billing.notify(x, text, false).then(() => {}),
});
scheduler = new Scheduler(store, llmReady() ? callLlm : null, send, backup);
scheduler.aiFor = (u, now) => gate.allowed(u, now);
scheduler.extra = async (now) => {
  // Счётчики фич из памяти — в базу, не чаще раза в минуту (feature-events.ts).
  await flushFeatures(store, now.getTime()).catch((e) => console.error("[features]", e));
  await pipeline.retryFailed((u, text, emotion) => send(u, text, emotion), now);
  // Раз в час: кончившиеся пробы и подписки → free с письмом и кнопкой оплаты; за 3 дня до конца отменённой — напоминание.
  if (await store.once(`billing:${now.toISOString().slice(0, 13)}`)) await billing.expire(now).catch((e) => console.error("[billing]", e));
  // Ночная копия — до проверки правил: неудача сразу попадает в правило backup.
  const tz = (await owners())[0]?.tz ?? config.defaultTimezone;
  if (await copies.due(now, tz)) {
    const r = await copies.run(now).catch((e) => (console.error("[snapshot]", e), null));
    if (r) console.log("[snapshot]", r.status, r.file, r.problem || r.note || "");
  }
  // Удаления по просьбе самих людей, чей срок пришёл, и письма накануне.
  await selfDeletes.tick(now).catch((e) => console.error("[self-delete]", (e as Error).message));
  // Оповещения владельцу (alerts.ts): раз в 5 минут, сводка новичков — раз в сутки после 06:00 UTC.
  await alerts.check(now).catch((e) => console.error("[alerts]", e));
  // Счёт OpenRouter — раз в час, без ожидания: медленный OpenRouter не держит такт с напоминаниями; ошибки — статусом в админке.
  openrouter.hourlyInBackground(now);
  // Сообщения бота с паролем и ключом /token (password.ts, ревью Б-08): прошли сутки, пароль сменили или ключ закрыли — убрать.
  if (tg) await tg.secrets.sweep(now.getTime()).catch((e) => console.error("[secret msg]", (e as Error)?.message ?? e));
};
scheduler.start();
// Нагрузка сервера раз в минуту (server-metrics.ts): снимок в server_metrics, 7 дней; админка → «Здоровье сервера».
const meter = new ServerMeter(store, {
  dbBytes: () => (config.databaseUrl ? null : dbFileBytes(config.dbFile)),
  diskPath: config.databaseUrl ? process.cwd() : path.dirname(config.dbFile),
  queue: () => pipeline.inWork,
});
meter.start();
// Вопросы «добавить?» без ответа дольше суток — закрыть (ничего не создают).
const sweep = setInterval(() => void pipeline.sweepProposals().catch((e) => console.error("[proposals]", e)), 10 * 60_000);
void pipeline.sweepProposals().catch(() => {});

let botName: string | undefined;
const server = createApi({ store, pipeline, send, webhook, webDir: config.webDir, desktopDir: config.desktopDir, push, botName: () => botName, adminCode, billing, alerts, copies, llmRpm: config.llm.rpm, openrouter, secrets: tg?.secrets });
server.listen(config.port, async () => {
  console.log(`[start] сервер: http://localhost:${config.port}`);
  if (!tg) return;
  // Telegram недоступен при запуске — не падать (раньше сервер выключался и перезапускался по кругу, а с ним сайт и виджет):
  // пробовать ещё, пока не выйдет (tg-net.ts keepTrying, ревью 03.12.2026, Н-11).
  const alive = () => !stopping;
  // Неверный токен (401) или бота уже держит другой сервер (409) — повтор не поможет, а удаление вебхука отняло бы бота у того сервера.
  const fatal = (e: unknown) => e instanceof GrammyError && (e.error_code === 401 || e.error_code === 409);
  // Имя бота (ссылка на экране входа) — тоже пока не выйдет: Telegram мог быть недоступен при запуске.
  void keepTrying("имя бота", async () => void (botName = (await tg.bot.api.getMe()).username), { alive, fatal });
  if (config.publicUrl) {
    void keepTrying("webhook", () => tg.bot.api.setWebhook(`${config.publicUrl}/webhook`, { allowed_updates: WIDGET_UPDATES, secret_token: webhookSecret(config.telegramToken) }), { alive, fatal })
      .then((ok) => ok && console.log("[start] бот: webhook", `${config.publicUrl}/webhook`));
  } else {
    // bot.start завершается только остановкой (shutdown) или ошибкой (нет сети при входе, второй сервер с тем же ботом) — тогда заново.
    void keepTrying("long polling", async () => {
      await tg.bot.api.deleteWebhook();
      await tg.bot.start({ allowed_updates: WIDGET_UPDATES, onStart: (me) => console.log(`[start] бот @${me.username}: long polling`) });
    }, { alive, fatal });
  }
});

let stopping = false;

const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  // Такт, что идёт, и разборы сообщений, которым Telegram уже получил «принято», — доделать (вместе не дольше 20 с: Render ждёт
  // около 30 с), иначе база закроется посреди письма или записи (ревью 03.12.2026, Н-01).
  let ticked = false;
  await Promise.race([
    Promise.allSettled([scheduler?.stop().then(() => (ticked = true)), updates?.drain(20_000)]),
    new Promise((done) => setTimeout(done, 20_000)),
  ]);
  // Такт не успел — снять отметки писем, что собирались: после перезапуска они придут, а не пропадут на день.
  if (!ticked) await scheduler?.abandon();
  meter.stop();
  clearInterval(sweep);
  if (tg && !config.publicUrl) await tg.bot.stop().catch((e) => console.error("[stop] бот", e.message));
  // Запросы, что ещё идут, досчитывают свои счётчики фич — ждём их не дольше 3 с, потом пишем пачку и закрываем базу.
  await new Promise<void>((done) => {
    const t = setTimeout(done, 3000);
    server.close(() => (clearTimeout(t), done()));
    server.closeIdleConnections();
  });
  await flushFeatures(store, Date.now(), true).catch((e) => console.error("[features]", e));
  await store.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
