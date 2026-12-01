// Разбор хвостов: задачи со сроком в прошлом остались открытыми. Сама горничная о них не спрашивает — хвосты лежат под
// будильником (inbox.js); щелчок по строке списка открывает разбор.
// Список (ревью облачков 30.11.2026, макет 5, «Все хвосты за раз»): до TAIL_ROWS задач в облачке, выбранная — первой; у каждой
// «✓» (сделано), «📅» (перенести — выбор дня, «← Назад» — к списку), «✕» (не буду делать, failed). Разобранная строка гаснет
// и смыкается, на её место встаёт следующий хвост; все разобраны — «Все хвосты разобраны ✓». ✕ внизу — закрыть, хвосты остаются.
const TAIL_ROWS = 3;
/** Поза Рины на ответ (набор Рины: task_tail_*); выключенное событие — без позы. */
const tailPose = (ev) => { const m = rinaMood(ev); if (m) react(m); };
function askTail(t) {
  const first = t;
  maid.track?.("widget.tails");
  let skip = new Set(); // разобранные в этом облачке — не показывать, даже пока данные не обновились
  const left = () => [first, ...tailsOf().filter((x) => x.id !== first.id)].filter((x) => x && !skip.has(x.id) && (data.tasks ?? []).some((y) => y.id === x.id));
  // Крестик внизу: закрыть облачко, задачи остаются под будильником.
  const close = `<button class="ghost tail-x" data-tail="close" title="Закрыть, задачи останутся в списке">✕</button>`;
  const settle = async (t, body, row) => {
    $("#bubble").dataset.ask = ""; // ответили в облачке — «вижу-вижу» не нужно
    try {
      await maid.api("POST", `/api/tasks/${t.id}`, body);
      skip.add(t.id);
      data.tasks = (data.tasks ?? []).filter((x) => x.id !== t.id);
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
    $("#bubbleCards").innerHTML = `<div class="tail-list">${all.slice(0, TAIL_ROWS).map((t) => `<div class="tail-row" data-id="${t.id}">`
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
        const t = all.find((x) => x.id === Number(row.dataset.id));
        const c = btn.dataset.choice;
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

  const pick = (t) => {
    popTone(1);
    say(`Выберите день для «${t.title}» 📅`, { ms: 0, label: "Хвосты", mood: rinaMood("task_tail_pick") });
    $("#bubble").dataset.ask = `t:${t.id}`;
    const days = Array.from({ length: DAYS_AHEAD + 1 }, (_, i) => dayAfter(data.day, i));
    $("#bubbleCards").innerHTML = `<div class="tail-days">${days.map((day, i) => {
      const d = new Date(`${day}T12:00:00Z`);
      const wd = d.toLocaleDateString("ru-RU", { weekday: "short", timeZone: "UTC" });
      const n = plansOf(day).length;
      const off = d.getUTCDay() === 0 || d.getUTCDay() === 6;
      return `<button type="button" class="tail-day${i ? "" : " today"}${off ? " off" : ""}" data-day="${day}" title="Перенести на ${esc(humanDay(day))}${n ? ` · планов: ${n}` : ""}">`
        + `<b>${d.getUTCDate()}</b>${esc(wd)}<span>${n ? `(${n})` : ""}</span></button>`;
    }).join("")}</div>`;
    $("#bubbleActions").innerHTML = `<button data-tail="back">← К списку</button>` + close;
    $("#bubbleActions [data-tail=back]").onclick = list;
    $("#bubbleActions [data-tail=close]").onclick = hideBubble;
    $("#bubbleCards").querySelectorAll("[data-day]").forEach((btn) => {
      btn.onclick = async () => {
        popTone(2);
        tailPose("task_tail_moved");
        if (await settle(t, { due_date: btn.dataset.day })) list();
      };
    });
  };

  list();
}
