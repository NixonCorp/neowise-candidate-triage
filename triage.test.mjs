import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createApp } from "./server.mjs";

const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

let server;
let base;

before(async () => {
  server = createApp();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve, reject) => {
  server.close((error) => (error ? reject(error) : resolve()));
}));

async function triage(body, { raw = false } = {}) {
  const response = await fetch(`${base}/api/triage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: raw ? body : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("пустой, нестроковый и битый ввод отклоняются", async () => {
  const cases = [
    { text: "" },
    { text: "   " },
    { text: null },
    { text: 12 },
    {},
    [],
    null,
  ];
  for (const payload of cases) {
    const result = await triage(payload);
    assert.equal(result.status, 400, JSON.stringify(payload));
    assert.deepEqual(result.body, { status: "invalid_input" });
  }
  const broken = await triage("{", { raw: true });
  assert.equal(broken.status, 400);
  assert.deepEqual(broken.body, { status: "invalid_input" });
});

test("таймаут модели возвращает ручной разбор и не ждёт имитатор", async () => {
  const started = Date.now();
  const result = await triage({ text: "Посылка [timeout] не приехала" });
  const elapsed = Date.now() - started;
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, MANUAL_REVIEW);
  assert.ok(elapsed < 1000, `ожидание ${elapsed} мс`);
});

test("ошибка и некорректный ответ модели уходят в ручной разбор", async () => {
  for (const text of [
    "сервис [error] недоступен",
    "ответ [bad-json] сломан",
    "хочу [bad-topic] возврат",
    "черновик [empty-draft] пустой",
  ]) {
    const result = await triage({ text });
    assert.equal(result.status, 200, text);
    assert.deepEqual(result.body, MANUAL_REVIEW);
  }
});

test("обычная заявка возвращает тему и непустой черновик", async () => {
  const delivery = await triage({ text: "Когда будет доставка?" });
  assert.equal(delivery.status, 200);
  assert.equal(delivery.body.status, "ready");
  assert.equal(delivery.body.topic, "delivery");
  assert.equal(typeof delivery.body.draft, "string");
  assert.ok(delivery.body.draft.trim().length > 0);

  const pricing = await triage({ text: "Какая цена доставки?" });
  assert.equal(pricing.body.topic, "pricing");

  const other = await triage({ text: "Нужен звонок менеджера" });
  assert.equal(other.body.topic, "other");
});
