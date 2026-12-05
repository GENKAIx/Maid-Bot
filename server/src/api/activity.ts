import { ActivityInput, IconsInput, iconKey, recordActivity } from "../activity.ts";
import { addDays } from "../time.ts";
import { summaryPanel } from "../panel.ts";
import { readJson, parseBody } from "./http.ts";
import { NEXT, type ApiCtx, type ApiReq } from "./ctx.ts";

// Компьютер: иконки программ, итог для панели виджета, активность.

/** Иконки программ, итог дня/недели/месяца, активность за период. */
export async function activityReadRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { p, q, m, u, today } = r;
  const { store } = c;
  // Иконки программ и игр: { ключ: data-URL }; ключ — iconKey(имя).
  if (m === "GET" && p === "/api/icons") return Object.fromEntries((await store.icons(u.id)).map((i) => [i.name_key, `data:image/png;base64,${i.png}`]));
  // Итог дня, недели и месяца для левой панели виджета (кнопка «Итог дня ←» у вечернего итога): строки из базы (panel.ts).
  if (m === "GET" && p === "/api/summary") {
    const tab = q("tab");
    // day — день письма «Итог дня»: открыли его после полуночи — итог всё равно того дня, а не начавшегося пустого.
    // Будущий или кривой день — сегодня.
    const asked = q("day") ?? "";
    const day = /^\d{4}-\d{2}-\d{2}$/.test(asked) && !Number.isNaN(Date.parse(`${asked}T00:00:00Z`)) && asked <= today ? asked : today;
    return summaryPanel(store, u, day, new Date(), tab === "day" || tab === "week" || tab === "month" ? tab : undefined);
  }
  if (m === "GET" && p === "/api/activity") return store.activityRange(u.id, q("from") ?? addDays(today, -30), q("to") ?? today);
  return NEXT;
}

/** Иконки и активность от программы на ПК. */
export async function activityRoutes(r: ApiReq, c: ApiCtx): Promise<unknown> {
  const { req, p, m, u } = r;
  const { deps, store } = c;
  if (m === "POST" && p === "/api/icons") {
    const b = parseBody(IconsInput, await readJson(req));
    for (const i of b.icons) {
      if (!iconKey(i.name)) continue;
      if (i.png) await store.setIcon(u.id, iconKey(i.name), i.png);
      else await store.dropIcon(u.id, iconKey(i.name));
    }
    return { saved: b.icons.length };
  }
  if (m === "POST" && p === "/api/activity") {
    const b = parseBody(ActivityInput, await readJson(req));
    return recordActivity(store, u, b, deps.send);
  }
  return NEXT;
}
