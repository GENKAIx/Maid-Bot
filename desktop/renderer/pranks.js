// Пять реакций на серию тычков. Всё, что относится к розыгрышу, живёт только до закрытия слоя.
// Один выбор на серию. У выбранной сценки свой момент запуска.
(() => {
  const GAP = 20 * 60_000;
  const SERIES_PERCENT = 50;
  const KEY = "maid.prankAt";
  const scenes = { basket: prankBasket, fish: prankFish, claw: prankClaw, receipt: prankReceipt, cat: prankCat };
  let active = null;
  let pending = null;
  let previous = 0;
  try { previous = Number(localStorage.getItem(KEY)) || 0; } catch {}

  const fishHours = hour => hour >= 10 && hour < 20;

  function pickPrank(hour, night) {
    const roll = Math.random() * 100;
    if (roll >= SERIES_PERCENT) return null;

    // У корзины своя доля всех серий. Остаток поровну делят доступные сценки.
    const { plans, habits, tasks } = countRows();
    const basket = plans + habits + tasks > 0 ? (night ? 15 : 10) : 0;
    const rest = SERIES_PERCENT - basket;
    if (roll >= rest) return { id: "basket", step: 10 };
    const choices = [];
    if (tickets().length) choices.push({ id: "claw", step: 5 });
    choices.push({ id: "receipt", step: 5 });
    if (fishHours(hour)) choices.push({ id: "fish", step: 7 });
    choices.push({ id: "cat", step: 7 });
    return choices[Math.floor(roll * choices.length / rest)];
  }

  // Учитываем и открытые задачи, переехавшие на сегодня в ленту планов. Строки, которые
  // ещё улетают после отметки или удаления, не должны превращаться в билеты.
  function tickets() {
    const open = (data.tasks ?? []).filter(t => (!t.status || t.status === "open") && t.title
      && !doneNow.has(t.id) && !binTasks.has(t.id) && !leavingRows.has("t" + t.id) && !asleep(t)
      && (cfg.sections.tasks || (cfg.sections.next && t.due_date === data.day)));
    return taskSort(open).slice(0, 5).map(({ id, title, due_date, due_time }) => ({ id, title, due_date, due_time }));
  }

  function countRows() {
    const count = selector => document.querySelectorAll(selector).length;
    // Под заголовком закрытой группы нет отдельных строк, берём состав с сервера.
    const hidden = new Set([...document.querySelectorAll("#section-habits .grow:not(.open)")].map(el => Number(el.dataset.group)));
    const grouped = (data.habits ?? []).filter(h => hidden.has(h.group_id)).length;
    return {
      plans: count("#next:not(.hidden) .nx-row:not(.nx-task), #section-tasks .soon-plan")
        + Number($("#next:not(.hidden) .plan-group")?.dataset.count ?? 0),
      habits: count("#section-habits li.habit") + grouped,
      // taskIdsShown включает и строки за кнопкой «Ещё». Дела со сроком сегодня вынесены в планы.
      tasks: (cfg.sections.tasks ? taskIdsShown.length : 0) + count("#next:not(.hidden) .nx-task, #section-tasks li.did"),
    };
  }

  // Никакой записи и отката снимка. Изменились дела в другом окне — убираем старые
  // копии, показываем обычный список, уже обновлённый через load().
  function version(id) {
    if (id === "claw") return JSON.stringify(tickets());
    if (id === "basket") return JSON.stringify([data.tasks, data.done_today, data.events, data.upcoming,
      data.habits, data.habits_later, data.habit_groups]);
    return "";
  }

  // Ночью поза сна остаётся фоновой. Облачко временно меняет её, а после сцены Рина снова спит.
  function resting(night) {
    return (state === "idle" && !napping) || (night && state === "sleep" && !dayNapUntil);
  }

  function busy(night) {
    return !data || !online || touring || rinaHush || ubOn() || lp
      || !resting(night) || cfg.side === "none" || cfg.fx === "quiet" || document.hidden
      || Voice.on || pictures.length || chatInput.value.trim() || document.activeElement?.matches("input,textarea,[contenteditable]")
      || $("#w").classList.contains("hist-open")
      || (collapsed ? miniPlanId !== null || $("#miniInput").value.trim() : $("#w").classList.contains("hidden"));
  }

  function canStart(night) {
    if (active || busy(night) || bubblefxCalm() || taskDrag || taskBinBusy
      || leavingRows.size || Date.now() < animUntil || $(".pl-menu") || $("#reloginForm")) return false;
    const bubble = $("#bubble");
    return bubble.classList.contains("hidden") || !!bubble.dataset.quip;
  }

  function start(id, night, allowEmptyBasket = false, basketMode = "") {
    if (!Object.hasOwn(scenes, id) || !canStart(night)) return false;
    const bubble = $("#bubble"), panel = $("#w");
    const tasks = id === "claw" ? tickets() : [];
    const counts = id === "basket" ? countRows() : null;
    if (id === "claw" && !tasks.length) return false;
    if (counts && !allowEmptyBasket && !(counts.plans + counts.habits + counts.tasks)) return false;

    // Только выигравшая сценка раскрывает карточку. Не меняем выбор пользователя в maid.collapsed.
    const from = collapsed ? $("#maid").getBoundingClientRect() : null;
    if (from) openForMessage(true);
    if (collapsed) return false;

    const root = document.createElement("div");
    root.className = "prank-layer prank-" + id;
    const close = document.createElement("button");
    close.className = "prank-close";
    close.type = "button";
    close.title = "Закончить проделку";
    close.setAttribute("aria-label", close.title);
    close.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8m0-8-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>';

    const { day, account } = data;
    let snapshot = data;
    const stamp = version(id);
    const events = [];
    const blocked = [];
    const since = performance.now();
    let guard = null;
    let guardUntil = 820;
    let raf = 0;
    let nextCheck = 0;
    const ctx = {
      root, tasks, counts, night, basketMode, elapsed: 0, duration: 0, frame: null, cleanup: null, tap: null,
      at(ms, fn) { events.push({ ms, fn }); },
      sound: play, hearts,
      say(text, pose, ms = 3000) {
        if (ctx !== active) return;
        delete bubble.dataset.prank;
        say(text, { mood: pose, ms, quiet: true, stay: true });
        bubble.dataset.prank = id;
        bubble.dataset.quip = "1";
      },
      finish(keepLine = false) {
        if (ctx !== active) return;
        active = null;
        widgetPranks.active = false;
        cancelAnimationFrame(raf);
        try {
          ctx.cleanup?.();
        } finally {
          guard?.remove();
          root.remove();
          for (const el of blocked) el.inert = false;
          if (bubble.dataset.prank === id) {
            delete bubble.dataset.prank;
            if (!keepLine && !bubble.classList.contains("hidden")) hideBubble();
          }
          refoldLater();
        }
      },
    };

    // Снимок — только на время запуска. Сверяем содержимое при замене объекта,
    // даже если сервер прислал ещё один экземпляр тех же данных.
    function tick(now) {
      if (ctx !== active) return;
      try {
        const t = ctx.elapsed = Math.max(0, now - since);
        if (guard && t >= guardUntil) {
          guard.remove();
          guard = null;
        }
        if (!data || day !== data.day || account !== data.account || collapsed || !resting(night)
          || !online || touring || rinaHush || cfg.fx === "quiet") return ctx.finish();
        if (snapshot !== data) {
          if (stamp !== version(id)) return ctx.finish();
          snapshot = data;
        }
        if (t >= nextCheck) {
          nextCheck = t + 200;
          if (busy(night) || bubblefxCalm()) return ctx.finish();
        }
        if (t >= ctx.duration) return ctx.finish(true);
        while (active === ctx && events.length && events[0].ms <= t) events.shift().fn();
        if (active === ctx) ctx.frame?.(t);
        if (active === ctx) raf = requestAnimationFrame(tick);
      } catch (error) {
        ctx.finish();
        throw error;
      }
    }

    active = ctx;
    widgetPranks.active = true;
    try {
      // Пока Рина подскакивает с карточки, на месте головы оказываются настоящие задачи.
      // Перехватываем остаток серии только в прежних границах фигурки.
      if (from) {
        guard = document.createElement("div");
        guard.className = "prank-guard";
        Object.assign(guard.style, {
          left: from.left + "px", top: from.top + "px", width: from.width + "px", height: from.height + "px",
        });
        guard.onpointerdown = () => { guardUntil = Math.max(guardUntil, ctx.elapsed + 450); };
        document.body.append(guard);
      }
      // Кот не мешает списку, у аквариума остаётся доступ к шапке и чату.
      if (id !== "cat") {
        for (const el of panel.children) {
          if (id === "fish" && !el.matches("#body, #next, #pins")) continue;
          if (!el.inert) { blocked.push(el); el.inert = true; }
        }
      }
      panel.append(root);
      close.onclick = () => ctx.finish();
      scenes[id](ctx);
      if (active !== ctx) return false;
      root.append(close);
      events.sort((a, b) => a.ms - b.ms);
      tick(since);
      return active === ctx;
    } catch (error) {
      ctx.finish();
      throw error;
    }
  }

  widgetPranks.stop = () => {
    pending = null;
    active?.finish();
  };
  widgetPranks.touch = () => {
    active?.tap?.();
    // Если касание завершило сценку, оно же идёт в обычный poke или pet.
    return !!active;
  };
  function rememberStart(now) {
    previous = now;
    try { localStorage.setItem(KEY, String(now)); } catch {}
  }
  // Ответ на обиду пропускает розыгрыш и паузу, но не проверки занятости и настроек в start.
  widgetPranks.sulkBasket = now => {
    if ("__preview" in globalThis || !data) return false;
    pending = null;
    if (!start("basket", afterBedtime(new Date(now)), true)) return false;
    rememberStart(now);
    return true;
  };
  widgetPranks.start = (count, now) => {
    if (count <= 5) pending = null;
    if (count !== 5 && count !== 7 && count !== 10) return false;
    if ("__preview" in globalThis || !data || active || (previous > 0 && now >= previous && now - previous < GAP)) return false;
    const time = new Date(now);
    const night = afterBedtime(time);
    if (count === 5) {
      if (!canStart(night)) return false;
      const choice = pickPrank(time.getHours(), night);
      if (choice) pending = { ...choice, account: data.account, day: data.day };
    }
    if (!pending || count !== pending.step) return false;
    const choice = pending;
    pending = null;
    if (choice.account !== data.account || choice.day !== data.day) return false;
    // Между пятым и седьмым тычком часы могли перейти на 20:00.
    const id = choice.id === "fish" && !fishHours(time.getHours()) ? "cat" : choice.id;
    if (!start(id, night)) return false;
    rememberStart(now);
    return true;
  };
  // Выбор произвольной сценки доступен только на витрине админки с тестовым днём.
  widgetPranks.preview = (id, night = false, basketMode = "") =>
    "__preview" in globalThis && start(id, night, false, basketMode || "revenge");
  document.addEventListener("keydown", e => {
    if (active && e.key === "Escape") {
      e.preventDefault();
      widgetPranks.stop();
    }
  }, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) widgetPranks.stop(); });
  document.addEventListener("pointerdown", e => {
    if (active && !e.target.closest(".prank-layer, .prank-guard, #maid, #bubble")) widgetPranks.stop();
  }, true);

  function hearts(parent, right) {
    for (let i = 0; i < 6; i++) {
      const heart = document.createElement("span");
      heart.className = "prank-heart";
      heart.setAttribute("aria-hidden", "true");
      heart.innerHTML = '<svg viewBox="0 0 20 18" fill="currentColor"><path d="M10 17C-9 5 5 -5 10 4C15 -5 29 5 10 17Z"/></svg>';
      heart.style.left = right ? "72%" : "23%";
      parent.append(heart);
      const angle = Math.PI * (i + .5) / 6;
      const x = Math.cos(angle) * 44, y = -24 - Math.sin(angle) * 32;
      const pop = heart.animate([
        { transform: "scale(.3)", opacity: 0 },
        { opacity: 1, offset: .25 },
        { transform: `translate(${x}px, ${y}px) rotate(${x}deg)`, opacity: 0 },
      ], { duration: 550 + (i % 3) * 65 });
      pop.onfinish = () => heart.remove();
    }
  }

  function prankReceipt(ctx) {
    ctx.duration = 10800;
    const root = ctx.root;
    root.innerHTML = `
      <div class="prank-till">
        <div class="prank-slot"></div>
        <div class="prank-roll">
          <div class="prank-slip">
            <svg width="34" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
              <path d="M12 19h2.5q2 0 3-2l4-4q1.5-2-1.5-2l-5 3H9h4q2 0 2-1.5T13 11H7l-4 3H2v5h4q3 1 6 0ZM12 8.5S8 6.4 8 4a2.1 2.1 0 0 1 4-.8 2.1 2.1 0 0 1 4 .8q0 2.4-4 5.3Z"/>
            </svg>
            <strong>Чек за тычки</strong>
            <small>Касса № 1 · Кассир Рина</small>
            <div class="prank-items">
              <div>Тычки по голове<b>5 шт.</b></div>
              <div>Поправить чепчик<b>1 раз</b></div>
              <div>Надуть щёки<b>бесплатно</b></div>
            </div>
            <b>Итого 3 поглаживания</b>
            <div class="prank-barcode"></div>
            <small>R I N A &nbsp; 0 0 0 0 0 5</small>
            <div class="prank-stamp" hidden></div>
          </div>
        </div>
        <button type="button" class="prank-pay"></button>
      </div>`;
    const pay = $(".prank-pay", root), stamp = $(".prank-stamp", root);
    let paid = 0;
    const show = () => { pay.textContent = "Погладить · " + paid + "/3"; };
    function settleBill() {
      const forgiven = paid < 3;
      pay.disabled = true;
      pay.textContent = forgiven ? "За счёт заведения" : "Оплачено!";
      stamp.textContent = forgiven ? "ПРОЩЕНО" : "ОПЛАЧЕНО";
      stamp.hidden = false;
      ctx.sound(forgiven ? "pop" : "ding");
      ctx.say(forgiven ? "Ладно, за счёт заведения." : "М-м… Сдачи не будет.", forgiven ? "smug" : "blush");
    }
    show();
    pay.disabled = true;
    const figure = $("#maid");
    ctx.cleanup = () => figure.querySelectorAll(".prank-heart").forEach(el => el.remove());
    pay.onclick = ctx.tap = () => {
      if (pay.disabled || ctx.elapsed >= 8900) return;
      paid++;
      boop("boop");
      ctx.hearts(figure, paid === 2);
      if (paid === 3) return settleBill();
      show();
      ctx.sound("pop");
      ctx.say(paid === 1 ? "Ещё два!" : "И ещё разочек…", "happy");
    };
    ctx.say("Пять тычков… Минутку!", "write", 1600);
    ctx.at(1000, () => { ctx.sound("send"); pay.disabled = false; });
    ctx.at(1600, () => {
      if (!paid) ctx.say(obTy() ? "С тебя три поглаживания." : "С вас три поглаживания.", "list", 5300);
    });
    ctx.at(8900, () => {
      if (paid < 3) settleBill();
      else ctx.say("Чек нужен?", "giggle");
    });
  }
})();
