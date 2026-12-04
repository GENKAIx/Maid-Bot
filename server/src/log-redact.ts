import util from "node:util";

// Секреты в логах (24.11.2026). grammY кладёт адрес запроса с токеном бота в текст ошибки
// («request to https://api.telegram.org/bot<токен>/setWebhook failed»), и он попадал в docker logs.
// Всё, что сервер пишет через console, и падение процесса проходят здесь: известные секреты из .env
// заменяются на «<скрыто>», любой токен Telegram-бота (цифры:строка) — на «<токен бота>».

// Личный текст в журнале (ревью Б-28, 04.12.2026): журнал хранит хостинг, и личному там не место. Места, где сервер сам пишет
// сбои разбора и ответа модели, пишут только код, длину и номер записи (llm.ts errLine, droppedLine ниже). Здесь — страховка для
// остального: у ошибки grammY (GrammyError) в журнал не идёт payload — в нём текст отправленного сообщения; у ошибки разбора JSON
// (SyntaxError) — кусок разбираемого текста в кавычках.

const BOT_TOKEN_RE = /\d{6,12}:[A-Za-z0-9_-]{30,}/g;
const METHODS = ["log", "info", "warn", "error", "debug"] as const;
let installed = false;

/** Убирает секреты из строки. Короче 8 символов не считаются секретом (иначе зацепит обычные слова). */
export function redactSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 8) out = out.split(s).join("<скрыто>");
  return out.replace(BOT_TOKEN_RE, "<токен бота>");
}

/** Отброшенное при разборе (parse.ts dropped) — для журнала: что и почему, без значений (названия, даты, суммы в «…» и даты
 *  ГГГГ-ММ-ДД заменены). «tasks: «Приём у врача» — уже план» → «tasks: «…» — уже план». */
export function droppedLine(list: readonly string[]): string {
  return list.map((d) => d.replace(/«[^»]*»/g, "«…»").replace(/\d{4}-\d{2}-\d{2}/g, "<дата>")).join("; ");
}

/** Текст SyntaxError без куска разбираемого текста: JSON.parse пишет его в кавычках («Unexpected token 'С', "{"title": "Встреча
 *  с С"... is not valid JSON»), а внутри бывают свои кавычки — поэтому всё от первой кавычки до « is not valid JSON» (или до конца)
 *  заменяется на «…». */
export function scrubSyntaxMessage(m: string): string {
  const i = m.search(/['"]/);
  if (i < 0) return m;
  const tail = /( is not valid JSON[\s\S]*)$/.exec(m.slice(i));
  return `${m.slice(0, i)}…${tail ? tail[1] : ""}`;
}

/** Ошибка для журнала без личного текста: ошибка grammY — без payload (стек и текст ошибки остаются), SyntaxError — без куска
 *  разбираемого текста. Остальное — как есть. */
export function scrubLogArg(a: unknown): unknown {
  if (!(a instanceof Error)) return a;
  const x = a as Error & { payload?: unknown };
  const quoted = x.name === "SyntaxError";
  if (!("payload" in x) && !quoted) return a;
  const msg = quoted ? scrubSyntaxMessage(x.message) : x.message;
  // Первая строка стека — «имя: текст ошибки» (в ней тот же кусок); у многострочного текста — несколько строк до «    at …».
  const rest = (x.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l));
  return [`${x.name}: ${msg}`, ...rest].join("\n");
}

/** Один раз при запуске: console.* и необработанные ошибки печатаются уже без секретов. Падение остаётся падением (код 1). */
export function installLogRedaction(secrets: readonly string[]): void {
  if (installed) return;
  installed = true;
  const list = secrets.filter(Boolean);
  for (const k of METHODS) {
    const orig = console[k].bind(console);
    console[k] = (...args: unknown[]) => orig(redactSecrets(util.format(...args.map(scrubLogArg)), list));
  }
  const die = (e: unknown) => {
    console.error("[fatal]", e);
    process.exit(1);
  };
  process.on("uncaughtException", die);
  process.on("unhandledRejection", die);
}
