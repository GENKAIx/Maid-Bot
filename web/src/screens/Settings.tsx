import { useRemoteReload } from "../remote";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { clientHeaders, get, getToken, post } from "../api";
import { daysLeft, isPayUrl, planView, promoAllowed, resetText, todayBars, type Access } from "../billing";
import { promoInput } from "../announce";
import { SupportCard } from "./Support";
import { AskSheet, LoadError, NoteBar, Ring, Spinner, useNote } from "../components";
import { plural } from "../habitpanel";

const sessionsText = (n: number) => `${n} ${plural(n, "вход", "входа", "входов")}`;
import { backupName, backupProblem, failNote } from "../notice";
import { currentSubscription, isIos, pushSupported, standalone, subscribe, unsubscribe } from "../push";
import { getTheme, setTheme, type Theme } from "../theme";
import { track } from "../usage";
import { UpdateCard } from "./Widget";
import { PasswordSheet } from "./PasswordSheet";
import { PcTracking } from "./PcTracking";
import { passwordDoneText, sessionName } from "../password";

// «Настройки → Программа» (27.11.2026, дизайн v2 — docs/design/дизайн-v2-2026-11-27.html, экран «Настройки»): слева оглавление,
// справа группы — Тариф (дни кольцом, остатки на сегодня полосками, оплата, промокод), Вид (тема на этом устройстве),
// Уведомления (push на этом устройстве, «Проверить», куда доставлялись), Вход и устройства (входы, «Выйти там», обновление
// программы на ПК), Ваши данные (кому уходят записи — ИИ-сервису, копия, как часто копия в Telegram, удалить аккаунт с отсрочкой
// и отменой, выход), Помощь
// («Написать нам»). Расход модели пользователю не показываем — он в админке.
// Как и когда пишет Рина (характер, время сообщений, напоминания, игры) — «Рина → Персонализация» (MaidSettings.tsx).

interface Me {
  id: number; login: string | null; name: string; tz: string;
  access?: Access;
  /** Telegram привязан (копия записей приходит только туда). */
  chat_id?: string | null;
  /** Как часто копия записей приходит в Telegram (шаг 53, ревью Б-21). */
  backup_every?: string;
  /** Когда аккаунт сотрётся по просьбе (ревью Б-20); null — не просил или отменил. */
  delete_at?: string | null;
  /** Можно удалить аккаунт самому: владельцу и админам — false (сервер ответил бы 409); старый сервер — нет поля. */
  can_delete?: boolean;
  /** Кому уходят записи (ревью Б-07): абзац сервера, сервисы — из его настроек (server/src/ai-note.ts); старый сервер — нет. */
  ai_note?: string;
  sessions: { id: string; label: string; created_at: string; last_seen: string; current?: boolean }[];
}
interface PushInfo { key: string; subs: { endpoint: string; label: string; created_at: string; last_ok: string | null }[] }

const GROUPS = [["tariff", "Тариф"], ["look", "Вид"], ["push", "Уведомления"], ["devices", "Вход и устройства"], ["pc", "Время за ПК"], ["data", "Ваши данные"], ["help", "Помощь"]] as const;
type GroupId = (typeof GROUPS)[number][0];

/** Копия записей в Telegram (server/src/backup.ts BACKUP_EVERY): значение и подпись — как в боте (/backup). */
type BackupEvery = "never" | "week" | "day";
const COPY_EVERY: [BackupEvery, string][] = [["never", "Никогда"], ["week", "Раз в неделю"], ["day", "Каждый день"]];
const copyEveryDone = (v: BackupEvery) =>
  v === "never" ? "Копия в Telegram выключена." : v === "week" ? "Копия в Telegram — раз в неделю, в ночь на понедельник." : "Копия в Telegram — каждую ночь.";
/** Отсрочка удаления и срок копий базы — как на сервере (self-delete.ts SELF_DELETE_DAYS, snapshot.ts COPY_KEEP_DAYS;
 *  server/test/self-delete.test.ts сверяет). */
const ERASE_DAYS = 7;
const COPY_KEEP_DAYS = 30;
/** Когда сотрётся аккаунт — по поясу человека: «11 декабря в 12:00». */
function deleteWhen(iso: string, tz: string) {
  const o: Intl.DateTimeFormatOptions = { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" };
  try {
    return new Date(iso).toLocaleString("ru-RU", { ...o, timeZone: tz });
  } catch {
    return new Date(iso).toLocaleString("ru-RU", o);
  }
}

/** Группа настроек: заголовок (справа — действие) и карточка со строками. */
function Group({ id, title, action, children }: { id: GroupId; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="set-group" id={`set-${id}`} data-group={id}>
      <div className="set-group-head"><h3>{title}</h3>{action}</div>
      {children}
    </section>
  );
}
/** Строка настройки: слева название и пояснение, справа значение или кнопка. */
function Row({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-row-text"><b>{title}</b>{hint && <span>{hint}</span>}</div>
      {children && <div className="set-row-side">{children}</div>}
    </div>
  );
}

export function Settings({ version, onLogout }: { version?: number; onLogout: () => void }) {
  const [me, setMe] = useState<Me | null>(null);
  const [push, setPush] = useState<PushInfo | null>(null);
  const [here, setHere] = useState<string | null>(null);
  // Итог и сбой действий (уведомления, выход на устройстве, копия) — плашка; error — только сбой загрузки экрана.
  const [msg, say] = useNote();
  const [error, setError] = useState("");
  const [theme, pickTheme] = useState<Theme>(getTheme());
  const [at, setAt] = useState<GroupId>("tariff");
  // Открытый лист с вопросом: выйти на одном устройстве или на всех остальных.
  const [ask, setAsk] = useState<{ one: Me["sessions"][number] } | { all: true } | { erase: true } | null>(null);
  // Лист «Сменить пароль» (ревью Б-09).
  const [pw, setPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const body = useRef<HTMLDivElement>(null);

  async function load() {
    try {
      const [m, p, s] = await Promise.all([get<Me>("/api/me"), get<PushInfo>("/api/push/key"), currentSubscription().catch(() => null)]);
      setMe(m); setPush(p); setHere(s?.endpoint ?? null);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => { void load(); }, []);
  useRemoteReload(version, () => void load()); // поменяли где-то ещё (Telegram, другая вкладка) — перечитать, не мешая вводу
  // Оглавление подсвечивает группу, которая сейчас вверху экрана.
  useEffect(() => {
    const root = body.current;
    if (!root || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver((es) => {
      const top = es.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setAt((top.target as HTMLElement).dataset.group as GroupId);
    }, { rootMargin: "0px 0px -60% 0px" });
    root.querySelectorAll(".set-group").forEach((g) => io.observe(g));
    return () => io.disconnect();
  }, [me, push]);

  if (error && (!me || !push)) return <LoadError error={error} onRetry={() => { setError(""); void load(); }} />;
  if (!me || !push) return <Spinner />;

  const subscribedHere = Boolean(here && push.subs.some((s) => s.endpoint === here));
  const label = isIos() ? "iphone" : /Electron/.test(navigator.userAgent) ? "desktop" : /Android/.test(navigator.userAgent) ? "android" : "браузер";
  const canPush = pushSupported() && !(isIos() && !standalone());

  async function toggle() {
    say(null);
    try {
      if (subscribedHere) {
        await unsubscribe();
        say({ text: "Уведомления на этом устройстве выключены." });
      } else {
        const err = await subscribe(label);
        say(err ? { text: err, bad: true } : { text: "Готово: уведомления будут приходить сюда." });
      }
      await load();
    } catch (e) {
      say(failNote("Не получилось переключить уведомления", e));
    }
  }
  async function testPush() {
    say(null);
    try {
      const r = await post<{ sent: number }>("/api/push/test");
      say({ text: r.sent ? `Отправлено на ${r.sent} устр.` : "Подписок нет — сначала включите уведомления." });
    } catch (e) {
      say(failNote("Не получилось проверить уведомления", e));
    }
  }
  // Выход на другом устройстве и «на всех остальных» — после вопроса листом (решение 19), без confirm().
  const others = me.sessions.filter((s) => !s.current).length;
  async function dropSession(s: Me["sessions"][number]) {
    if (!me) return;
    setBusy(true);
    say(null);
    try {
      const r = await post<{ sessions: Me["sessions"] }>("/api/sessions/drop", { id: s.id });
      setMe({ ...me, sessions: r.sessions.map((x) => ({ ...x, current: me.sessions.find((y) => y.id === x.id)?.current })) });
      say({ text: `Вышли на «${sessionName(s.label)}».` });
    } catch (e) {
      say(failNote(`Не получилось выйти на «${sessionName(s.label)}»`, e));
    } finally {
      setBusy(false);
      setAsk(null);
    }
  }
  async function dropOthers() {
    if (!me) return;
    setBusy(true);
    say(null);
    try {
      const r = await post<{ dropped: number; sessions: Me["sessions"] }>("/api/sessions/drop-others");
      setMe({ ...me, sessions: r.sessions.map((x) => ({ ...x, current: me.sessions.find((y) => y.id === x.id)?.current })) });
      say({ text: r.dropped ? `Закрыто: ${sessionsText(r.dropped)}. Здесь вход остался.` : "Других входов уже нет." });
    } catch (e) {
      say(failNote("Не получилось выйти на остальных устройствах", e));
    } finally {
      setBusy(false);
      setAsk(null);
    }
  }
  // Копия: сервер отказал или связи нет — файл не скачивается (иначе в нём оказался бы текст ошибки), причина — в плашке.
  async function backup() {
    say(null);
    try {
      const r = await fetch("/api/backup", { headers: { ...clientHeaders(), Authorization: `Bearer ${getToken()}` } }).catch(() => null);
      if (!r) throw new Error("нет связи с сервером");
      if (!r.ok) throw new Error(backupProblem(r.status, await r.json().catch(() => null)));
      const blob = await r.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = backupName(r.headers.get("content-disposition"));
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      say(failNote("Копия не скачалась", e));
    }
  }
  // Копия записей в Telegram (ревью Б-21): как часто — сервер ставит выбранное (POST /api/settings), бот (/backup) — то же поле.
  async function copyEvery(v: BackupEvery) {
    if (!me || me.backup_every === v) return;
    setBusy(true);
    say(null);
    try {
      const r = await post<Me>("/api/settings", { backup_every: v });
      setMe({ ...me, backup_every: r.backup_every });
      say({ text: copyEveryDone(v) });
    } catch (e) {
      say(failNote("Не получилось поменять копию в Telegram", e));
    } finally {
      setBusy(false);
    }
  }
  // Удалить аккаунт (ревью Б-20): просьба после вопроса листом — сотрётся через 7 дней, до срока отменяется здесь или в боте.
  async function eraseAccount(cancel: boolean) {
    if (!me) return;
    setBusy(true);
    say(null);
    try {
      const r = await post<{ delete_at: string | null; text: string }>(cancel ? "/api/account/delete/cancel" : "/api/account/delete", cancel ? {} : { confirm: true });
      setMe({ ...me, delete_at: r.delete_at });
      say({ text: r.text });
    } catch (e) {
      say(failNote(cancel ? "Не получилось отменить удаление" : "Не получилось попросить удалить аккаунт", e));
    } finally {
      setBusy(false);
      setAsk(null);
    }
  }
  const jump = (id: GroupId) => {
    setAt(id);
    document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };
  const when = (iso: string) => new Date(iso).toLocaleString("ru-RU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

  return (
    <div className="set">
      <nav className="set-toc" aria-label="Разделы настроек">
        {GROUPS.map(([id, title]) => (
          <button key={id} className={at === id ? "on" : ""} aria-current={at === id ? "true" : undefined} onClick={() => jump(id)}>{title}</button>
        ))}
      </nav>
      <div className="set-body" ref={body}>
        <Group id="tariff" title="Тариф">
          <TariffCard access={me.access} onChanged={() => void load()} />
        </Group>

        <Group id="look" title="Вид">
          <div className="card set-card">
            <Row title="Тема" hint="Запоминается на этом устройстве">
              <div className="segment" role="radiogroup" aria-label="Тема">
                {([["dark", "Тёмная"], ["light", "Светлая"], ["system", "Как в системе"]] as [Theme, string][]).map(([t, name]) => (
                  <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? "on" : ""} onClick={() => { setTheme(t); pickTheme(t); track("site.theme"); }}>{name}</button>
                ))}
              </div>
            </Row>
          </div>
        </Group>

        <Group id="push" title="Уведомления" action={<button onClick={testPush}>Проверить</button>}>
          <div className="card set-card">
            <Row title="На этом устройстве"
              hint={!pushSupported() ? "Этот браузер не поддерживает push-уведомления"
                : isIos() && !standalone() ? "На iPhone — только у приложения на экране «Домой»: Safari → «Поделиться» → «На экран Домой»"
                : subscribedHere ? "Включены: Рина пишет сюда" : "Выключены"}>
              <button role="switch" aria-checked={subscribedHere} aria-label="Уведомления на этом устройстве" className={`wp-toggle${subscribedHere ? " on" : ""}`}
                disabled={!canPush} onClick={() => void toggle()}><i /></button>
            </Row>
            {push.subs.map((s) => (
              <Row key={s.endpoint} title={<>{s.label}{s.endpoint === here && <span className="set-here"> · это устройство</span>}</>}
                hint={s.last_ok ? `доставлено ${when(s.last_ok)}` : "ещё не присылали"} />
            ))}
            {!push.key && <p className="muted small">На сервере не заданы ключи VAPID — push выключен.</p>}
          </div>
        </Group>

        <Group id="devices" title="Вход и устройства"
          action={others > 1 ? <button type="button" onClick={() => setAsk({ all: true })}>Выйти на всех остальных</button> : undefined}>
          <div className="card set-card">
            <Row title={me.login ?? me.name} hint={`Часовой пояс ${me.tz} · вход, которым не пользовались 90 дней, закрывается сам`} />
            {me.login && (
              <Row title="Пароль" hint="Для сайта и программы на ПК. Забыли? Напишите горничной в Telegram /password">
                <button type="button" onClick={() => setPw(true)}>Сменить пароль</button>
              </Row>
            )}
            {me.sessions.map((s) => (
              <Row key={s.id} title={<>{sessionName(s.label)}{s.current && <span className="set-here"> ✓ вы здесь</span>}</>}
                hint={`был ${new Date(s.last_seen).toLocaleDateString("ru-RU", { day: "numeric", month: "long" })}`}>
                {!s.current && <button type="button" onClick={() => setAsk({ one: s })}>Выйти там</button>}
              </Row>
            ))}
          </div>
          {ask && "one" in ask && (
            <AskSheet title={`Выйти на «${sessionName(ask.one.label)}»?`} text="Там придётся войти заново. Записи останутся."
              yes="Выйти там" busy={busy} onYes={() => void dropSession(ask.one)} onClose={() => !busy && setAsk(null)} />
          )}
          {ask && "all" in ask && (
            <AskSheet title="Выйти на всех остальных устройствах?"
              text={<><p>Закроются {sessionsText(others)} — везде, кроме этого устройства. Там придётся войти заново.</p><p>Записи останутся.</p></>}
              yes="Выйти на остальных" busy={busy} onYes={() => void dropOthers()} onClose={() => !busy && setAsk(null)} />
          )}
          {pw && (
            <PasswordSheet onClose={() => setPw(false)}
              onDone={(closed) => { setPw(false); say({ text: passwordDoneText(closed) }); void load(); }} />
          )}
          <UpdateCard />
        </Group>

        {/* Учёт времени за ПК (И-03): выключатель этого ПК, пауза, список игр и «Не считаются» — screens/PcTracking.tsx. */}
        <Group id="pc" title="Время за компьютером">
          <PcTracking />
        </Group>

        <Group id="data" title="Ваши данные">
          <div className="card set-card">
            {me.ai_note && <Row title="ИИ и ваши записи" hint={me.ai_note} />}
            <Row title="Копия всех записей" hint="Дневник, планы, задачи, привычки, сон и деньги одним файлом">
              <button onClick={() => void backup()}>Скачать копию</button>
            </Row>
            <Row title="Копия в Telegram"
              hint={me.chat_id ? "Тот же файл со всеми записями, кроме удалённых. Раз в неделю — в ночь на понедельник"
                : "Telegram не привязан, туда копия не придёт. Скачать её можно здесь"}>
              <div className="segment" role="radiogroup" aria-label="Копия в Telegram">
                {COPY_EVERY.map(([v, name]) => {
                  const on = (me.backup_every ?? "never") === v;
                  return <button key={v} role="radio" aria-checked={on} className={on ? "on" : ""} disabled={busy || !me.chat_id}
                    onClick={() => void copyEvery(v)}>{name}</button>;
                })}
              </div>
            </Row>
            {me.can_delete !== false && <Row title="Удалить аккаунт"
              hint={me.delete_at ? `Аккаунт удалится ${deleteWhen(me.delete_at, me.tz)}. До этого удаление можно отменить`
                : `Через ${ERASE_DAYS} дней сотрутся все записи, настройки и входы. До срока можно отменить`}>
              {me.delete_at
                ? <button type="button" disabled={busy} onClick={() => void eraseAccount(true)}>Отменить удаление</button>
                : <button type="button" className="ghost danger" disabled={busy} onClick={() => setAsk({ erase: true })}>Удалить аккаунт…</button>}
            </Row>}
            <Row title="Выйти на этом устройстве" hint="Записи останутся, войти можно снова">
              <button onClick={onLogout}>Выйти</button>
            </Row>
          </div>
          {ask && "erase" in ask && (
            <AskSheet title="Удалить аккаунт?"
              text={<>
                <p>Через {ERASE_DAYS} дней сотрутся все записи, настройки и входы: на сайте, в программе на ПК и в боте. До этого срока удаление можно отменить здесь или командой /delete_account в боте.</p>
                <p>Если идёт подписка Telegram, её продление отменится перед удалением.</p>
                <p>Из ночных копий базы записи уйдут не позже чем через {COPY_KEEP_DAYS} дней. Переписка с ботом и копии, которые уже пришли в Telegram файлом, остаются в чате: бот их удалить не может, их можно удалить в чате самому.</p>
              </>}
              yes={`Удалить через ${ERASE_DAYS} дней`} busy={busy} onYes={() => void eraseAccount(false)} onClose={() => !busy && setAsk(null)} />
          )}
        </Group>

        <Group id="help" title="Помощь">
          <SupportCard />
        </Group>
        {/* Внизу и прилипает к низу экрана: видно у любой группы, где бы ни нажали. */}
        {msg && <NoteBar note={msg} className="note-stick" onClose={() => say(null)} />}
      </div>
    </div>
  );
}

/** Промокод (этап 6, server/src/promo.ts POST /api/promo): дни добавляются к сроку; ответ сервера — одной строкой под полем. */
export function PromoForm({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const ok = promoInput(code);
  async function apply() {
    if (!ok) return;
    setBusy(true);
    try {
      const r = await post<{ text: string }>("/api/promo", { code: ok });
      setNote(r.text);
      setCode("");
      onDone();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="promo-form">
      <div className="row">
        <input value={code} maxLength={20} placeholder="Промокод" aria-label="Промокод" autoCapitalize="characters" onChange={(e) => setCode(e.target.value.toUpperCase())}
          onKeyDown={(e) => { if (e.key === "Enter") void apply(); }} />
        <button disabled={busy || !ok} onClick={() => void apply()}>Применить</button>
      </div>
      {note && <p className="small" role="status">{note}</p>}
    </div>
  );
}

/** «Тариф» (24.11.2026): план, срок, дни пробы; оплата — ссылкой на счёт в Telegram (POST /api/billing/link, берётся заранее,
 *  чтобы браузер не счёл окно оплаты всплывающим), отмена продления — POST /api/billing/cancel (доступ остаётся до конца срока). */
function TariffCard({ access, onChanged }: { access?: Access; onChanged: () => void }) {
  const v = planView(access);
  const [url, setUrl] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // quiet — ссылка заранее, при показе: не вышло — молча (кнопка «Получить ссылку» скажет причину по нажатию).
  async function link(quiet = false) {
    try {
      const r = await post<{ url?: string }>("/api/billing/link");
      if (isPayUrl(r.url)) { setUrl(r.url); setNote(""); } else if (!quiet) setNote("Сервер прислал непонятную ссылку на оплату.");
    } catch (e) {
      if (!quiet) setNote((e as Error).message);
    }
  }
  useEffect(() => { if (v.pay) void link(true); }, [v.pay]); // eslint-disable-line react-hooks/exhaustive-deps -- ссылка — раз на показ
  // Оплатили в Telegram и вернулись во вкладку — перечитать тариф (иначе висит «Пробный период» и кнопка второй оплаты).
  useEffect(() => {
    if (!v.pay && !v.resume) return;
    const back = () => { if (document.visibilityState === "visible") onChanged(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [onChanged, v.pay, v.resume]);
  async function change(what: "cancel" | "resume") {
    if (what === "cancel" && !confirm("Отменить продление подписки? Звёзды больше не спишутся, доступ останется до конца оплаченного срока.")) return;
    setBusy(true);
    try {
      const r = await post<{ text: string }>(`/api/billing/${what}`);
      setNote(r.text);
      onChanged();
    } catch (e) {
      setNote((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const days = daysLeft(access);
  const bars = todayBars(access?.today);
  const reset = resetText(access?.today);
  const [promo, setPromo] = useState(false);
  return (
    <div className="card set-card set-tariff">
      <div className="set-plan">
        {days !== null && <Ring value={Math.min(1, days / 30)} size={64} stroke={6}><b>{days}</b></Ring>}
        <div className="set-plan-text">
          <span className="muted small">Сейчас у вас</span>
          <b className="set-plan-name">{v.title}</b>
          <span className="muted small">{v.text}</span>
        </div>
        {(v.pay || v.cancel || v.resume) && (
          <div className="set-plan-acts">
            {v.pay && (url
              ? <a className="btn primary tg" href={url} target="_blank" rel="noopener noreferrer">⭐ Оплатить в Telegram</a>
              : <button className="primary" onClick={() => void link()}>Получить ссылку на оплату</button>)}
            {v.cancel && <button disabled={busy} onClick={() => void change("cancel")}>Отменить продление</button>}
            {v.resume && <button className="primary" disabled={busy} onClick={() => void change("resume")}>Возобновить продление</button>}
          </div>
        )}
      </div>
      {note && <p className="small" role="status">{note}</p>}
      {bars.length > 0 && (
        <div className="set-today">
          <p className="small"><b>Остатки на сегодня</b>{reset && <span className="muted"> · {reset}</span>}</p>
          <div className="set-bars">
            {bars.map((x) => (
              <div key={x.title} className="set-bar">
                <div><b className="set-bar-num">{x.used}</b> <span className="muted small">из {x.limit}</span></div>
                <div className="set-bar-line" role="meter" aria-label={x.title} aria-valuemin={0} aria-valuemax={x.limit} aria-valuenow={x.used}>
                  <i style={{ width: `${x.limit ? (x.used / x.limit) * 100 : 0}%` }} />
                </div>
                <span className="muted small">{x.title} · осталось {x.left}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {v.pay && <p className="muted small">Оплата — звёздами Telegram, продление раз в месяц; отменить можно в любой момент. Условия — /terms в боте.</p>}
      {promoAllowed(access) && (promo
        ? <PromoForm onDone={onChanged} />
        : <Row title="Промокод"><button className="ghost" onClick={() => setPromo(true)}>Ввести</button></Row>)}
    </div>
  );
}
