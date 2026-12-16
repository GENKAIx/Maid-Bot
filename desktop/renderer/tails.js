// Разбор хвостов: задачи со сроком в прошлом остались открытыми. Сама горничная о них не спрашивает — хвосты лежат под
// будильником (inbox.js); щелчок по строке списка открывает разбор.
// Список (ревью облачков 30.11.2026, макет 5, «Все хвосты за раз»): до TAIL_ROWS задач в облачке, выбранная — первой; у каждой
// «✓» (сделано), «📅» (перенести — общий выбор дня, movepick.js; «← Назад» — к списку), «✕» (не буду делать, failed). Разобранная строка гаснет
// и смыкается, на её место встаёт следующий хвост; все разобраны — «Все хвосты разобраны ✓». ✕ внизу — закрыть, хвосты остаются.
const TAIL_ROWS = 3;
/** Поза Рины на ответ (набор Рины: task_tail_*); выключенное событие — без позы. */
const tailPose = (ev) => { const m = rinaMood(ev); if (m) react(m); };
// Открытый список хвостов: { keys, redraw }. Задачу из него закрыли, перенесли или удалили где-то ещё — список
// перерисовывается без неё (tailsSettled, зовёт askSettled в widget.js при каждом обновлении данных; 01.12.2026).
let tailOpen = null;
function tailsSettled() {
  if (!tailOpen || $("#bubble").classList.contains("hidden") || !$("#bubbleCards").querySelector(".tail-list")) return (tailOpen = null);
  const have = new Set(tailsOf().map(ibTailKey));
  if (tailOpen.keys.some((key) => !have.has(key))) tailOpen.redraw();
}
function askTail(t) {
  if (ubOn()) return; // идёт уборка списка (решение 87): Рина молчит до её конца
  const first = ibTailKey(t);
  maid.track?.("widget.tails");
  const skip = new Set(); // разобранные в этом облачке — не показывать, даже пока данные не обновились
  const current = (t) => !skip.has(ibTailKey(t)) && tailsOf().some((x) => ibTailKey(x) === ibTailKey(t));
  const left = () => {
    const all = tailsOf().filter((x) => !skip.has(ibTailKey(x)));
    const i = all.findIndex((x) => ibTailKey(x) === first);
    if (i > 0) all.unshift(...all.splice(i, 1));
    return all;
  };
  // Крестик внизу: закрыть облачко, задачи остаются под будильником.
  const close = `<button class="ghost tail-x" data-tail="close" title="Закрыть, задачи останутся в списке">✕</button>`;
  const settle = async (t, body) => {
    if (!current(t)) return false; // также при повторе после ошибки связи
    $("#bubble").dataset.ask = ""; // ответили в облачке — «вижу-вижу» не нужно
    try {
      await maid.api("POST", `/api/tasks/${t.id}`, { ...body, if_status: "open" });
      skip.add(ibTailKey(t));
      // Перенесённая задача остаётся в обычном списке. Более свежий срок из опроса не трогаем.
      data.tasks = (data.tasks ?? []).flatMap((x) => {
        if (ibTailKey(x) !== ibTailKey(t)) return [x];
        return body.due_date ? [{ ...x, due_date: body.due_date }] : [];
      });
      drawInbox();
      maid.changed();
      return true;
    } catch (e) {
      play("oops");
      say(errText(e), { kind: "error", emotion: "worried", ms: 6000, retry: () => settle(t, body) });
      return false;
    }
  };
  // Строка разобрана: гаснет и смыкается, потом список дорисовывается (следующий хвост встаёт на её место).
  // Без таймеров: хвосты не всплывают сами (экскурсия) — ждём конца анимации строки (Web Animations).
  const gone = (row, after) => {
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 320;
    row.animate([{ opacity: 1, maxHeight: "44px" }, { opacity: 0, maxHeight: "0px", transform: "translateX(10px)" }], { duration: ms, fill: "forwards" }).finished.then(after, after);
  };

  const list = () => {
    const all = left();
    if (!all.length) return say("Все хвосты разобраны ✓", { ms: 4000, emotion: "happy", mood: rinaMood("task_tail_done") });
    const n = all.length;
    say(n === 1 ? `Осталась одна задача — срок был ${tailWhen(all[0].due_date)}. Что с ней?` : `Остались ${n} ${plural(n, "задача", "задачи", "задач")} с прошлых дней. Что с ними?`,
      { ms: 0, label: `Хвосты · ${n}` });
    $("#bubble").dataset.ask = n === 1 ? `t:${all[0].id}` : ""; // одна — закрыли её в списке, облачко закроется (answeredInList)
    $("#bubble").dataset.askDue = n === 1 ? all[0].due_date : "";
    const shown = all.slice(0, TAIL_ROWS).map((x) => ({ ...x }));
    tailOpen = { keys: shown.map(ibTailKey), redraw: list };
    $("#bubbleCards").innerHTML = `<div class="tail-list">${shown.map((t) => `<div class="tail-row" data-id="${t.id}">`
      + `<span class="tail-what"><b>${esc(t.title)}</b><small>${esc(tailWhen(t.due_date))}</small></span>`
      + `<button type="button" class="tail-yes" data-choice="done" title="Сделано" aria-label="Сделано: ${esc(t.title)}">✓</button>`
      + `<button type="button" class="tail-move" data-choice="move" title="Перенести" aria-label="Перенести: ${esc(t.title)}">📅</button>`
      + `<button type="button" class="tail-no" data-choice="failed" title="Не буду делать" aria-label="Не буду делать: ${esc(t.title)}">✕</button></div>`).join("")}`
      + (n > TAIL_ROWS ? `<div class="b-note">ещё ${n - TAIL_ROWS} — в списке под ⏰</div>` : "") + `</div>`;
    $("#bubbleActions").innerHTML = close;
    $("#bubbleActions [data-tail=close]").onclick = hideBubble;
    $("#bubbleCards").querySelectorAll("[data-choice]").forEach((btn) => {
      btn.onclick = async () => {
        const row = btn.closest(".tail-row");
        const t = shown.find((x) => x.id === Number(row.dataset.id));
        const c = btn.dataset.choice;
        if (row.classList.contains("busy")) return;
        if (!current(t)) return gone(row, list);
        if (c === "move") return pick(t);
        row.classList.add("busy");
        if (c === "done") {
          popTone(3);
          tailPose("task_tail_done");
          if (await settle(t, { status: "done" })) gone(row, list);
        } else {
          popTone(-5, { vol: 0.2, soft: true });
          tailPose("task_tail_failed");
          if (await settle(t, { status: "failed" })) gone(row, list);
        }
      };
    });
  };

  // «📅» — общий выбор дня (movepick.js): у задачи только день, выбран сегодняшний; «← Назад» — к списку.
  const pick = (t) => {
    popTone(1);
    const st = moveAsk({
      title: t.title, label: "Хвосты · перенос", from: t.due_date, day: data.day, back: list, mood: rinaMood("task_tail_pick"),
      go: async (day) => {
        const b = $("#bubble");
        if (b.dataset.ask !== `t:${t.id}` || b.classList.contains("hidden")) return;
        if (!current(t)) return list();
        popTone(2);
        tailPose("task_tail_moved");
        if (await settle(t, { due_date: day })) list();
      },
    });
    $("#bubble").dataset.ask = `t:${t.id}`;
    $("#bubble").dataset.askDue = t.due_date;
    return st;
  };

  list();
}
