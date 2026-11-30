// Не та раскладка (30.11.2026): набрали «[jxe gjcvjnhtnm fybvt», забыв переключить на русскую, — над строкой плашка
// «хочу посмотреть аниме»; щелчок заменяет текст строки (Ctrl+Z возвращает набранное). Сама строка не меняется никогда:
// английские слова, ссылки и «ok» трогать нельзя. Только ПК: строка чата панели (widget.js syncMarks) и быстрая запись (quick.js).
// Как понимает: в тексте нет русских букв, латиницы от 3 букв; переводим по клавишам ЙЦУКЕН и сравниваем, на что похоже больше —
// доля пар соседних букв (с началом и концом слова), частых в русском, против доли частых в английском. Таблицы пар — 99,5 %
// всех пар в docs/*.md и каталоге (русский) и в README пакетов node_modules (английский), 30.11.2026.
// Все имена верхнего уровня — с layout/LAYOUT_: скрипты страницы делят одну область имён (renderer-globals.test.cjs).
// Тест: desktop/test/widget-layout.test.cjs.

const LAYOUT_EN = "qwertyuiop[]asdfghjkl;'zxcvbnm,./`QWERTYUIOP{}ASDFGHJKL:\"ZXCVBNM<>?~&^$@#|";
const LAYOUT_RU = "йцукенгшщзхъфывапролджэячсмитьбю.ёЙЦУКЕНГШЩЗХЪФЫВАПРОЛДЖЭЯЧСМИТЬБЮ,Ё?:;\"№/";
const LAYOUT_MAP = new Map([...LAYOUT_EN].map((c, i) => [c, LAYOUT_RU[i]]));
const LAYOUT_RU_PAIRS = new Set([
  "_а _б _в _г _д _е _ж _з _и _к _л _м _н _о _п _р _с _т _у _ф _х _ц _ч _ш _щ _э _я а_ аб ав аг ад ае аж аз ай ак ал ам",
  "ан ап ар ас ат ау аф ах ац ач аш ащ аю ая б_ ба бе бз би бк бл бн бо бр бу бщ бъ бы в_ ва вв ве вз ви вк вл вм вн во",
  "вп вр вс вт ву вх вш вщ вы вь вя г_ га гд ги гл го гр гу д_ да дв де дж ди дк дл дм дн до дп др дс ду дш ды дя е_ еа",
  "еб ев ег ед ее еж ез ей ек ел ем ен еп ер ес ет еф ех ец еч еш ещ жа жд же жи жн жу з_ за зб зв зг зд зе зж зи зк зм",
  "зн зо зр зу зы зя и_ иа иб ив иг ид ие иж из ии ий ик ил им ин ио ип ир ис ит иф их иц ич иш ию ия й_ йд йк йл йн йс",
  "йт йч к_ ка кв ке ки кк кл кн ко кр кс кт ку кц л_ ла лб лг ле ли лк лн ло лс лу лч лы ль лю ля м_ ма ме ми мк мл мм",
  "мн мо мп мс му мы мя н_ на нд не ни нк нн но нт ну нц нч ны нь ню ня о_ об ов ог од ое ож оз ои ой ок ол ом он оо оп",
  "ор ос от оф ох оц оч ош оэ оя п_ па пе пи пк пл пн по пр пт пу пы р_ ра рв ре рж рз ри рк рм рн ро рс рт ру рх рш ры",
  "рь ря с_ са сб св сд се си ск сл см сн со сп ср сс ст су сх сч сы сь ся т_ та тб тв тд те ти тк тл тм тн то тп тр тс",
  "ту тч ты ть тя у_ уб ув уг уд уе уж уз ук ул ум ун уп ур ус ут ух уч уш ущ ую ф_ фа фе фи фо фр фу фы х_ ха хв хи хо",
  "хр ху ц_ ца цв це ци цо цу цы ч_ ча че чи чк чн чо чт чу чь ша ше ши шк шл шн шт шу шь ща ще щи ъе ы_ ыб ыв ыд ые ыз",
  "ый ык ыл ым ып ыр ыс ыт ых ыч ыш ь_ ьб ьг ье ьз ьк ьм ьн ьц ьш ью эк эм эт ю_ юб юд ют юч ющ я_ яв яд яе яз ял ям ян",
  "яс ят ях яц ящ яю яя"
].join(" ").split(" "));
const LAYOUT_EN_PAIRS = new Set([
  "_a _b _c _d _e _f _g _h _i _j _k _l _m _n _o _p _q _r _s _t _u _v _w _x _y _z a_ aa ab ac ad af ag ai aj ak al am an",
  "ap ar as at au av aw ax ay az b_ ba bc be bi bj bl bo br bs bu by c_ ca cb cc cd ce ch ci ck cl co cr cs ct cu cy d_",
  "da db dc dd de df dg di dl dm dn do dp dr ds dt du dy e_ ea eb ec ed ee ef eg eh ei ej el em en eo ep eq er es et eu",
  "ev ew ex ey f_ fa fc fe ff fi fl fo fr fs ft fu fy g_ ga ge gg gh gi gl gm gn go gr gs gt gu h_ ha he hi hm ho hr hs",
  "ht hu hy i_ ia ib ic id ie if ig ik il im in io ip ir is it iu iv ix iz j_ ja je jh jo js ju jv k_ ka kb ke kg ki kn",
  "ko ks ku l_ la lb lc ld le lf li lj lk ll lo lp lr ls lt lu lv lw ly m_ ma mb md me mg mi mj ml mm mn mo mp ms mu my",
  "n_ na nb nc nd ne nf ng ni nk nl nm nn no np nr ns nt nu nv ny o_ oa ob oc od oe of og oi oj ok ol om on oo op or os",
  "ot ou ov ow ox p_ pa pd pe pg ph pi pl pm pn po pp pr ps pt pu pv px py q_ qu r_ ra rb rc rd re rf rg rh ri rk rl rm",
  "rn ro rp rr rs rt ru rv rw ry s_ sa sb sc sd se sf sh si sk sl sm sn so sp sr ss st su sv sw sx sy t_ ta tc td te tf",
  "tg th ti tl tm tn to tp tr ts tt tu tw ty u_ ua ub uc ud ue uf ug ui ul um un up ur us ut v_ va ve vg vi vo w_ wa we",
  "wh wi wn wo wr ws ww x_ xa xc xe xi xm xp xt xy y_ ya yb yc ye yf yi yj yl ym yn yo yp ys yt yv yw z_ za ze zi"
].join(" ").split(" "));
const LAYOUT_MIN_LETTERS = 3; // «ytn» → «нет»; «ok», «jr» — нет
const LAYOUT_RU_MIN = 0.9; // русские пары почти все частые…
const LAYOUT_GAP = 0.15; // …и заметно чаще английских
const LAYOUT_SCAN = 600; // длиннее не смотреть: считается на каждую букву

/** Текст, набранный в английской раскладке, — как он выглядел бы в русской. Знак между цифрами («10.30», «7:15») не трогаем. */
function layoutConvert(text) {
  const s = String(text);
  return [...s].map((c, i) => (/[.,:;/]/.test(c) && /\d/.test(s[i - 1] ?? "") && /\d/.test(s[i + 1] ?? "") ? c : LAYOUT_MAP.get(c) ?? c)).join("");
}
/** Доля пар букв слова (с границами «_»), которые есть в таблице. */
function layoutScore(text, re, pairs) {
  let hit = 0, all = 0;
  for (const w of String(text).toLowerCase().replace(/ё/g, "е").match(re) ?? []) {
    const s = `_${w}_`;
    for (let i = 0; i < s.length - 1; i++) { all++; if (pairs.has(s.slice(i, i + 2))) hit++; }
  }
  return all ? hit / all : 0;
}
/** Русский текст, если строка явно набрана не в той раскладке; иначе null. */
function layoutGuess(text) {
  const s = String(text ?? "").slice(0, LAYOUT_SCAN);
  if (!s.trim() || /[а-яё]/i.test(s)) return null;
  if (/:\/\/|www\.|\S@\S+\.[a-z]|\.(com|ru|org|net|io|dev|me)\b/i.test(s)) return null; // ссылки и почта
  if ((s.match(/[a-z]/gi) ?? []).length < LAYOUT_MIN_LETTERS) return null;
  const ru = layoutConvert(s);
  const r = layoutScore(ru, /[а-яё]+/g, LAYOUT_RU_PAIRS), e = layoutScore(s, /[a-z]+/g, LAYOUT_EN_PAIRS);
  return r >= LAYOUT_RU_MIN && r - e >= LAYOUT_GAP ? layoutConvert(String(text)) : null;
}
/** Плашка над строкой: есть догадка — кнопка с русским текстом, щелчок заменяет текст поля. Вернёт true, если плашка видна. */
function layoutShow(box, input, onApply) {
  const fixed = layoutGuess(input.value);
  if (!fixed) {
    box.classList.add("hidden");
    box.replaceChildren();
    delete box.dataset.key;
    return false;
  }
  if (box.dataset.key !== fixed) {
    box.dataset.key = fixed;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lfix";
    b.title = "Похоже, набрано в английской раскладке. Щелчок — заменить текст (Ctrl+Z — вернуть)";
    b.setAttribute("aria-label", `Заменить на: ${fixed}`);
    b.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg><span class="lfix-k">РУ</span>';
    const t = document.createElement("span");
    t.className = "lfix-t";
    t.textContent = fixed;
    b.append(t);
    b.addEventListener("mousedown", (e) => e.preventDefault()); // фокус остаётся в строке
    b.addEventListener("click", () => layoutApply(input, fixed, onApply));
    box.replaceChildren(b);
  }
  box.classList.remove("hidden");
  return true;
}
/** Заменить текст поля так, чтобы Ctrl+Z вернул набранное (insertText идёт в историю правок поля и сам шлёт input). */
function layoutApply(input, fixed, onApply) {
  input.focus();
  input.select();
  const done = typeof document.execCommand === "function" && document.execCommand("insertText", false, fixed);
  if (!done || input.value !== fixed) {
    input.value = fixed;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }
  input.setSelectionRange(fixed.length, fixed.length);
  onApply?.(fixed);
}
