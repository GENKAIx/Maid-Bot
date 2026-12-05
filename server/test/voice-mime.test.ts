import assert from "node:assert/strict";
import test from "node:test";
import { isOpusMime, VOICE_BYTES_PER_SEC, voiceSeconds } from "../src/voice.ts";

// В регулярке isOpusMime вместо \b стоял управляющий байт 0x08: webm и ogg не считались Opus, и голос с сайта и виджета
// при названной длительности оценивался по 16 КБ/с вместо 4 КБ/с — занизить длительность было можно.

test("isOpusMime: webm и ogg (с параметрами и в любом регистре) — Opus, остальное — нет", () => {
  for (const m of ["audio/webm", "audio/ogg", "audio/webm;codecs=opus", "audio/webm; codecs=opus", "AUDIO/OGG", " audio/Ogg ;codecs=opus "]) {
    assert.equal(isOpusMime(m), true, m);
  }
  for (const m of ["audio/mp4", "audio/mpeg", "audio/wav", "audio/x-wav", "audio/webmx", "audio/ogg-x", "video/webm", "", "webm"]) {
    assert.equal(isOpusMime(m), false, m);
  }
});

test("voiceSeconds с isOpusMime: для webm занизить длительность нельзя, для mp3 — прежняя граница", () => {
  const bytes = 60 * VOICE_BYTES_PER_SEC; // минута Opus при 32 кбит/с
  assert.equal(voiceSeconds(bytes, 1, isOpusMime("audio/webm;codecs=opus")), 60);
  assert.equal(voiceSeconds(bytes, 1, isOpusMime("audio/mpeg")), 15);
});
