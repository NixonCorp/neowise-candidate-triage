import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const TOPICS = new Set(["delivery", "pricing", "other"]);
const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };
const MODEL_TIMEOUT_MS = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim() !== "";
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function classifyWithinDeadline(text) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MODEL_TIMEOUT_MS);
  try {
    return await classify(text, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export function createApp() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch {
      if (!response.headersSent) json(response, 500, { status: "server_error" });
    }
  });
}

async function handleTriage(request, response) {
  let payload;
  try {
    payload = await readJson(request);
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }

  if (
    payload === null ||
    typeof payload !== "object" ||
    Array.isArray(payload) ||
    !isNonEmptyString(payload.text)
  ) {
    return json(response, 400, { status: "invalid_input" });
  }

  try {
    const raw = await classifyWithinDeadline(payload.text);
    const result = JSON.parse(raw);
    const topic = result?.topic;
    const draft = result?.draft;
    if (!TOPICS.has(topic) || !isNonEmptyString(draft)) {
      return json(response, 200, MANUAL_REVIEW);
    }
    return json(response, 200, { status: "ready", topic, draft });
  } catch {
    return json(response, 200, MANUAL_REVIEW);
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  createApp().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
