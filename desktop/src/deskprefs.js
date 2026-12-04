// Настройки виджета в учётной записи (пачка 9 ревью, И-02, решение 64): вид и поведение виджета, горячие клавиши, список игр и
// список «Не считать» учёта времени (skip, И-03: ставится на сайте в «Обзор → Компьютер») хранятся на сервере (GET/POST /api/desktop/prefs, server/src/deskprefs.ts) и сами приходят на новый ПК после входа.
// Только на этом ПК (сюда не входят): место окна, монитор, высота панели, «виджет на экране» (widget.show), автозапуск, адрес
// сервера, вход, учёт времени и согласие на него (tracker.enabled, tracker.consent), «погода утром» (переезжает в «Персонализацию»).
// Каталог 05, «Настройки виджета в учётной записи».
//
// Состояние — в settings.json, settings.prefsSync = { user, rev, pending, bases }: чей аккаунт, какую правку сервера (rev) видели
// последней, какие ключи поменяли здесь, а на сервер ещё не отправили (pending: правка без связи переживает перезапуск), и какую
// rev знали, когда ключ поменяли (bases: пока правка ждёт, ПК берёт с сервера другие ключи и rev растёт — сверка этого ключа идёт
// по той, что была при правке, иначе правка без связи затёрла бы более новую с другого ПК).
//  - Запуск и вход: pull — взять с сервера. Этот аккаунт здесь впервые: на сервере пусто — один раз отправить свои (миграция
//    нынешних настроек), есть — взять серверные.
//  - Правка здесь (mark): ключ в pending, через PUSH_WAIT_MS — POST с base = rev; ответ сервера — итог: ключ, который на сервере
//    меняли позже base (на другом ПК), остаётся серверным (kept) — правка без связи не затирает более новую.
//  - Правка на другом ПК: GET /api/sync (опрос виджета) несёт wp — номер правки на сервере; больше нашего — pull.
//  - Нет связи: pending ждёт; повтор через RETRY_MS и при каждом опросе /api/sync.
const PUSH_WAIT_MS = 1500;
const RETRY_MS = 60_000;
/** Опрос /api/sync идёт из виджета; виджет выключен — main сам сверяется раз в CHECK_MS. */
const CHECK_MS = 5 * 60_000;
/** Ключи settings.widget, которые не уходят в учётную запись. */
const LOCAL_WIDGET = ["show", "weatherMorning"];

const KEY_FIELDS = ["quick", "grab"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * @param {{ settings: () => any, api: (method: string, p: string, body?: any) => Promise<any>, save: () => boolean,
 *   widgetOk: Record<string, (v: any) => boolean>, takeKeys: (next: { quick?: string, grab?: string }) => void,
 *   applied: (keys: string[]) => void, log?: (...a: any[]) => void, timers?: { setTimeout: any, clearTimeout: any } }} o
 */
function createDeskPrefs(o) {
  const log = o.log ?? (() => {});
  const T = o.timers ?? { setTimeout, clearTimeout };
  const widgetKeys = Object.keys(o.widgetOk).filter((k) => !LOCAL_WIDGET.includes(k));
  const KEYS = [...widgetKeys, "keys", "games", "skip"];
  const st = () => {
    const s = o.settings();
    const p = isObj(s.prefsSync) ? s.prefsSync : (s.prefsSync = {});
    // Тот же объект, что в настройках (правили руками — поля к норме на месте): ссылка на него не устаревает.
    if (!Number.isInteger(p.user)) p.user = null;
    if (!(Number.isInteger(p.rev) && p.rev >= 0)) p.rev = 0;
    p.pending = Array.isArray(p.pending) ? p.pending.filter((k) => KEYS.includes(k)) : [];
    const b = isObj(p.bases) ? p.bases : {};
    p.bases = Object.fromEntries(p.pending.map((k) => [k, Number.isInteger(b[k]) && b[k] >= 0 && b[k] <= p.rev ? b[k] : p.rev]));
    // Какие сочетания поменяли здесь (keys ждёт отправки): уходят только они — сочетание, пришедшее с другого ПК и здесь не взятое
    // (занято, keysNote), не затирает на сервере выбор того ПК, когда здесь меняют другое. Пусто при keys в pending — оба (миграция).
    p.keyFields = p.pending.includes("keys") && Array.isArray(p.keyFields) ? KEY_FIELDS.filter((f) => p.keyFields.includes(f)) : [];
    return p;
  };
  /** Значение ключа учётной записи в настройках этого ПК (undefined — не задано, действует умолчание виджета). */
  const valueOf = (k) => {
    const s = o.settings();
    if (k === "keys") return { quick: s.keys.quick, grab: s.keys.grab };
    if (k === "games") return [...(s.tracker.games ?? [])];
    if (k === "skip") return [...(s.tracker.skip ?? [])];
    return s.widget[k];
  };
  const snapshot = () => Object.fromEntries(KEYS.map((k) => [k, valueOf(k)]));
  /** Что уходит на сервер по ключу k: у keys — только сочетания, поменянные здесь (p.keyFields; пусто — оба). */
  const outOf = (p, k) => {
    const v = valueOf(k);
    if (k !== "keys" || !p.keyFields.length) return v;
    return Object.fromEntries(p.keyFields.map((f) => [f, v[f]]));
  };
  /** Годится ли значение с сервера для этого ПК (сервер проверяет то же; здесь — на случай старой или чужой версии). */
  const fits = (k, v) => {
    if (k === "games" || k === "skip") return Array.isArray(v) && v.every((g) => typeof g === "string" && g.trim());
    if (k === "keys") return isObj(v) && Object.entries(v).every(([n, x]) => ["quick", "grab"].includes(n) && typeof x === "string");
    return Boolean(o.widgetOk[k]?.(v));
  };

  let pushTimer = null, retryTimer = null;
  let running = null, again = false, off = false;
  /** Взять значения с сервера; pending (поменяли здесь, ещё не ушло) не трогать. */
  function take(prefs, skip) {
    const s = o.settings();
    const changed = [];
    for (const k of KEYS) {
      if (skip.includes(k) || !(k in (prefs ?? {}))) continue;
      const v = prefs[k];
      if (!fits(k, v)) continue;
      if (k === "keys") {
        const was = valueOf("keys");
        o.takeKeys(v);
        if (!same(was, valueOf("keys"))) changed.push(k);
        continue;
      }
      const next = k === "sections" ? { ...s.widget.sections, ...v } : k === "games" || k === "skip" ? v.map((g) => g.trim()) : v;
      if (same(valueOf(k), next)) continue;
      if (k === "games" || k === "skip") s.tracker = { ...s.tracker, [k]: next };
      else s.widget = { ...s.widget, [k]: next };
      changed.push(k);
    }
    return changed;
  }
  function finish(changed) {
    o.save();
    if (changed.length) {
      log("настройки виджета с сервера:", changed.join(", "));
      o.applied(changed);
    }
  }
  /** POST правки: ответ сервера; "bad" — сервер отказал по существу (400); "fail" — нет связи (повтор позже). */
  async function post(p, sent) {
    try {
      return await o.api("POST", "/api/desktop/prefs", { base: p.rev, bases: Object.fromEntries(Object.keys(sent).map((k) => [k, p.bases[k] ?? p.rev])), prefs: sent });
    } catch (e) {
      if (e?.status === 400) { log("настройки виджета: сервер не принял —", e.message); return "bad"; }
      log("настройки виджета не ушли на сервер:", e?.message ?? e, "— пробую позже");
      retrySoon();
      return "fail";
    }
  }
  /** Ответ сервера на отправленное sent — итог: ушедшее снять с pending, взять серверные значения прочих ключей. */
  function accepted(sent, r) {
    const now = st();
    // Поменяли ещё раз, пока шёл запрос, — ключ остаётся в pending (уйдёт следующим).
    now.pending = now.pending.filter((k) => !(k in sent) || !same(sent[k], outOf(now, k)));
    if (!now.pending.includes("keys")) now.keyFields = [];
    // Поменяли ещё раз, пока шёл запрос: принятая сервером правка — уже своя, новая base — r.rev; не принятая (kept) — прежняя.
    const kept = Array.isArray(r.kept) ? r.kept : [];
    now.bases = Object.fromEntries(now.pending.map((k) => [k, k in sent && !kept.includes(k) ? r.rev : now.bases[k]]));
    if (kept.length) log("настройки виджета: на сервере новее —", kept.join(", "));
    now.rev = r.rev;
    finish(take(r.prefs, now.pending));
  }
  /** Ключ, который сервер не берёт (400), остаётся только на этом ПК: из pending — вон, повторять вечно незачем. */
  function drop(keys) {
    const p = st();
    p.pending = p.pending.filter((k) => !keys.includes(k));
    p.bases = Object.fromEntries(p.pending.map((k) => [k, p.bases[k]]));
    if (!p.pending.includes("keys")) p.keyFields = [];
    o.save();
  }
  async function push() {
    const p = st();
    if (!p.pending.length || p.user === null) return true;
    const sent = Object.fromEntries(p.pending.map((k) => [k, outOf(p, k)]).filter(([, v]) => v !== undefined));
    const r = await post(p, sent);
    if (r === "fail") return false;
    if (r === "bad") {
      const names = Object.keys(sent);
      // Один негодный ключ (сочетание, набранное руками, значение из правленного руками settings.json) не должен утянуть всю
      // пачку — при первом входе это вся миграция настроек ПК: по одному, негодный остаётся только здесь, остальные уходят.
      if (names.length < 2) { drop(names); return true; }
      for (const k of names) {
        const now = st();
        if (!now.pending.includes(k)) continue;
        const one = { [k]: outOf(now, k) };
        const r1 = await post(now, one);
        if (r1 === "fail") return false;
        if (r1 === "bad") { drop([k]); continue; }
        if (!r1 || !Number.isInteger(r1.rev)) return false;
        accepted(one, r1);
      }
      if (st().pending.length) schedule();
      return true;
    }
    if (!r || !Number.isInteger(r.rev)) return false;
    accepted(sent, r);
    if (st().pending.length) schedule();
    return true;
  }
  async function pull() {
    const s = o.settings();
    if (!s.token && !s.tokenEnc) return false;
    let r;
    try {
      r = await o.api("GET", "/api/desktop/prefs");
    } catch (e) {
      // Старый сервер без ручки (404): до перезапуска не спрашивать.
      if (e?.status === 404) { off = true; return false; }
      if (e?.status !== 401) log("настройки виджета не пришли с сервера:", e?.message ?? e);
      if (st().pending.length) retrySoon();
      return false;
    }
    if (!r || !Number.isInteger(r.user) || !Number.isInteger(r.rev)) return false;
    const p = st();
    if (p.user !== r.user) {
      // Этот аккаунт на этом ПК впервые (или вошли в другой): на сервере пусто — отправить свои один раз; есть — взять серверные.
      p.user = r.user;
      p.rev = r.rev;
      p.bases = {};
      p.keyFields = [];
      if (r.rev === 0) {
        const mine = snapshot();
        p.pending = KEYS.filter((k) => mine[k] !== undefined);
        p.bases = Object.fromEntries(p.pending.map((k) => [k, 0]));
        log("настройки виджета: на сервере пусто — отправляю с этого ПК");
        o.save();
      } else {
        p.pending = [];
        finish(take(r.prefs, []));
      }
    } else if (r.rev > p.rev) {
      p.rev = r.rev;
      finish(take(r.prefs, p.pending));
    }
    return p.pending.length ? push() : true;
  }
  /** Сверка: одна за раз; попросили во время — ещё одна после. */
  function sync() {
    if (off) return Promise.resolve(false);
    if (running) { again = true; return running; }
    running = pull().catch((e) => { log("настройки виджета:", e?.message ?? e); return false; }).finally(() => {
      running = null;
      if (again) { again = false; void sync(); }
    });
    return running;
  }
  function schedule(ms = PUSH_WAIT_MS) {
    T.clearTimeout(pushTimer);
    pushTimer = T.setTimeout(() => { pushTimer = null; void sync(); }, ms);
  }
  function retrySoon() {
    if (retryTimer) return;
    retryTimer = T.setTimeout(() => { retryTimer = null; void sync(); }, RETRY_MS);
  }
  let syncSeenAt = 0;
  return {
    KEYS,
    sync,
    /** Поменяли здесь: fn меняет настройки; ключи учётной записи, что от этого поменялись, — в pending и на сервер. */
    edit(fn) {
      const before = snapshot();
      const out = fn();
      const after = snapshot();
      const keyed = KEY_FIELDS.filter((f) => before.keys?.[f] !== after.keys?.[f]).map((f) => `keys.${f}`);
      this.mark([...KEYS.filter((k) => k !== "keys" && !same(before[k], after[k])), ...keyed]);
      return out;
    },
    /** Поменяли здесь ключи keys (уже записаны в настройки) — в pending и на сервер. Сочетание — «keys.quick» / «keys.grab»
     *  (уйдёт только оно); просто «keys» — оба. */
    mark(keys) {
      const fields = keys.filter((k) => /^keys\.(quick|grab)$/.test(k)).map((k) => k.slice(5));
      const changed = [...new Set(keys.map((k) => (k.startsWith("keys.") ? "keys" : k)).filter((k) => KEYS.includes(k)))];
      if (!changed.length) return;
      const p = st();
      // Ключ уже ждёт отправки — его base прежняя: правку с сервера он ещё не видел.
      for (const k of changed) if (!p.pending.includes(k)) p.bases[k] = p.rev;
      if (changed.includes("keys")) {
        // «keys» без поля — оба; поле — к уже ждущим (если keys уже ждёт «оба» — так и остаётся).
        const all = !fields.length || (p.pending.includes("keys") && !p.keyFields.length);
        p.keyFields = all ? [] : KEY_FIELDS.filter((f) => fields.includes(f) || p.keyFields.includes(f));
      }
      p.pending = [...new Set([...p.pending, ...changed])];
      o.save();
      schedule();
    },
    /** Ответ GET /api/sync (опрос виджета): wp — номер правки на сервере. */
    seen(wp) {
      syncSeenAt = Date.now();
      if (!Number.isInteger(wp)) return;
      const p = st();
      if (p.user === null || wp > p.rev || p.pending.length) void sync();
    },
    /** Раз в CHECK_MS (main): виджет не опрашивал — сверка сама. */
    tick() { if (Date.now() - syncSeenAt >= CHECK_MS) void sync(); },
    /** Вышли или вошли в другой аккаунт: незаконченное — не в чужой аккаунт. */
    forget() { const p = st(); p.user = null; p.rev = 0; p.pending = []; p.bases = {}; p.keyFields = []; },
  };
}

module.exports = { createDeskPrefs, LOCAL_WIDGET, PUSH_WAIT_MS, RETRY_MS, CHECK_MS };
