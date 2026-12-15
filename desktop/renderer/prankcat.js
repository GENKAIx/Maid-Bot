// «Кот на смене». Живёт в тех же координатах, что #maid, в обоих положениях фигурки.
// Саму Рину на время прячем за панелью. Текущую позу, цвета и наклон оставляем виджету.
function prankCat(ctx) {
  const perch = $("#maid");
  const lean = $("#maidLean");
  const cat = document.createElement("button");
  cat.type = "button";
  cat.className = "catGuest";
  cat.setAttribute("aria-label", "Погладить кота");
  cat.innerHTML = `
  <svg viewBox="0 0 210 189" aria-hidden="true" fill="#fff0d6" stroke="#382337" stroke-width="2.85" stroke-linecap="round" stroke-linejoin="round">
    <defs>
      <linearGradient id="catCoat" x2="0.15" y2="1"><stop stop-color="#fff5df"/><stop offset=".74" stop-color="#ffebce"/><stop offset="1" stop-color="#eac4aa"/></linearGradient>
      <linearGradient id="catEye" x2="0" y2="1"><stop stop-color="#281c37"/><stop offset=".53" stop-color="#493158"/><stop offset="1" stop-color="#b796ff"/></linearGradient>
      <linearGradient id="catGinger" x2=".24" y2="1"><stop stop-color="#ffd896"/><stop offset="1" stop-color="#e48c56"/></linearGradient>
      <path id="catSkull" d="M56 70 Q67 38 107 38 Q150 38 160 71 Q170 79 166 89 L172 94 166 98 170 103 162 106 C151 135 66 138 54 106 L46 103 50 98 44 94 51 90 Q47 78 56 70Z"/>
      <clipPath id="catClip"><use href="#catSkull"/></clipPath>
      <g id="catFoot">
        <path d="M-16 -5Q-16 -23-4 -23Q14 -24 16 -9L15 0 C19 14-9 20-16 7Q-19 1-16-5Z" fill="url(#catCoat)"/>
        <path d="M-6 12Q-8 9-6 6M4 13Q2 10 5 7" fill="none" stroke="#b37c72" stroke-width="1.7"/>
        <path d="M-9-9Q-3-15 6-12" fill="none" stroke="#fffcf0" stroke-width="4"/>
      </g>
      <g id="catKnot">
        <path fill="#992948" d="M-5-3Q-21-19-24-9L-22 0Q-26 13-16 11L-3 5M5-3Q21-19 24-9L22 0Q26 13 16 11L3 5"/>
        <path fill="#cd4257" d="M-4-1Q-17-10-19-7M4-1Q17-10 19-7" stroke="#fb7980" stroke-width="2.2"/>
        <rect x="-6.5" y="-6" width="13" height="13" rx="4" fill="#ef5363"/>
      </g>
    </defs>
    <g class="catFollow">
      <g class="catTail">
        <path d="M135 136Q193 146 185 106C175 78 189 67 196 80" fill="none" stroke-width="22"/>
        <path d="M135 136Q193 146 185 106C175 78 189 67 196 80" fill="none" stroke="#ffc886" stroke-width="16"/>
        <path d="M148 137Q196 146 184 102" fill="none" stroke="#ca7950" stroke-dasharray="6 12" stroke-width="16" stroke-linecap="butt"/>
        <path d="M183 95Q179 64 196 80" fill="none" stroke="#543845" stroke-width="16"/>
        <path d="M182 83Q184 73 191 75" fill="none" stroke="#8c6063" stroke-width="2"/>
      </g>
      <path d="M57 155Q51 95 108 95Q163 95 157 155Z" fill="url(#catCoat)"/>
      <path d="M58 155Q57 117 79 116L98 155M158 155Q159 117 137 116L118 155" fill="#403048"/>
      <path d="M80 119Q108 132 135 119L125 141H91Z" fill="#f3edea"/>
      <g transform="translate(108,133)"><use href="#catKnot"/><circle cy="12" r="8" fill="#ffb745" stroke-width="2.2"/><path d="M-7 12H7M0 16V19" stroke-width="1.6"/><path d="M-5 10Q-4 7-1 7" stroke="#fff4b1" stroke-width="2.4"/></g>
      <g class="catHead">
        <g class="catEarL">
         <path d="M55 79 Q43 50 52 21 Q58 12 88 47Z" fill="#523644"/>
         <path d="M57 64Q51 38 56 30Q64 32 77 51" fill="#f29698" stroke="#472638" stroke-width="2.3"/>
         <path d="M56 63L49 53 60 59 59 51 67 55" stroke="none"/>
        </g>
        <g class="catEarR">
         <path d="M159 79Q173 48 164 21Q158 12 128 47Z" fill="url(#catGinger)"/>
         <path d="M159 64Q165 38 160 30Q152 32 139 51" fill="#f29698" stroke="#a86255" stroke-width="2"/>
         <path d="M159 63L167 53 156 59 157 51 149 55" stroke="none"/>
        </g>
        <use href="#catSkull" fill="url(#catCoat)"/>
        <g clip-path="url(#catClip)" stroke="none">
          <path d="M55 103Q84 106 103 50L105 33 37 40 31 89Z" fill="#593d4d"/>
          <path d="M53 76Q62 67 72 69Q55 56 47 69M77 50Q82 59 83 63Q91 52 89 47" fill="#392637"/>
          <path d="M108 41Q133 108 178 98V43Z" fill="url(#catGinger)"/>
          <path d="M131 49L133 65 143 47 M161 63Q147 65 142 73L168 68" fill="#c4734e"/>
          <path d="M46 109Q101 136 166 107V136H45Z" fill="#e1af9b" opacity=".58"/>
          <path d="M88 101Q106 88 133 102Q122 113 108 112Q92 115 88 101" fill="#fffaf0"/>
        </g>
        <use href="#catSkull" fill="none"/>
        <g stroke-width="2.4">
          <path d="M63 51Q77 11 109 13Q144 13 154 52Q109 35 63 51Z" fill="#3c293e"/>
          <path d="M62 52Q49 41 61 34Q57 21 70 21Q71 9 86 13Q93 2 103 9Q115 0 124 11Q137 6 144 19Q159 19 157 32Q171 41 155 52Q115 36 62 52Z" fill="#fffdf8"/>
          <path d="M67 43L63 36 M79 38L76 30 M92 35L90 24 M109 34L108 21 M126 36L129 26 M140 41L144 32 M151 45L154 38" stroke="#cbbcca"/>
          <path d="M62 53Q107 18 154 52L153 59Q106 30 63 60Z" fill="#554057"/>
          <g transform="translate(147 50) rotate(24) scale(.62)"><use href="#catKnot"/></g>
        </g>
        <path d="M67 72Q73 67 80 68M137 68Q145 67 151 72" fill="none" stroke="#fff3d4" stroke-width="2.4"/>
        <g class="catLook">
        ${[78,138].map(x=>`<g transform="translate(${x} 88)">
           <ellipse rx="13" ry="15" fill="url(#catEye)" stroke="#271729"/>
           <ellipse class="catPupil" cy="-2" rx="8.5" ry="11" fill="#251831" stroke="none"/>
           <path d="M-7 9Q1 14 7 9" fill="none" stroke="#efc1ff" stroke-width="2.2"/>
           <circle cx="-4" cy="-6" r="4.3" stroke="none" fill="#fff"/>
           <circle cx="5" cy="3" r="2" stroke="none" fill="#fff"/>
        </g>`).join('')}
        </g>
        <path class="catSquint" fill="none" stroke="#27172b" stroke-width="4.5" d="M67 90Q78 101 88 90M128 90Q138 101 149 90"/>
        <g class="catCheeks" stroke="none" fill="#f8898a"><ellipse cx="70" cy="103" rx="11" ry="5"/><ellipse cx="146" cy="103" rx="11" ry="5"/></g>
        <g stroke-width="1.9" fill="none"><path d="M58 99L34 94 M59 105L36 111 M158 99L181 94 M157 105L180 111"/></g>
        <path d="M104 95Q108 92 112 95L108 99Z" fill="#d97876" stroke="#562d3e" stroke-width="1.7"/>
        <path class="catMouth" d="M102 106Q108 123 114 106" fill="#f4818a" stroke-width="1.9"/>
        <path d="M108 99Q107 112 98 104M108 99Q109 112 118 104" stroke-width="2.5" fill="none"/>
      </g>
    </g>
    <g class="catClaws" transform="translate(0 -10)">
     <ellipse cx="75" cy="155" rx="18" ry="6" stroke="none" fill="#090413" opacity=".33"/>
     <ellipse cx="141" cy="155" rx="18" ry="6" stroke="none" fill="#090413" opacity=".33"/>
     <use class="catClawL" href="#catFoot" x="75" y="150"/>
     <use class="catClawR" href="#catFoot" x="141" y="150"/>
    </g>
  </svg>
  <span class="catSleep" aria-hidden="true">Z</span>
  <span class="catSleep" aria-hidden="true">Z</span>`;
  cat.hidden = true;
  ctx.cleanup = () => {
    cat.remove();
    lean.style.removeProperty("translate");
  };
  perch.append(cat);
  ctx.duration = 14500;
  ctx.say("Всё, я на перерыв. Вот замена.", "tea", 1700);
  ctx.at(1800, () => ctx.say("Он любит, когда гладят за ушком.", "happy", 3500));
  ctx.at(12800, () => {
    ctx.sound("pop");
    ctx.say("Работник месяца. Опять.", "deadpan", 3000);
  });

  // При левом положении Рины отпечатки тоже начинаются с её края панели.
  function trail() {
    const left = !!perch.closest(".side-left");
    for (let i = 0; i < 5; i++) {
      const paw = document.createElement("div");
      paw.className = "catPawPrint";
      paw.setAttribute("aria-hidden", "true");
      paw.innerHTML = '<svg viewBox="0 0 28 27" fill="currentColor"><ellipse cx="4" cy="11" rx="3" ry="4"/><ellipse cx="10.5" cy="5" rx="3.3" ry="4.3"/><ellipse cx="18" cy="5.5" rx="3.3" ry="4.3"/><ellipse cx="24" cy="11" rx="3" ry="4"/><path d="M6 22Q5 18 10 14Q14 10 18 14Q25 20 21 24C18 27 16 24 14 24S7 27 6 22Z"/></svg>';
      paw.style[left ? "left" : "right"] = (48 + i * 42 - i % 2 * 12) + "px";
      paw.style.top = (26 + i * 30 + i % 2 * 15) + "px";
      ctx.root.append(paw);
      const turn = "rotate(" + ((left ? -1 : 1) * (i % 2 ? 34 : 49)) + "deg)";
      const mark = paw.animate([
        { transform: turn + " scale(1.35)", opacity: 0 },
        { transform: turn, opacity: .95, offset: .12 },
        { transform: turn, opacity: .9, offset: .51 },
        { transform: turn, opacity: 0 },
      ], { duration: 1100, delay: i * 170, fill: "both" });
      mark.onfinish = () => paw.remove();
    }
  }

  let last = -5000, pets = 0, gaze = 0, travel = 0, prevX, prevY;
  function petCat() {
    const t = ctx.elapsed;
    if (!cat.isConnected || t < 1960 || t >= 11800 || t - last < 350) return;
    last = t;
    travel = 0;
    pets++;
    ctx.hearts(cat, gaze > 0);
    if (pets === 3) {
      trail();
      ctx.say("Мур-р-р! 🐾", "happy", 2000);
    } else if (pets === 1 || pets % 5 === 0) {
      ctx.say("Мур-р-р…", "happy", 1800);
    }
    ctx.sound("pop");
  }
  ctx.tap = petCat;
  // Иначе #maid захватит курсор для переноса окна и запустит таймер поглаживания Рины.
  cat.onpointerdown = (e) => e.stopPropagation();
  cat.onclick = (e) => {
    e.stopPropagation();
    petCat();
  };
  cat.ondblclick = (e) => e.stopPropagation();
  cat.onpointermove = (e) => {
    const r = cat.getBoundingClientRect();
    gaze = Math.max(-1, Math.min(1, (e.clientX - r.left) * 2 / r.width - 1));
    if (prevX != null) travel += Math.hypot(e.clientX - prevX, e.clientY - prevY);
    prevX = e.clientX;
    prevY = e.clientY;
    if (travel >= r.width * .12) petCat();
  };
  cat.onpointerleave = () => {
    gaze = travel = 0;
    prevX = prevY = null;
  };

  const parts = {};
  for (const name of ["Follow", "Tail", "Head", "EarL", "EarR", "Look", "Squint", "Mouth", "Cheeks", "ClawL", "ClawR"]) {
    parts[name] = cat.querySelector(".cat" + name);
  }
  const eyes = cat.querySelectorAll(".catPupil");
  const sleep = cat.querySelectorAll(".catSleep");
  const smooth = (fraction) => {
    const k = Math.min(1, Math.max(0, fraction));
    return k * k * (3 - 2 * k);
  };
  const transform = (part, value) => part.setAttribute("transform", value);
  const rotate = (a, x, y) => `rotate(${a} ${x} ${y})`;
  const dy = (y) => `translate(0 ${y})`;
  ctx.frame = (t) => {
    const away = smooth((t - 840) / 610) - smooth((t - 12220) / 630);
    lean.style.translate = `0 ${100 * away}%`;
    const peek = smooth((t - 1160) / 260) - smooth((t - 12150) / 280);
    cat.hidden = peek <= 0;
    if (cat.hidden) return;
    cat.style.opacity = String(peek);
    cat.disabled = t < 1960 || t >= 11800;
    const age = t - last;
    const rise = smooth((t - 1310) / 650) - smooth((t - 11800) / 550);
    const nap = smooth(Math.min(t - 6350, age - 2800) / 670) * (1 - smooth((t - 11500) / 280));
    const happy = smooth(age / 125) * (1 - smooth((age - 790) / 370));
    const knead = Math.sin(age / 93) * happy;
    const flick = Math.sin(age / 43) * happy;
    const breath = Math.sin(t / 394);
    const blink = t % 3100 < 135 || nap > .32 || happy > .24;
    const tilt = breath * 1.8 + nap * 8 + happy * 5 + gaze * 6 + Math.sin((t - 1450) / 210) * 3 * (1 - rise);
    transform(parts.Follow, dy(164 * (1 - rise)));
    transform(parts.ClawL, dy(19 * (1 - peek) + Math.min(0, knead * 7)));
    transform(parts.ClawR, dy(27 * (1 - peek) - Math.max(0, knead * 7)));
    transform(parts.Head, `translate(${gaze * 3} ${nap * 15 + breath * 1.7 - happy * 3 + knead * 2}) ` + rotate(tilt, 108, 90));
    transform(parts.EarL, rotate(-flick * 11 - nap * 8, 66, 55));
    transform(parts.EarR, rotate(flick * 9 + nap * 7, 150, 55));
    transform(parts.Tail, rotate((1 - nap * .7) * (Math.sin(t / 240) * 10 + knead * 14), 146, 136));
    for (const pupil of eyes) transform(pupil, `translate(${gaze * 2.7} 0)`);
    parts.Look.style.opacity = blink ? 0 : 1;
    parts.Squint.style.opacity = blink ? 1 : 0;
    parts.Cheeks.style.opacity = .4 + happy * .6;
    parts.Mouth.style.opacity = happy;
    sleep.forEach((item, i) => {
      const phase = ((t + 600 * i) % 1200) / 1200;
      item.style.opacity = Math.sin(phase * Math.PI) * nap;
      item.style.transform = `translate(${-9 * phase}px, ${-13 * phase}px) rotate(12deg) scale(${.74 + phase * .47})`;
    });
  };
}
