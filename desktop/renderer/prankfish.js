// «Домашний аквариум» рисуется поверх дел. Изменения списка и его прокрутки не нужны.
function prankFish(ctx) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "aquaTank";
  button.setAttribute("aria-label", "Бросить крошки рыбкам");
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  button.append(canvas);
  const c = canvas.getContext("2d");
  if (!c) return ctx.finish();
  ctx.root.append(button);
  ctx.duration = 60000;
  const stopFeeding = ctx.duration - 2660;
  ctx.say("Делам тоже надо поплавать.", "happy", 1700);
  ctx.at(1740, () => {
    if (!total) ctx.say("По воде можно щёлкнуть. Они сразу приплывут!", "happy", 4500);
  });
  ctx.at(ctx.duration - 1410, () => {
    ctx.sound("ding");
    ctx.say("Всё, всех пересчитала.", "smug", 3000);
  });

  // Высота меняется при подгонке панели по содержимому. Координаты рисования
  // остаются логическими даже при масштабировании виджета и дисплея.
  const head = $("#head"), chat = $("#chat");
  const W = 320;
  let H = 320;
  function fit() {
    const top = head.offsetTop + head.offsetHeight;
    const width = Math.max(1, ctx.root.clientWidth - 4);
    const height = Math.max(1, chat.offsetTop - top - 4);
    button.style.top = top + "px";
    button.style.height = height + "px";
    H = height * W / width;
    canvas.width = W * 2;
    canvas.height = Math.ceil(H * 2);
    c.scale(2, 2);
  }
  fit();
  const resize = new ResizeObserver(fit);
  ctx.cleanup = () => {
    resize.disconnect();
    button.onclick = null;
  };
  for (const el of [ctx.root, head, chat]) resize.observe(el);

  const { PI, sin, cos } = Math;
  const ease = (fraction) => {
    const k = Math.min(1, Math.max(0, fraction));
    return k * k * (3 - 2 * k);
  };
  const shapes = new Map();
  function path(p, col) {
    if (!shapes.has(p)) shapes.set(p, new Path2D(p));
    c.fillStyle = col;
    c.fill(shapes.get(p));
  }
  const oval = (x, y, r, col, h = r) => {
    c.beginPath();
    c.ellipse(x, y, r, h, 0, 0, 2 * PI);
    c.fillStyle = col;
    c.fill();
  };
  const line = (col, width) => { c.lineWidth = width; c.strokeStyle = col; c.stroke(); };

  const colors = [
    ["#ffb355", "#ef544c", "#fff0d6"], ["#93e7fb", "#4165cf", "#ffe178"],
    ["#ffb0dd", "#af4fb2", "#fff4d8"], ["#87f8c5", "#0d97a6", "#9dfff3"],
    ["#ffeb78", "#f78337", "#fffdba"]
  ];
  const fish = [
    [.98, 0], [.85, 1.9], [1.14, 3.8], [.69, 4.2], [.84, .9]
  ].map(([scale, phase], id) => ({
    kind: id, scale, phase, id, x: W / 2, y: H - 20, turn: 1,
    startX: W / 2, startY: H - 20, tilt: 0, arrival: 0,
  }));

  const body = new Path2D("M-21 0Q-10 -19 8 -12Q21 -7 22 0Q13 17 -4 12Q-13 9 -21 0");
  const fin = "M-11 -7Q-8 -24 9 -12L12 -8Z";
  const tail = "M-17 0Q-26 -13 -37 -11Q-29 -2 -32 0Q-30 4 -37 11Q-26 13 -17 0";
  const wing = "M0 2Q-4 0 -12 4Q-9 13 0 2";
  const heart = "M0 4C-12 -3 -4 -9 0 -5C4 -9 12 -3 0 4";
  const star = "M0 -5Q1 -1 4 0Q1 1 0 5Q-1 1 -4 0Q-1 -1 0 -5";
  const stripes = "M-10 -17Q-5 0 -11 17H-17Q-12 0 -16 -17ZM8 -18Q2 -4 9 15H3Q-3 0 1 -18Z";

  function paintFish(f, t, hungry) {
    const [light, dark, contrast] = colors[f.kind];
    c.save();
    c.translate(f.x, f.y);
    c.scale(f.scale * f.turn, f.scale);
    c.rotate(f.tilt);
    c.save();
    c.translate(-18, 0);
    c.scale(.88 + .15 * sin(t * .011 + f.phase), 1);
    c.translate(18, 0);
    path(tail, dark);
    path("M-19 0Q-24 -6 -32 -8L-26 -1L-30 6Z", light);
    c.restore();
    path(fin, dark);
    const silk = c.createLinearGradient(0, -12, 0, 14);
    silk.addColorStop(0, light);
    silk.addColorStop(.58, dark);
    silk.addColorStop(1, light);
    c.fillStyle = silk;
    c.fill(body);
    c.save();
    c.clip(body);
    if (f.kind < 2) path(stripes, contrast);
    else if (f.kind === 2) {
      path("M-22 -8Q-12 4 18 -12Q-4 5 -19 -2Z", contrast);
      oval(-7, -7, 1.7, "#fff8cb");
      oval(-3, -8, 1, "#fff8cb");
    } else {
      path("M-20 1Q-1 -7 9 -3Q-1 -3 -20 6Z", contrast);
      oval(-6, 6, 2.4, contrast);
    }
    path("M-15 6Q1 12 23 2L22 18H-11Z", "#ffffff59");
    path("M-7 -9Q1 -15 12 -9Q2 -12 -7 -7Z", "#ffffff93");
    c.restore();
    c.save();
    c.rotate(.21 * sin(t * .009 + f.phase));
    path(wing, contrast);
    c.restore();
    oval(12, -2, 4.4, "#fff6dc");
    oval(12.6, -2, 3.3, "#211d36");
    oval(13.6, -3.3, 1.15, "white");
    oval(10, 4, 3.4, "#ffb4bc", 1.8);
    if (hungry) oval(20, .8, 1.8, "#762d53", 2.4);
    else {
      c.beginPath();
      c.moveTo(17, 1);
      c.quadraticCurveTo(19, 3, 22, 1);
      line("#702758", 1.1);
    }
    c.restore();
  }

  let level = H, feed = null, total = 0;
  button.onclick = (e) => {
    const t = ctx.elapsed;
    if (t < 1500 || t >= stopFeeding || feed && t - feed.start < 210) return;
    const r = button.getBoundingClientRect();
    const x = e.detail ? (e.clientX - r.left) * W / r.width : W / 2;
    const y = e.detail ? (e.clientY - r.top) * H / r.height : H / 2;
    feed = {
      x: Math.min(W - 29, Math.max(29, x)),
      y: Math.max(level + 13, Math.min(H - 55, y)),
      start: t,
    };
    total++;
    ctx.sound("pop");
    if (total === 1) {
      ctx.say("Ой, прямо с рук!", "giggle");
    } else if (total === 3) {
      for (const [kind, x, phase] of [[0, 0, 2.1], [2, W, 4.7]]) {
        const y = H - 24;
        fish.push({ kind, x, y, id: fish.length, phase, scale: .54, turn: x ? -1 : 1, arrival: t, startX: x, startY: y, tilt: 0 });
      }
      ctx.say("Ой, ещё двое на запах приплыли!", "surprised");
    } else if (total === 4) {
      ctx.say("Такими темпами они вырастут в китов!", "gasp");
    } else if (total % 5 === 0) {
      const lines = ["Эта уже третий раз в очереди.", "Вот этот рыжий ест за двоих.", "Я тоже, между прочим, ем.", "Кто заказал добавку?"];
      ctx.say(lines[(total / 5 - 1) % lines.length], "smug");
    }
    for (const f of fish) {
      f.startX = f.x;
      f.startY = f.y;
    }
  };

  function reef(t) {
    for (let j = 0; j < 20; j++) {
      const x = j < 10 ? 2 + j * 4 : W - 40 + (j - 10) * 4, L = 35 + 65 * (.5 + .5 * sin(j * 114));
      const lean = 8 * sin(t * .002 + j * .4) + 12 * cos(j * 61), wide = 5 + j % 4;
      c.beginPath();
      c.moveTo(x, H);
      c.bezierCurveTo(x - wide + lean, H - L * .26, x - wide - lean, H - L * .62, x + lean, H - L);
      c.bezierCurveTo(x + wide - lean, H - L * .64, x + wide + lean, H - L * .32, x + 3, H);
      c.fillStyle = ["#248b97", "#20617f", "#34bdb1", "#3073a1", "#65d9c7"][j % 5];
      c.fill();
    }
    for (let k = 0; k < 34; k++) {
      const x = k * 10, r = 6 + 3 * cos(k * 17), y = H - 2 - 4 * cos(k * .24);
      oval(x, y, r, ["#315a82", "#567591", "#5289aa", "#397195"][k % 4], r * .72);
      oval(x - 2, y - r * .4, r * .47, "#ffffff3d", 1.2);
    }
    c.save();
    c.translate(50, H - 11);
    c.rotate(-.27);
    path("M0 -13Q1 -12 4 -5L13 -4Q14 -4 7 3L8 11Q8 13 0 7Q-12 15 -8 8L-7 2Q-18 -5 -11 -4L-4 -5Z", "#ff9378");
    oval(-2, 1, 1, "#9b4865");
    oval(2, 1, 1, "#9b4865");
    c.restore();
  }

  let lastFrame = -100;
  ctx.frame = (t) => {
    // На быстрых мониторах не перерисовываем аквариум чаще 30 кадров в секунду.
    if (t - lastFrame < 32) return;
    lastFrame = t;
    c.clearRect(0, 0, W, H);
    const fill = ease((t - 340) / 1680) * (1 - ease((t - (ctx.duration - 2360)) / 980));
    level = H + 11 - H * fill;
    button.disabled = t < 1500 || t >= stopFeeding;
    if (fill <= 0) return;
    c.save();
    surface(t);
    const since = feed ? t - feed.start : Infinity;
    if (since < 1100) paintMeal(t, since);
    swim(t, since);
    glints(t);
    c.restore();
  };

  function surface(t) {
    c.beginPath();
    for (let x = -2; x <= W + 4; x += 3) c.lineTo(x, level + 4 * sin(x * .043 + t * .003) + 2 * sin(x * .081 - t * .005));
    line("#83f4ff76", 6);
    line("#d4ffff", 1.8);
    c.lineTo(W + 4, H);
    c.lineTo(-2, H);
    c.closePath();
    c.clip();
    const water = c.createLinearGradient(0, level, 0, H + 25);
    water.addColorStop(0, "#2cbadba8");
    water.addColorStop(.38, "#155d9b96");
    water.addColorStop(1, "#0e305dce");
    c.fillStyle = water;
    c.fillRect(0, 0, W, H);
    const beam = c.createLinearGradient(0, level, 0, level + 250);
    beam.addColorStop(0, "#bcffff38");
    beam.addColorStop(1, "#bcffff00");
    for (let k = 0; k < 8; k++) {
      const x = 8 + 58 * k + 17 * sin(t * .0016 + k);
      c.beginPath();
      c.moveTo(x, level - 8);
      c.lineTo(x + 8 + k % 3 * 13, level - 8);
      c.lineTo(x - 72, level + 240);
      c.lineTo(x - 135, level + 240);
      c.fillStyle = beam;
      c.fill();
    }
    for (let j = 0; j < 30; j++) {
      const x = 12 + (j * 57) % 299 + 5 * sin(t * .003 + j), y = H - (j * 114 + t * (.029 + .011 * (j % 3))) % H;
      c.beginPath();
      c.arc(x, y, 1.3 + j % 5, 0, PI * 2);
      line("#96edff99", 1);
      oval(x - .55 - j % 5 * .42, y - .72 - j % 5 * .46, .7 + j % 5 * .15, "#ecffffbf");
    }
    c.save();
    c.translate(0, 100 * (1 - ease((t - 350) / 690)) + 120 * ease((t - (ctx.duration - 2210)) / 720));
    reef(t);
    c.restore();
  }

  function paintMeal(t, since) {
    c.globalAlpha = 1 - ease((since - 780) / 250);
    for (let n = 0; n < 9; n++) {
      const x = feed.x + sin(2.4 * n) * Math.min(19, since * .09), y = feed.y + since * .029 + 6 * sin(3 * n + t * .004);
      oval(x, y, 2.4, "#c58043");
      oval(x - .3, y - .8, 2, "#ffec9d");
    }
    c.beginPath();
    c.arc(feed.x, feed.y, Math.min(39, since * .085), 0, 2 * PI);
    line("#ffffff70", 1);
    c.globalAlpha = 1;
  }

  function swim(t, since) {
    fish.forEach(f => {
      const a = f.phase + (t - 1500) * (.0011 + .00013 * f.id);
      const homeX = W / 2 + 114 * sin(a);
      const homeY = H * [.15, .315, .48, .645, .81, .235, .72][f.id] + 13 * sin(t * .003 + f.phase * 5);
      let x = homeX, y = homeY, dir = cos(a), angle = .11 * sin(t * .0034 + f.id);
      if (since < 2170) {
        const theta = [-2.27, -.8, 2.49, .56, 1.54, -1.58, 3.18][f.id];
        const q = ease((since - 70 * f.id) / 720), out = ease((since - 1170) / 1000);
        const goalX = feed.x + cos(theta) * 44;
        const goalY = feed.y + sin(theta) * 41 + Math.min(since, 1020) * .023;
        x = (f.startX * (1 - q) + goalX * q) * (1 - out) + out * homeX;
        y = (f.startY * (1 - q) + goalY * q) * (1 - out) + out * homeY;
        dir = out > .32 ? dir : Math.sign(feed.x - x);
        angle = angle + (1 - out) * Math.max(-.65, Math.min(.65, (feed.y + 18 - y) * .013));
      }
      f.x = Math.max(29, Math.min(W - 29, x));
      f.y = Math.max(level + 17, Math.min(H - 19, y));
      f.turn = dir < 0 ? -1 : 1;
      f.tilt = angle;
      if (f.arrival) c.globalAlpha = ease((t - f.arrival) / 600);
      paintFish(f, t, since > 460 && since < 1080);
      c.globalAlpha = 1;
      if (since > 840 && since < 1600 && f.id % 2 === 0) {
        c.save();
        c.translate(f.x, f.y - 14 - (since - 840) * .049);
        c.globalAlpha = sin((since - 840) / 760 * PI);
        path(heart, "#ff92ab");
        c.restore();
      }
    });
  }

  function glints(t) {
    for (let k = 0; k < 14; k++) {
      c.save();
      c.translate(19 + (k * 43) % 294, level + 7 + k % 3 * 6);
      c.scale(.28 + .7 * Math.abs(cos(k + t * .0023)), 1);
      c.globalAlpha = .5 + .4 * cos(k + t * .0034);
      path(star, "#cffcff");
      c.restore();
    }
  }
}
