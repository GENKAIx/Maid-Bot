import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BACK_TEXT, canTakeBack, OFFER_GONE, OFFER_TEXT, offerLeft, offerPhrase, takeBackResult, type ComposeState, type Offer } from "../src/compose.ts";

// Подстановка фразы из «Возможностей» в общую строку ввода (решение владельца 07.12.2026): только в свободную строку,
// набранное не затирается, сама фраза не отправляется; человеку сказано, что вышло.

const free: ComposeState = { text: "", pictures: 0, recording: false, busy: false };

test("фраза встаёт только в свободную строку: набранное, картинки, запись голоса и отправка не трогаются", () => {
  assert.equal(offerPhrase(free, "купить хлеб"), "placed");
  assert.equal(offerPhrase({ ...free, text: "   " }, "купить хлеб"), "placed", "пробелы — это пусто");
  assert.equal(offerPhrase({ ...free, text: "позвонить маме" }, "купить хлеб"), "taken", "набранное не затирается");
  assert.equal(offerPhrase({ ...free, text: "купить хлеб" }, "купить хлеб"), "same", "та же фраза — уже стоит");
  assert.equal(offerPhrase({ ...free, text: "купить хлеб и молоко" }, "купить хлеб"), "taken", "поправленная фраза — уже своя");
  assert.equal(offerPhrase({ ...free, pictures: 1 }, "купить хлеб"), "pictures", "приложена картинка");
  assert.equal(offerPhrase({ ...free, recording: true }, "купить хлеб"), "recording", "идёт запись голоса");
  assert.equal(offerPhrase({ ...free, busy: true }, "купить хлеб"), "busy", "идёт отправка");
  assert.equal(offerPhrase(null, "купить хлеб"), "away", "строки ввода нет");
});

test("строка занята без текста — плашка называет настоящую причину, а не «уже есть текст»", () => {
  // Текста в строке нет: запись голоса, картинка без подписи, распознаётся голосовое. Про текст и «сотрите» — ни слова.
  const cases: [Partial<ComposeState>, Offer, RegExp][] = [
    [{ recording: true }, "recording", /запись голоса/],
    [{ pictures: 2 }, "pictures", /картинка/],
    [{ busy: true }, "busy", /отправка/],
  ];
  for (const [state, why, word] of cases) {
    const got = offerPhrase({ ...free, ...state }, "купить хлеб");
    assert.equal(got, why);
    assert.match(OFFER_TEXT[got], word);
    assert.doesNotMatch(OFFER_TEXT[got], /есть текст|сотрите/, OFFER_TEXT[got]);
  }
  // «Уже есть текст» — только когда текст в строке и правда есть.
  for (const state of [free, { ...free, text: "  " }, { ...free, recording: true }, { ...free, pictures: 1 }, { ...free, busy: true }]) {
    assert.notEqual(offerPhrase(state, "купить хлеб"), "taken");
  }
  // Запись голоса и отправка важнее набранного: поля ввода в это время нет или оно ждёт ответа.
  assert.equal(offerPhrase({ text: "позвонить маме", pictures: 1, recording: true, busy: false }, "купить хлеб"), "recording");
  assert.equal(offerPhrase({ text: "позвонить маме", pictures: 0, recording: false, busy: true }, "купить хлеб"), "busy");
  // Ни одна причина «занято» фразу в строку не кладёт: Composer пишет текст только при placed и same.
  const texts = new Set(Object.values(OFFER_TEXT));
  assert.equal(texts.size, Object.keys(OFFER_TEXT).length, "у каждого исхода свой текст");
});

test("«Отменить» убирает фразу, только пока её не правили", () => {
  assert.equal(canTakeBack({ ...free, text: "купить хлеб" }, "купить хлеб"), true);
  assert.equal(canTakeBack({ ...free, text: "купить хлеб и молоко" }, "купить хлеб"), false);
  assert.equal(canTakeBack(free, "купить хлеб"), false);
  assert.equal(canTakeBack({ ...free, text: "купить хлеб", busy: true }, "купить хлеб"), false, "уже отправляется");
  assert.equal(canTakeBack(null, "купить хлеб"), false);
});

test("«Отменить» после отправки не говорит «фразу изменили»: три исхода, у каждого свой текст", () => {
  const p = "купить хлеб";
  assert.equal(takeBackResult({ ...free, text: p }, p), "removed", "в строке ровно фраза");
  assert.equal(takeBackResult({ ...free, text: ` ${p} ` }, p), "removed", "пробелы по краям не в счёт");
  assert.equal(takeBackResult({ ...free, text: "купить хлеб и молоко" }, p), "changed", "фразу правили");
  assert.equal(takeBackResult({ ...free, text: "позвонить маме" }, p), "changed", "в строке другое");
  assert.equal(takeBackResult({ ...free, text: p, busy: true }, p), "gone", "фраза отправляется");
  assert.equal(takeBackResult(free, p), "gone", "отправлена (строка очищена) или стёрта");
  assert.equal(takeBackResult({ ...free, text: "  " }, p), "gone");
  assert.equal(takeBackResult(null, p), "gone", "строки ввода нет");
  assert.equal(takeBackResult({ ...free, text: "что-то" }, ""), "changed", "пустую фразу убрать нельзя");
  // Строку чистит только removed.
  for (const s of [free, { ...free, text: p }, { ...free, text: p, busy: true }, { ...free, text: "иное" }, null]) {
    assert.equal(canTakeBack(s, p), takeBackResult(s, p) === "removed");
  }
  assert.match(BACK_TEXT.removed, /убрана/);
  assert.match(BACK_TEXT.changed, /изменили/);
  assert.match(BACK_TEXT.gone, /уже нет/);
  assert.doesNotMatch(BACK_TEXT.gone, /изменили|отменена|запись отмен/, "отправленную фразу не называем изменённой и запись не «отменяем»");
  for (const t of Object.values(BACK_TEXT)) assert.ok(/\.$/.test(t) && !/\b(ты|тебе|твой)\b/i.test(t), t);
});

test("плашка с «Отменить» снимается, когда фраза ушла из строки: отправили, стёрли или поправили", () => {
  const p = "купить хлеб";
  assert.equal(offerLeft({ ...free, text: p }, p), false, "фраза стоит — плашка остаётся");
  assert.equal(offerLeft({ ...free, text: p, busy: true }, p), true, "нажали Enter");
  assert.equal(offerLeft(free, p), true, "строка очищена после ответа или стёрта");
  assert.equal(offerLeft({ ...free, text: "купить хлеб и" }, p), true, "поправили");
  assert.equal(offerLeft(free, ""), false, "ничего не подставляли — сообщать не о чем");
  assert.equal(offerLeft({ ...free, text: "своё" }, ""), false);
  assert.equal(OFFER_GONE, "maid:offer-gone");
});

test("человеку сказано, что вышло: на «вы» или безлично, без обещания отправить", () => {
  for (const t of Object.values(OFFER_TEXT)) {
    assert.ok(t.length > 15 && /\.$/.test(t), t);
    assert.doesNotMatch(t, /отправлен|записал/i, t);
  }
  assert.match(OFFER_TEXT.placed, /Отправите вы сами/);
  assert.match(OFFER_TEXT.taken, /уже есть текст/);
});

test("строка ввода: offer не затирает набранное и не отправляет; заготовки, заменяющей набранное (prefill), больше нет", () => {
  const src = readFileSync(new URL("../src/Composer.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.doesNotMatch(src, /prefill/, "prefill никто не вызывал и он затирал набранное — убран");
  assert.match(src, /export function offer\(text: string\): Offer/);
  assert.match(src, /export function takeBack\(text: string\): Back/);
  assert.match(src, /return ask\.took \?\? "gone";/, "строки ввода нет — убирать нечего");
  // Обработчик читает свежее состояние строки и кладёт фразу только при placed/same.
  assert.match(src, /now\.current = \{ text, pictures: pictures\.length, recording, busy \};/);
  assert.match(src, /d\.result = offerPhrase\(now\.current, d\.text\);\n\s*if \(d\.result !== "placed" && d\.result !== "same"\) return;\n\s*if \(d\.result === "placed"\) offered\.current = d\.text;\n\s*setText\(d\.text\);/);
  const put = src.slice(src.indexOf("const put = (e: Event) =>"), src.indexOf('window.addEventListener("maid:compose", put);'));
  assert.doesNotMatch(put, /send\(|post\(/, "подстановка ничего не отправляет");
  // «Отменить»: исход считает чистая функция, строка чистится только при removed.
  assert.match(put, /d\.took = takeBackResult\(now\.current, d\.text\);\n\s*if \(d\.took !== "removed"\) return;\n\s*offered\.current = "";\n\s*setText\(""\);/);
  // Событие без объекта (прежняя строковая заготовка) строку не трогает.
  assert.match(put, /if \(!d \|\| typeof d !== "object"\) return;/);
  assert.equal((put.match(/setText\(/g) ?? []).length, 2, "текст меняют только подстановка и её отмена");
  // Фраза ушла из строки — экрану уходит OFFER_GONE (условие — чистая offerLeft), один раз на подстановку.
  assert.match(put, /if \(d\.result === "placed"\) offered\.current = d\.text;/);
  assert.match(src, /if \(!offerLeft\(now\.current, offered\.current\)\) return;\n\s*offered\.current = "";\n\s*window\.dispatchEvent\(new Event\(OFFER_GONE\)\);\n\s*\}, \[text, busy\]\);/);
});
