// «Хватайка». Билеты — отдельные кнопки, они не вызывают обработчики отметок или переноса задач.
function prankClaw(ctx) {
  const { root, tasks } = ctx;
  if (!tasks.length) return ctx.finish();
  ctx.duration = 9500;
  const machine = document.createElement("div");
  machine.className = "clawMachine";
  root.append(machine);
  const tint = ["#ff9bbd", "#9ae3ff", "#e1b4ff", "#92e9c7", "#ffcf81"];
  const base = (n, fn) => Array.from({ length: n }, (_, i) => fn(i)).join("");
  const clawStar = '<path d="M12 1L15.6 8 23 9.2 17.6 14.5 18.8 22 12 18.5 5.2 22 6.4 14.5 1 9.2 8.4 8Z" fill="#ffda77" stroke="#fff1ba" stroke-width="1.7" stroke-linejoin="round"/>';
  const finger = '<path d="M-21 22L-40 44Q-44 48-40 52L-23 67" stroke="#211542" stroke-width="11"/><path d="M-21 22L-40 44Q-44 48-40 52L-23 67" stroke="#a4a8f4" stroke-width="7"/><path d="M-21 20L-40 43Q-44 47-40 50L-25 64" stroke="#f6f2ff" stroke-width="2"/><circle cx="-40" cy="48" r="6.8" fill="#f590c6" stroke="#211542" stroke-width="2.3"/><circle cx="-40" cy="47" r="2" fill="#ffe5f2"/>';
  const lamps = '<i></i>'.repeat(3);
  machine.innerHTML = `
   <div class="clawCab">
    <svg viewBox="0 0 300 407" preserveAspectRatio="none" aria-hidden="true">${base(47,i=>'<path transform="translate('+((i*71)%288+6)+' '+((i*39)%394+6)+') scale('+(i%5*.19+.22)+')" d="M0-7Q.5-.5 6 0Q.5.5 0 7Q-.5.5-6 0Q-.5-.5 0-7" fill="'+tint[i%5]+'" opacity=".65"/>')}</svg>
    <div class="clawTitle" aria-hidden="true">${lamps}ХВАТАЙКА${lamps}</div>
    <div class="clawRail"></div>
    <div class="clawBase">${lamps}<span></span>${lamps}</div>
   </div>
   <div class="clawRadiance"></div>
   <div class="clawMotor">
    <div class="clawWire"></div><div class="clawWheel"></div>
    <svg class="clawPaw" viewBox="-60 -17 120 102" aria-hidden="true">
     <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <g class="clawLeft">${finger}</g>
      <g transform="scale(-1 1)"><g class="clawRight">${finger}</g></g>
     </g>
     <path d="M-21-5L-9-5-7 12H-24Z" fill="#f887be" stroke="#251242" stroke-width="2"/>
     <path d="M-19 4Q-20-10-12-11Q-6-10 0-4Q8-13 13-10Q21-9 19 4L0 6Z" fill="#ea527f" stroke="#361941" stroke-width="2"/>
     <circle cx="0" cy="-4" r="4" fill="#ffd46a" stroke="#361941" stroke-width="2"/>
     <rect x="-28" y="0" width="56" height="33" rx="14" fill="#f582ba" stroke="#271339" stroke-width="3"/>
     <path d="M-23 10Q-21 3-13 4H12" fill="none" stroke="#ffd8ec" stroke-width="3" stroke-linecap="round"/>
     <rect x="-21" y="8" width="42" height="19" rx="9" fill="#311e50"/>
     <path d="M-11 15v4M11 15v4M-4 18q4 5 8 0" fill="none" stroke="#ffe8b7" stroke-width="3" stroke-linecap="round"/>
    </svg>
   </div>`;
  const find = (q) => machine.querySelector(q);
  const cab = find(".clawCab"), motor = find(".clawMotor"), wire = find(".clawWire");
  const paw = find(".clawPaw"), rays = find(".clawRadiance");
  const fingers = [find(".clawRight"), find(".clawLeft")];
  const bulbs = machine.querySelectorAll(".clawTitle i, .clawBase i");

  // В ленте планов тоже могут быть задачи. Положение — в координатах слоя с учётом масштаба окна.
  const panel = root.getBoundingClientRect();
  const rows = new Map();
  for (const row of root.parentElement.querySelectorAll("#section-tasks [data-tid], #next .nx-task")) {
    const rect = row.getBoundingClientRect();
    const clip = row.closest("#body, #next").getBoundingClientRect();
    const y = rect.top + rect.height / 2;
    if (rect.height && y >= clip.top && y <= clip.bottom) {
      rows.set(row.dataset.tid || row.dataset.task, (y - panel.top) / panel.height);
    }
  }
  const tickets = tasks.map(({ title, id }, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "clawTicket";
    button.dataset.claw = String(i);
    button.style.setProperty("--ticket", tint[i]);
    button.innerHTML = '<span class="clawPaper"><b>0' + (i + 1) + '</b><span></span><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 1L15.6 8 23 9.2 17.6 14.5 18.8 22 12 18.5 5.2 22 6.4 14.5 1 9.2 8.4 8Z"/></svg></span>';
    button.querySelector(".clawPaper>span").textContent = title;
    button.title = title;
    button.setAttribute("aria-label", "Вытащить «" + title + "»");
    button.onclick = () => choose(i);
    machine.append(button);
    return { button, origin: rows.get(String(id)) ?? 0.83, shift: tasks.length === 1 ? 0 : [-28, 17, -12, 27, -21][i] };
  });

  // При пяти билетах на минимальной высоте сохраняем зазор, при большой — пространство для хода лапы.
  const smooth = (phase) => {
    const x = Math.min(1, Math.max(0, phase));
    return x * x * (3 - 2 * x);
  };
  const transform = (x, y, angle = 0, scale = 1) =>
    `translate(${x}px, ${y}px) rotate(${angle}deg) scale(${scale})`;
  const travel = (t) => Math.sin((t - 400) / 460) * 91;
  let start = 0, chosen = -1, grabbed = false, revealed = false, finished = false, prize;

  function choose(i) {
    if (chosen !== -1 || !root.isConnected) return;
    chosen = i;
    start = Math.max(650, ctx.elapsed);
    // Время выбора может отличаться. После захвата оставляем одинаковое время на чтение.
    ctx.duration = start + 5400;
    for (const { button } of tickets) button.disabled = true;
    const winner = tickets[i].button;
    winner.classList.add("clawWinner");
    winner.insertAdjacentHTML("beforeend", `<svg class="clawPrize" viewBox="0 0 60 66" aria-hidden="true"><path d="M17 29L9 63 21 55 27 64 36 32 43 29 55 61 43 55 36 65 29 37Z" stroke="#672c59" stroke-width="2" fill="#eb548c"/><circle cx="30" cy="27" r="22" fill="#ed6796" stroke="#ffced5" stroke-width="3"/><circle cx="30" cy="27" r="17" fill="#a2446b"/><g transform="translate(15 12) scale(1.25)">${clawStar}</g></svg>`);
    prize = find(".clawPrize");
    ctx.say("Сейчас вытащу…", "smug", 2100);
    ctx.sound("pop");
  }

  ctx.say("Сыграем на одно дело?", "present", 1500);
  ctx.at(1160, () => {
    if (chosen === -1) ctx.say("На какой билет нажмём?", "smug", 2900);
  });
  ctx.at(4100, () => {
    if (chosen === -1) choose(Math.floor(Math.random() * tickets.length));
  });
  ctx.frame = (t) => {
    const h = root.clientHeight, center = root.clientWidth / 2;
    const spacing = Math.min(76, Math.max(42, (h - 272) / Math.max(1, tickets.length - 1)));
    const size = Math.min(1, spacing / 51);
    const middle = Math.min(h - 66 - spacing * (tickets.length - 1) / 2, h / 2 + 68);
    const yOf = (i) => middle + (i - (tickets.length - 1) / 2) * spacing;
    const prizeY = Math.max(125, h * 0.3);
    const locked = chosen !== -1, d = t - start;
    const enter = smooth(t / 450), exit = smooth((t - ctx.duration + 970) / 780);
    const aim = smooth(d / 520), close = smooth((d - 1190) / 230), lift = smooth((d - 1470) / 1200);
    const release = smooth((d - 2690) / 300), show = smooth((d - 2630) / 400);
    cab.style.opacity = String(enter * (1 - exit));
    cab.style.transform = transform(0, -12 * (1 - enter), 0, .95 + .05 * enter);

    const shift = locked ? travel(start) * (1 - aim) + aim * tickets[chosen].shift * (1 - lift) : travel(t);
    // У верхнего билета оставляем зазор до раскрытых пальцев даже на панели 380 px.
    const pawSize = Math.min(1, (yOf(0) - 86) / 91);
    const idleY = 65 + 14 * pawSize;
    const y = locked ? idleY + (yOf(chosen) - idleY - 65 * pawSize) * smooth((d - 450) / 740) * (1 - lift) - 21 * release : idleY + 3 * Math.sin(t / 370);
    motor.style.transform = transform(center + shift, 0);
    motor.style.opacity = String(enter * (locked ? 1 - smooth((d - 2890) / 350) : 1));
    wire.style.height = (y - 49) + "px";
    paw.style.transform = transform(0, y - 17, locked ? Math.sin(d / 110) * 3 * (1 - aim) : Math.cos((t - 400) / 460) * -6, pawSize);
    for (const finger of fingers) finger.setAttribute("transform", "rotate(" + (locked ? -16 * (close - release) : 0) + " -21 22)");
    bulbs.forEach((b, j) => { b.style.opacity = String(.65 + .35 * Math.sin(t / 125 + j * 1.6)); });
    rays.style.opacity = String(locked ? show * (1 - exit) : 0);
    rays.style.transform = transform(0, prizeY, t * .018);

    tickets.forEach(({ button, origin, shift }, i) => {
      const weight = smooth((t - 120 - i * 56) / 460) * (1 - exit);
      const winner = chosen === i;
      const offsetX = shift * (winner ? 1 - lift : 1);
      let ty = yOf(i) + Math.sin(t / 360 + i) * 1.3, angle = Math.sin(i * 2.1) * 2, zoom = size;
      if (winner) {
        ty = ty * (1 - lift) + prizeY * lift + Math.sin(d / 230) * show * 4;
        angle = angle * (1 - lift) + Math.sin(d / 143) * 7 * lift * (1 - show) - 4 * show;
        zoom = size - .055 * (close - lift) + (1.08 - size) * show;
        prize.style.transform = transform(0, 0, -13 + show * 18, show + Math.sin(show * Math.PI) * .21);
        prize.style.opacity = String(show);
      }
      button.style.opacity = String(weight * (locked && !winner ? 1 - .69 * smooth(d / 400) : 1));
      button.style.transform = transform(center + offsetX * weight, h * origin * (1 - weight) + ty * weight, angle * weight, .63 + (zoom - .63) * weight);
    });
    if (locked && !grabbed && d >= 1340) {
      grabbed = true;
      ctx.sound("pop");
    }
    if (locked && !revealed && d >= 2730) {
      revealed = true;
      tickets[chosen].button.classList.add("clawReveal");
      ctx.say("Есть! Держу!", "excited", 1600);
      ctx.sound("ding");
    }
    if (locked && d >= 4000 && !finished) {
      finished = true;
      ctx.say("А вот и приз!", "happy", 2200);
    }
  };
}
