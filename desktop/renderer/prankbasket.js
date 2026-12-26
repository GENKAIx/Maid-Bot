// Настроение выбираем только внутри уже запущенной корзины, в том числе за обиду.
function basketMood() {
  const roll = Math.random();
  return roll < .30 ? "revenge" : roll < .60 ? "break" : roll < .85 ? "irony" : "care";
}

/** Время от начала полёта, слова, поза, время на чтение.
 * @returns {Array<[number, string, string, number]>}
 */
function basketDialogue(mode, night, empty) {
  const ty = obTy();
  if (mode === "revenge") return [
    [0, night ? "Не надо было меня будить." : "Я же предупреждала…", "angry", 2200],
    [2350, "Корзину тоже почистим?", "smug", 2800],
    [5360, empty ? "Дел нет. Собрала тычки." : "Сроки исчезнут первыми.", "tea", 2700],
    [8150, "Ну что, прощаемся?", "deadpan", 1650],
  ];
  if (mode === "irony") return [
    [0, "Добро пожаловать в идеальный мир!", "proud", 2300],
    [3000, "Задач нет.", "smug", 1400],
    [5200, "Планов нет.", "smug", 1400],
    [7800, "Можно [шёпот]лежать[/].", "tea", 2800],
  ];
  if (mode === "care") return [
    [0, "А если вот так?", "think", 1900],
    [2900, "Ну как? Полегче стало?", "listen", 2100],
    [6000, empty ? "Побудем немного в тишине?" : ty
      ? "Мне кажется, ты слишком много на себя берёшь."
      : "Мне кажется, вы слишком много на себя берёте.", "worried", 3300],
    [10300, "Я рядом.", "happy", 1800],
  ];
  if (mode === "tea") return [[0, "Поставлю чайник…", "happy", 1800]];
  if (night) return [
    [0, "Не надо было меня будить…", "pout", 2200],
    [2900, empty ? "Всё. Даже тычки спят." : "Вот. Теперь и дела спят.", "tea", 2300],
    [6900, "Остался один человек, который никак не угомонится.", "deadpan", 3800],
  ];
  const story = Math.random();
  if (story < 1 / 3) return [
    [0, "Всё. Достали.", "pout", 1600],
    [2650, ty ? "А теперь представь…" : "А теперь представьте…", "smug", 1900],
    [5150, ty ? "Тебе сегодня вообще ничего не надо делать." : "Вам сегодня вообще ничего не надо делать.", "tea", 3000],
    [10200, "Классно, да?..", "happy", 1800],
  ];
  if (story < 2 / 3) return [
    [0, "Так. А ну-ка…", "think", 1600],
    [2700, ty ? "[шёпот]Слышишь?[/]" : "[шёпот]Слышите?[/]", "listen", 1350],
    [6800, "Это звук отсутствия обязательств.", "deadpan", 2400],
    [10400, "Я бы тоже так хотела.", "tea", 1900],
  ];
  return [
    [0, ty ? "Давай я кое-что сделаю…" : "Давайте я кое-что сделаю…", "smug", 2200],
    [2800, ty ? "А ты сделай вид, что так и было." : "А вы сделайте вид, что так и было.", "giggle", 2450],
    [6400, "У нас есть несколько секунд.", "tea", 2150],
    [9800, ty ? "Наслаждайся." : "Наслаждайтесь.", "tea", 1900],
  ];
}

// «Всё в корзину». Ни одной записи в корзине приложения. Летают снимки видимых строк,
// а сами списки продолжают обновляться под прозрачным слоем и сохраняют положение прокрутки.
function prankBasket(ctx) {
  const { root, counts } = ctx;
  const panel = root.parentElement;
  const mode = ctx.basketMode || basketMood();
  const revenge = mode === "revenge";
  const pause = mode === "break";
  const { plans, habits, tasks } = counts;
  const empty = !(plans || habits || tasks);
  root.dataset.basketMode = mode;
  const start = 2800;
  let end = mode === "tea" ? Infinity : start + (revenge ? 7000 : 10000);
  ctx.duration = end + 2700;
  root.classList.add("prank-basket");
  const bin = document.createElement("div");
  bin.className = "tin";
  bin.innerHTML = `<svg viewBox="0 0 160 178" aria-hidden="true">
    <defs>
    <linearGradient id="tMetal"><stop stop-color="#6747b4"/><stop offset=".08" stop-color="#ad8ef3"/><stop offset=".27" stop-color="#c5abfc"/><stop offset=".65" stop-color="#9980ef"/><stop offset=".95" stop-color="#644aba"/><stop offset="1" stop-color="#5a439b"/></linearGradient>
    <linearGradient id="tLip" x1="0" x2="0" y2="1"><stop stop-color="#eddfff"/><stop offset=".47" stop-color="#b39bf6"/><stop offset="1" stop-color="#674eb3"/></linearGradient>
    <linearGradient id="tCap" x1="0" x2="0" y2="1"><stop stop-color="#ffe999"/><stop offset="1" stop-color="#ff9352"/></linearGradient>
    </defs>
    <ellipse cx="80" cy="164" rx="57" ry="9" fill="#100b2e" opacity=".38"/>
    <path d="M21 57H139L125 152C121 172 39 172 35 152Z" fill="url(#tMetal)" stroke="#4a3378" stroke-width="2.4"/>
    <path d="M29 73Q80 99 131 73" fill="none" stroke="#7454c2" stroke-width="9"/>
    <path d="M39 92L46 144M121 92L114 144" fill="none" opacity=".5" stroke="#634595" stroke-width="3.7" stroke-linecap="round"/>
    <path d="M42 92L49 144M124 92L117 144" fill="none" opacity=".65" stroke="#e0c3ff" stroke-width="2.7" stroke-linecap="round"/>
    <ellipse cx="80" cy="60" rx="62" ry="17" fill="#583993"/>
    <ellipse cx="80" cy="53" rx="67" ry="17" fill="#30204e" stroke="#d0bcff" stroke-width="4"/>
    <g class="tinPapers" stroke-width="1.6" stroke="#524177">
     <g transform="rotate(-16 50 59)"><rect x="28" y="13" width="56" height="55" rx="5" fill="#b9ddff"/><path d="M37 24h27m-27 9h20" stroke="#619ed9" stroke-width="3"/></g>
     <g transform="rotate(19 103 43)"><rect x="70" y="13" width="57" height="49" rx="4" fill="#ffd7a3"/><path d="M81 24h34m-34 7h20" stroke="#e58d69" stroke-width="3"/></g>
     <g transform="rotate(-7 83 63)"><rect x="55" y="27" width="62" height="41" rx="6" fill="#fff"/><path d="M63 40l4 4 7-9" fill="none" stroke="#3baf89" stroke-width="3"/><path d="M80 40h29" stroke="#a49bbd" stroke-width="3"/></g>
    </g>
    <path d="M13 53C15 74 144 77 147 53L145 65C133 90 23 84 15 65Z" stroke="#543e8c" stroke-width="2" fill="url(#tLip)"/>
    <path d="M14 54C19 75 140 76 146 54" stroke="#f1ddff" fill="none" stroke-width="3"/>
    <path d="M35 74Q23 88 39 90Q41 103 52 96Q64 110 75 98Q82 110 94 99Q107 108 116 93Q136 97 128 75Q78 90 35 74" fill="#fff1ff" stroke="#765197" stroke-width="1.6"/>
    <g stroke="#642e55" stroke-width="2"><path fill="#d94066" d="M80 87Q42 60 51 85Q42 113 80 93Q117 112 108 86Q117 60 80 87Z"/><rect x="72" y="81" width="16" height="15" rx="6" fill="#fc6483"/><circle cx="80" cy="99" r="6" fill="url(#tCap)"/></g>
    <g fill="#f57cab" opacity=".87"><ellipse cx="53" cy="127" rx="7" ry="4"/><ellipse cx="107" cy="127" rx="7" ry="4"/></g>
    <g fill="none" stroke="#32254a" stroke-linecap="round" stroke-width="3.8">
    <path class="tinEyes" d="M55 120Q60 112 65 120M95 120Q100 112 105 120"/>
    <path d="M75 127Q80 135 85 127"/>
    </g>
    <g class="tinLid">
    <path d="M16 49C20 24 141 24 144 49Q88 74 16 49" stroke="#4b3476" stroke-width="2.4" fill="url(#tMetal)"/>
    <ellipse cx="80" cy="40" rx="47" ry="9" fill="#e2cfff"/>
    <path d="M65 39V30Q65 26 70 26H90Q95 26 95 30V39" stroke="#5d438d" stroke-width="7" stroke-linejoin="round" fill="none"/>
    <path d="M13 47Q80 69 147 47V59Q85 81 13 59Z" fill="url(#tLip)" stroke="#5f408c" stroke-width="2"/></g>
    </svg>`;
  root.append(bin);
  const lid = bin.querySelector(".tinLid"), eyes = bin.querySelector(".tinEyes"), papers = bin.querySelector(".tinPapers");

  const msg = document.createElement("div");
  msg.className = revenge ? "tinText" : "tinText tin-rest";
  msg.innerHTML = `
    <strong>
      <svg viewBox="0 0 24 24" aria-hidden="true">${revenge
        ? '<circle cx="12" cy="12" r="9.25"/><path d="M12 6.7V12l3.75 2"/>'
        : '<path d="M3 9h14v4a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6Zm14 1h2a3 3 0 0 1 0 6h-2M7 6c2-2-2-2 0-4m6 4c2-2-2-2 0-4M3 22h15"/>'}</svg>
      <span></span><em role="timer"></em>
    </strong>
    <div class="tinTime"><i></i></div>
    ${revenge ? "<small></small>" : ""}
    <div class="tin-actions">
      ${pause ? '<button class="tin-more" type="button" title="Продлить на 30 секунд" disabled>Ещё немного <b>+30 с</b></button>' : ""}
      <button class="tin-return" type="button" disabled>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4v5h5M4.6 8a8.3 8.3 0 1 1-.2 7.8"/></svg>
        ${revenge ? "Отменить удаление" : "Вернуть дела"}
      </button>
    </div>`;
  const countText = msg.querySelector("em"), bar = msg.querySelector(".tinTime i");
  const cancel = /** @type {HTMLButtonElement} */ (msg.querySelector(".tin-return"));
  const more = /** @type {HTMLButtonElement | null} */ (msg.querySelector(".tin-more"));
  const title = msg.querySelector("strong span");
  title.textContent = revenge ? "Автоудаление" : mode === "irony" ? "Бесплатный период" : "Передышка";
  if (revenge) msg.querySelector("small").textContent = [
    plans && plans + " " + plural(plans, "план", "плана", "планов"),
    habits && habits + " " + plural(habits, "привычка", "привычки", "привычек"),
    tasks && tasks + " " + plural(tasks, "задача", "задачи", "задач"),
  ].filter(Boolean).join(" · ") || "В корзине только тычки";
  root.append(msg);

  let rescued = false, extensions = 0;
  let lines = basketDialogue(mode, ctx.night, empty);
  let origin = 0;
  function speak(t) {
    // Если пропустили несколько кадров, не проигрываем очередь облачков разом.
    while (lines.length > 1 && lines[1][0] <= t - origin) lines.shift();
    if (!lines.length || lines[0][0] > t - origin) return;
    const [, text, pose, ms] = lines.shift();
    ctx.say(text.includes("[/]") ? WORDFX_OWN + text : text, pose, ms);
  }
  function pourTea() {
    // Поза между репликами принадлежит сценке. Ночной сон и чужие реакции остаются в силе.
    widgetPranks.restPose = "tea";
    ctx.cleanup = () => {
      widgetPranks.restPose = "";
      settle();
    };
  }
  function teatime() {
    pourTea();
    end = ctx.duration = Infinity;
    root.dataset.basketMode = "tea";
    title.textContent = "Чаепитие";
    if (more) {
      more.disabled = true;
      cancel.focus({ preventScroll: true });
    }
    const hour = new Date().getHours();
    const part = ctx.night ? "эта ночь" : hour < 12 ? "это утро" : hour < 18 ? "этот день" : "этот вечер";
    origin = ctx.elapsed;
    lines = [
      [0, obTy() ? "Знаешь…" : "Знаете…", "tea", 1500],
      [2700, "Дела никуда не денутся.", "tea", 2350],
      [6100, `А вот ${part} — [шёпот]вполне[/].`, "tea", 3300],
    ];
    speak(origin);
  }
  if (mode === "tea") ctx.at(start, teatime);
  if (more) more.onclick = () => {
    if (!root.isConnected || ctx.elapsed < start || ctx.elapsed >= end || end === Infinity) return;
    extensions++;
    if (extensions === 5 && Math.random() < .1) return teatime();
    end += 30000;
    ctx.duration = end + 2700;
    if (extensions === 1) pourTea();
    lines = [];
    const remarks = [
      "Ну ладно. Ещё полминутки.",
      obTy() ? "А тебе понравилось, смотрю." : "А вам понравилось, смотрю.",
      "Мы так до завтра просидим.",
      "Пойду за второй чашкой.",
      obTy() ? "Знаешь что… А давай." : "Знаете что… А давайте.",
    ];
    if (extensions <= remarks.length) ctx.say(remarks[extensions - 1], "tea", 2600);
  };
  cancel.onclick = () => {
    if (!root.isConnected || ctx.elapsed < start || ctx.elapsed >= end) return;
    // Отмена и ноль на таймере ведут в одну и ту же анимацию возврата.
    rescued = true;
    end = ctx.elapsed;
    ctx.duration = end + 2700;
    cancel.disabled = true;
    if (more) more.disabled = true;
  };
  // С первого кадра возврата можно прервать полёт и сразу получить ответ Рины.
  ctx.tap = () => {
    if (ctx.elapsed >= end) ctx.finish(true);
  };

  const clip = (x) => Math.min(1, Math.max(0, x));
  const smooth = (phase) => {
    const x = clip(phase);
    return x * x * (3 - 2 * x);
  };
  const lerp = (a, b, t) => a + (b - a) * t;
  const transform = (x, y, angle, scale) =>
    `translate(${x}px, ${y}px) rotate(${angle}deg) scale(${scale})`;

  // У виджета отдельные прокрутки планов и списков, а размер текста меняется через zoom.
  // Над свёрнутыми списками улетает заголовок. Скрытых названий не показываем.
  const rect = root.getBoundingClientRect();
  const notes = [];
  for (const viewport of [panel.querySelector("#next"), panel.querySelector("#body")]) {
    const area = viewport.getBoundingClientRect();
    if (!area.height) continue;
    const rows = viewport.querySelectorAll(".nx-row, .pg-item, .fold-h.folded, li.habit, .grow:not(.open), .glater:not(.open), .tg-head[aria-expanded=false], li[data-tid], li.soon-plan, #section-tasks li.did");
    for (const row of rows) {
      // Сценка блокирует клики по #next и #body. Пропускаем только то, что скрыто внутри них.
      const blocked = row.closest("[inert]");
      if (blocked && blocked !== viewport) continue;
      const r = row.getBoundingClientRect();
      if (r.bottom <= area.top || !r.height) continue;
      if (r.top >= area.bottom) break;
      const title = row.querySelector(".hero-txt, .nx-label, .nx-title, .t, .fold-t > span, .check + span");
      if (!title) continue;
      const plan = row.matches(".nx-row:not(.nx-task), .pg-item, .soon-plan, [data-fold=plans]");
      const habit = row.matches(".habit, .grow, .glater, [data-fold=habits]");
      const note = document.createElement("div");
      note.className = "tinNote " + (plan ? "planPaper" : habit ? "habitPaper" : "taskPaper");
      note.setAttribute("aria-hidden", "true");
      note.innerHTML = "<i></i><span></span><b></b>";
      if (row.querySelector(".mark.done, .check.done")) {
        note.classList.add("crossed");
        note.querySelector("i").innerHTML = '<svg viewBox="0 0 24 24"><path d="m5 12 4.5 4.5L19 7"/></svg>';
      }
      note.querySelector("span").textContent = title.firstChild?.textContent || title.textContent;
      note.querySelector("b").textContent = row.querySelector(".hero-tm, .nx-t, .h-tm, .due")?.textContent || "";
      notes.push({ note, x: (r.left + r.width / 2 - rect.left) / rect.width, y: (r.top + r.height / 2 - rect.top) / rect.height });
    }
  }
  root.append(...notes.map((n) => n.note));

  // При раскрытии карточки шапка и чат ещё сдвинуты анимацией. Берём их места в раскладке.
  const header = panel.querySelector("#head");
  const head = header.offsetTop + header.offsetHeight;
  const foot = root.clientHeight - panel.querySelector("#chat").offsetTop;
  let previousCount, waitingBefore, returning = false, restored = false;
  ctx.frame = (t) => {
    const width = root.clientWidth, height = root.clientHeight;
    const messageH = msg.offsetHeight;
    const room = height - head - foot;
    const scale = Math.min(1.05, Math.max(.5, (room - messageH - 20) / 150));
    const mid = (head + height - foot) / 2, openingX = width - 72, openingY = height - foot - 97;
    const restingY = mid - (150 * scale + 8 + messageH) / 2 + 30 * scale;
    const waiting = t >= start && t < end;
    const back = t - end;
    const gathered = smooth((t - 2220) / 580) - smooth(back / 360);
    const arrival = smooth((t - 150) / 420), leaving = smooth((back - 1850) / 390);
    const pulse = t > 1170 && t < 2330 ? Math.abs(Math.sin((t - 1170) * Math.PI / 111)) : 0;
    const bob = waiting ? Math.sin((t - start) * .003) * 3 : 0;
    const tilt = waiting ? Math.sin(t * .005) * 1.6 : 0;
    const bx = lerp(openingX, width / 2, gathered);
    const by = lerp(openingY, restingY, gathered) + bob + pulse * 3 + (1 - arrival + leaving) * 47;
    const size = lerp(.76, scale, gathered) * (1 + pulse * .05) * arrival * (1 - leaving);
    bin.style.transform = transform(bx, by, tilt + (1 - arrival) * 16, size);
    const opened = smooth((t - 420) / 380) - smooth((t - 2300) / 440) + smooth(back / 300) - smooth((back - 1550) / 410);
    lid.style.transform = "rotate(" + 88 * opened + "deg)";
    papers.style.opacity = String(smooth((t - 1170) / 640) * (1 - smooth((t - 2330) / 240)) + smooth(back / 190) * (1 - smooth((back - 820) / 740)));
    eyes.style.transform = "scaleY(" + (waiting && t % 2200 < 155 ? .18 : 1) + ")";

    msg.style.transform = "translateY(" + (restingY + 120 * scale + 8) + "px)";
    msg.style.opacity = String(smooth((t - start + 80) / 280) * (1 - smooth((back - 140) / 230)));
    msg.style.visibility = t > start - 80 && back < 370 ? "visible" : "hidden";
    if (waiting !== waitingBefore) {
      cancel.disabled = !waiting;
      if (more) more.disabled = !waiting || end === Infinity;
    }
    if (t < end) speak(t);
    if (end !== Infinity) {
      const remaining = Math.max(0, end - Math.max(start, t)) / 1000;
      const count = Math.ceil(remaining);
      const urgent = revenge && count <= 3;
      if (count !== previousCount) {
        msg.classList.toggle("urgent", urgent);
        countText.textContent = String(Math.floor(count / 60)).padStart(2, "0") + ":" + String(count % 60).padStart(2, "0");
        if (waiting && urgent) ctx.sound("pop");
        previousCount = count;
      }
      bar.style.transform = "scaleX(" + clip(-back / Math.max(1, end - start)) + ")";
      if (revenge) countText.style.transform = "scale(" + (waiting && urgent ? 1 + .105 * (1 - smooth((count - remaining) * 3)) : 1) + ")";
    }

    // Пока пьём чай, не обновляем скрытые копии строк на каждом кадре.
    if (waiting && waitingBefore) return;
    waitingBefore = waiting;
    // Не меняем классы или свойства самих строк. Даже при перерисовке всегда вернётся актуальный список.
    root.classList.toggle("tin-gathered", t >= 660 && back < 990);
    notes.forEach(({ note, x, y }, i) => {
      const index = i / Math.max(1, notes.length - 1);
      const phase = back >= 0 ? (back - 360 - index * 882) / 640 : (t - 610 - (1 - index) * 999) / 680;
      const fly = phase > 0 && phase < 1;
      note.hidden = !fly;
      if (!fly) return;
      const p = back >= 0 ? 1 - phase : phase;
      const lift = Math.sin(p * Math.PI);
      const zoom = 1 - .86 * smooth((p - .53) / .47);
      const pad = 131 * zoom + 3;
      const cx = Math.max(pad, Math.min(width - pad, lerp(x * width, openingX, p) + lift * Math.cos(i * 1.35) * 54));
      const cy = lerp(y * height, openingY, p) - lift * (82 + (i % 10) * 6);
      note.style.transform = transform(cx, cy, (i % 2 ? 26 : -26) * lift + 23 * p, zoom);
      note.style.opacity = String(Math.min(smooth(p * 6), smooth((1 - p) * 9)));
    });
    if (back >= 0 && !returning) {
      returning = true;
      if (revenge) {
        ctx.say(rescued ? "Вовремя! Всё на месте." : "Шучу! Всё цело.", "giggle", 2000);
        ctx.sound("send");
      } else if (empty) {
        ctx.say("Ладно, прощаю!", "happy", 2700);
      } else if (mode === "irony" && !rescued) {
        ctx.say("К сожалению, бесплатный период закончился.", "deadpan", 3500);
      } else if (mode === "care") {
        ctx.say(obTy() ? "Давай по одному, хорошо?" : "Давайте по одному, хорошо?", "happy", 2700);
      } else {
        ctx.say(rescued ? "Хорошо. Возвращаю дела." : "Ладно. Возвращаемся в реальность.", "tea", 2900);
      }
    }
    if (revenge && back >= 2020 && !restored) {
      restored = true;
      ctx.say(empty ? "Ладно, прощаю!" : "Всё на месте. Даже сроки!", "proud", 2700);
      ctx.sound("ding");
    }
  };

  ctx.at(510, () => ctx.sound("send"));
}
