import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, type TestContext } from "node:test";
import { createApi } from "../src/api.ts";
import { issueToken } from "../src/auth.ts";
import { config } from "../src/config.ts";
import { Store, type TaskGroup } from "../src/db.ts";
import { Pipeline, type Proposal, type Reply } from "../src/pipeline.ts";

const titles = ["Записаться к стоматологу", "Сдать анализы", "Посетить терапевта"];
type Board = { tasks: { id: number; title: string; group_id: number | null }[]; task_groups: TaskGroup[] };
type Result = Awaited<ReturnType<Pipeline["decideProposal"]>>;

async function setup(t: TestContext, voice = false) {
  const listen = async (server: http.Server) => {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => { server.close(); });
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };
  if (voice) {
    const saved = { ...config.stt };
    const stt = await listen(http.createServer((req, res) => {
      req.resume();
      res.end(JSON.stringify({ text: req.url === "/audio/transcriptions" ? titles[2] : "" }));
    }));
    Object.assign(config.stt, { baseUrl: stt, apiKey: "test-stt", model: "whisper-1" });
    t.after(() => { Object.assign(config.stt, saved); });
  }
  const store = await Store.open(":memory:");
  t.after(() => store.close());
  const u = await store.ensureUser("1", "Тест", "Europe/Moscow");
  const friend = await store.ensureUser("2", "Друг", "Europe/Moscow");
  const pc = await issueToken(store, u.id, "desktop");
  const web = await issueToken(store, u.id, "web");
  const other = await issueToken(store, friend.id, "web");
  const pipeline = new Pipeline(store, async messages => {
    const text = messages.at(-1)!.content;
    return JSON.stringify({ tasks: titles.filter(title => text.includes(title)).map(title => ({ title })) });
  });
  const base = await listen(createApi({ store, pipeline }));
  async function api<T>(path: string, body?: unknown, token = pc, status = 200): Promise<T> {
    const res = await fetch(base + path, { method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const result = await res.json();
    assert.equal(res.status, status, `${path}: ${JSON.stringify(result)}`);
    return result as T;
  }
  for (const text of titles.slice(0, 2)) {
    assert.equal((await api<Reply>("/api/input", { text })).proposal, undefined);
  }
  const reply: Reply & { heard?: string } = voice
    ? await api<Reply>("/api/voice", { audio: Buffer.alloc(4000).toString("base64"), mime: "audio/webm" })
    : await api<Reply>("/api/input", { text: titles[2] });
  if (voice) assert.equal(reply.heard, titles[2]);
  const p = reply.proposal;
  assert.ok(p?.group);
  assert.equal(p.add, "Создать группу");
  assert.equal(p.group.title, "Здоровье");
  assert.equal(p.group.icon, "heart");
  assert.deepEqual([...p.group.titles].sort(), [...titles].sort());
  const path = `/api/proposals/${p.id}`;
  assert.deepEqual(await api<Proposal>(path, undefined, web), p);
  const board = async () => {
    const { task_groups, tasks } = await api<Board>("/api/tasks/all", undefined, web);
    return { task_groups, tasks: tasks.map(({ id, title, group_id }) => ({ id, title, group_id })) };
  };
  const before = await board();
  assert.equal(before.task_groups.length, 0);
  assert.equal(before.tasks.length, 3);
  assert.ok(before.tasks.every(row => row.group_id === null));
  return { api, board, before, path, preview: p.group, reply, other, web };
}

test("API: после голосового Рина предлагает группу, согласие и отмена с сайта сохраняют все три задачи", async t => {
  const { api, board, before, path, preview, reply, other, web } = await setup(t, true);
  await api(path, undefined, other, 404);
  const foreign = await api<Result>(path, { action: "add" }, other);
  assert.equal(foreign.proposal, null);
  assert.equal(foreign.done, false);
  assert.equal((await api<Proposal>(path)).status, "open");
  const result = await api<Result>(path, { action: "add", picked: [0] }, web);
  assert.ok(result.done && result.undoable && result.messageId);
  assert.notEqual(result.messageId, reply.messageId);
  assert.equal((await api<Proposal>(path)).status, "accepted");
  assert.equal((await api<Result>(path, { action: "add" })).done, false);
  const { task_groups, tasks } = await board();
  assert.equal(task_groups.length, 1);
  const [g] = task_groups;
  assert.deepEqual([g.title, g.icon, g.color], [preview.title, preview.icon, preview.color]);
  assert.equal(tasks.length, 3);
  assert.ok(tasks.every(row => row.group_id === g.id));
  await api("/api/undo", { messageId: result.messageId }, web);
  const after = await board();
  assert.deepEqual(after.task_groups, []);
  assert.deepEqual(after.tasks, before.tasks);
});

for (const action of ["decline", "expire"]) test(`API: ${action} закрывает предложение с другого устройства без группировки`, async t => {
  const { api, board, before, path, web } = await setup(t);
  await api(path, { action }, web);
  assert.equal((await api<Proposal>(path)).status, action === "decline" ? "declined" : "expired");
  assert.equal((await api<Result>(path, { action: "add" })).done, false);
  assert.deepEqual(await board(), before);
});

test("API: отметка на сайте закрывает предложение на ПК, старой кнопкой не собрать изменившийся список", async t => {
  const { api, board, before, path, web } = await setup(t);
  const id = before.tasks[0].id;
  await api(`/api/tasks/${id}`, { status: "done", if_status: "open" }, web);
  assert.equal((await api<Proposal>(path)).status, "expired");
  assert.equal((await api<Result>(path, { action: "add" })).done, false);
  const after = await board();
  assert.deepEqual(after.task_groups, []);
  assert.deepEqual(after.tasks, before.tasks.filter(row => row.id !== id));
});
