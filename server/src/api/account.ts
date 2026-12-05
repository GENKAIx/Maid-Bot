import { z } from "zod";
import { PERSONAS } from "../personas.ts";
import { isAdmin, tokenHash } from "../auth.ts";
import { aiNote } from "../ai-note.ts";
import type { UsageRow } from "../db.ts";
import { addDays } from "../time.ts";
import { accessOf, accessView, todayView } from "../access.ts";
import { canSelfDelete } from "../self-delete.ts";
import { redeemPromo } from "../promo.ts";
import { createTicket, supportOf } from "../support.ts";
import { siteAnnouncements } from "../announce.ts";
import { lettersOf } from "../letters.ts";
import { HttpError, readJson, parseBody, stage6 } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Учётная запись: характеры, /api/me, подписка, промокод, обращения, объявления, свой расход.

/** Характеры, /api/me, подписка, промокод, «Написать нам», объявления, свой расход. */
export async function accountRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, q, m, token, auth, u } = r;
  const { deps, store, pipeline, priceOf } = c;
  // Характеры горничной для страницы «Горничная» на сайте: название и примеры фраз (сам промпт — нет).
  if (m === "GET" && p === "/api/personas") {
    return Object.values(PERSONAS).map((x) => ({ id: x.id, name: x.name, samples: [...x.saved.slice(0, 2), x.rate] }));
  }
  if (m === "GET" && p === "/api/me") {
    const { password_hash: _, ...me } = u;
    const mine = tokenHash(token).slice(0, 16);
    const a = pipeline.gate?.access(u) ?? accessOf(u);
    return {
      ...me,
      // Платный доступ (access.ts): план, срок, отменено ли продление, дней пробы — для блока «Подписка» и баннера; today — остаток
      // лимитов в штуках на сегодня и время сброса (друзья, владелец и без доступа — null: без лимита или ИИ закрыт).
      access: { ...accessView(a), price: await priceOf(u, a), today: await todayView(store, u, a) },
      admin: isAdmin(u, auth.via), // пункт «Админка» в меню сайта; сами данные админки — только через /api/admin/* с кодом
      // Тестовый аккаунт (admin-tests.ts): 1 — да, 0 — нет. Программа на ПК принимает ключ из админки только при is_test === 1.
      is_test: Number(u.is_test ?? 0) === 1 ? 1 : 0,
      sessions: (await store.sessionsOf(u.id)).map((s) => ({ ...s, current: s.id === mine })),
      // Кому уходят записи (ревью Б-07, решение 62): абзац для «Настроек → Ваши данные», сервисы — из настроек сервера (ai-note.ts).
      ai_note: aiNote("site"),
      // Удалить аккаунт самому (self-delete.ts): владельцу и админам нельзя — сайт не показывает кнопку.
      can_delete: canSelfDelete(u),
      // Что Рина присылает (letters.ts, И-01): режим каждого вида — on | week | off (в базе — строка users.letters и поля).
      letters: lettersOf(u),
    };
  }
  // Подписка (billing.ts): ссылка на оплату в Telegram (сайт — window.open, программа — shell.openExternal) и отмена продления.
  // Работают и без доступа к ИИ: иначе не оплатить.
  if (m === "POST" && p === "/api/billing/link") {
    // Платить не нужно (владелец, друг, подписка и так идёт) — 409 с причиной: вторая подписка списала бы звёзды дважды.
    const why = deps.billing?.payable(u);
    if (why) throw new HttpError(409, why);
    const url = await deps.billing?.link(u);
    if (!url) throw new HttpError(503, "Оплата сейчас недоступна — попробуйте чуть позже.");
    return { url };
  }
  if (m === "POST" && (p === "/api/billing/cancel" || p === "/api/billing/resume")) {
    if (!deps.billing) throw new HttpError(503, "оплата выключена");
    const r = p.endsWith("cancel") ? await deps.billing.cancel(u) : await deps.billing.resume(u);
    if (!r.ok) throw new HttpError(409, r.text);
    return r;
  }
  // Промокод (этап 6, promo.ts): человек вводит код в «Тарифе» — дни добавляются к сроку; перебор — 429.
  if (m === "POST" && p === "/api/promo") {
    const b = parseBody(z.object({ code: z.string().max(40) }), await readJson(req, 2_000));
    return stage6(() => redeemPromo(store, u, b.code));
  }
  // «Написать нам» (этап 6, support.ts): темы, свои обращения и ответы; новое — не больше SUPPORT_PER_DAY в сутки.
  if (m === "GET" && p === "/api/support") return supportOf(store, u);
  if (m === "POST" && p === "/api/support") {
    const b = await readJson(req, 20_000);
    return stage6(() => createTicket(store, u, b));
  }
  // Объявления для плашки сайта (этап 6, announce.ts).
  if (m === "GET" && p === "/api/announcements") return siteAnnouncements(store, u);
  // Расход модели, рисования и голоса: по дням (UTC, все дни подряд — и пустые), по назначениям и моделям за эти дни, итог месяца.
  // Только свой (24.11.2026: раньше любой вошедший видел расход всего сервера; общий — в админке).
  if (m === "GET" && p === "/api/usage") {
    const n = Math.min(90, Math.max(7, Number(q("days")) || 30));
    const utc = new Date().toISOString().slice(0, 10);
    return usageReport(await store.usageDays(addDays(utc, 1 - n), utc, u.id), n, await store.llmUsage(utc.slice(0, 7), u.id), utc);
  }
  return NEXT;
}

/** Сумма расхода: запросы, токены, доллары; priced — сколько запросов пришло с ценой. */
export interface UsageSum { calls: number; input: number; output: number; cost: number; priced: number }
const noUsage = (): UsageSum => ({ calls: 0, input: 0, output: 0, cost: 0, priced: 0 });
const addTo = (a: UsageSum, r: UsageSum) => {
  a.calls += r.calls; a.input += r.input; a.output += r.output; a.cost += r.cost; a.priced += r.priced;
};

/** Отчёт для страницы «Расход»: каждый из n последних дней (до сегодня, UTC), назначения и модели — дороже выше. */
export function usageReport(rows: UsageRow[], n: number, month: UsageSum, today = new Date().toISOString().slice(0, 10)) {
  const days = Array.from({ length: n }, (_, i) => ({ day: addDays(today, i - n + 1), ...noUsage(), kinds: {} as Record<string, number> }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  const kinds = new Map<string, UsageSum>();
  const models = new Map<string, UsageSum>();
  const total = noUsage();
  for (const r of rows) {
    const d = byDay.get(r.day);
    if (!d) continue;
    addTo(d, r);
    d.kinds[r.kind] = (d.kinds[r.kind] ?? 0) + r.cost;
    if (!kinds.has(r.kind)) kinds.set(r.kind, noUsage());
    addTo(kinds.get(r.kind)!, r);
    if (!models.has(r.model)) models.set(r.model, noUsage());
    addTo(models.get(r.model)!, r);
    addTo(total, r);
  }
  const rank = <K extends string>(m: Map<string, UsageSum>, key: K) =>
    [...m].map(([k, v]) => ({ [key]: k, ...v }) as Record<K, string> & UsageSum).sort((a, b) => b.cost - a.cost || b.calls - a.calls);
  return { from: days[0].day, to: today, days, total, kinds: rank(kinds, "kind"), models: rank(models, "model"), month };
}
