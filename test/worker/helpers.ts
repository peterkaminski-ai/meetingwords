/// <reference types="@cloudflare/vitest-pool-workers" />
import { env, SELF } from "cloudflare:test";
import type { Env } from "../../src/env";

declare module "cloudflare:test" {
  interface ProvidedEnv extends Env {}
}

export const ORIGIN = "https://mw.example.com";
const PASSWORD = "correct horse battery";

export type Reply = { status: number; body: any; raw: string; headers: Headers };

export async function call(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: unknown } = {},
): Promise<Reply> {
  const response = await SELF.fetch(`${ORIGIN}${path}`, {
    method,
    headers: { "content-type": "application/json", ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    redirect: "manual",
  });
  const raw = await response.text();
  let body: any = null;
  try {
    body = JSON.parse(raw);
  } catch {
    // Not every route answers in JSON.
  }
  return { status: response.status, body, raw, headers: response.headers };
}

let ownerToken: string | null = null;

export async function ownerHeaders(): Promise<Record<string, string>> {
  if (!ownerToken) {
    const setup = await call("POST", "/api/auth/setup", {
      body: { password: PASSWORD, confirmPassword: PASSWORD },
    });
    const login = setup.body?.ok ? setup : await call("POST", "/api/auth/login", { body: { password: PASSWORD } });
    ownerToken = login.body.token as string;
  }
  return { authorization: `Bearer ${ownerToken}` };
}

export const guest = (id: string, name = "Guest") => ({
  cookie: `mw_guest_id=${id}; mw_guest_name=${encodeURIComponent(name)}`,
});

export const ALICE = guest("alice00000000001", "Alice");
export const BOB = guest("bob0000000000002", "Bob");

export type TestDoc = { id: string; shareId: string; api: string; share: string };

export async function makeDoc(shareAccess: "none" | "view" | "comment" | "edit"): Promise<TestDoc> {
  const headers = await ownerHeaders();
  const created = await call("POST", "/api/docs", { headers, body: { title: "Plan", markdown: "one two three" } });
  const { id, shareId } = created.body.doc;
  if (shareAccess !== "none") await call("PUT", `/api/docs/${id}`, { headers, body: { shareAccess } });
  return { id, shareId, api: `/api/docs/${id}`, share: `/api/share/${shareId}` };
}

export async function ownerState(doc: TestDoc): Promise<any> {
  return (await call("GET", doc.api, { headers: await ownerHeaders() })).body;
}

/** Add a comment; returns its thread and first message id. */
export async function comment(
  doc: TestDoc,
  who: Record<string, string> | "owner",
  body = "hello",
): Promise<{ threadId: string; messageId: string }> {
  const base = who === "owner" ? doc.api : doc.share;
  const headers = who === "owner" ? await ownerHeaders() : who;
  const created = await call("POST", `${base}/threads`, { headers, body: { quote: "two", body } });
  const threadId = created.body.thread.id as string;
  const thread = created.body.threads.find((t: any) => t.id === threadId);
  return { threadId, messageId: thread.messages[0].id };
}

/** Talk to a Doc object directly, past the Worker, with chosen internal headers. */
export async function direct(
  docId: string,
  method: string,
  path: string,
  headers: Record<string, string>,
  body?: unknown,
): Promise<Response> {
  const stub = env.DOC.get(env.DOC.idFromName(docId));
  return stub.fetch(`https://do${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
