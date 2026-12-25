import { describe, expect, it } from "vitest";
import { ALICE, call, comment, direct, makeDoc, ownerHeaders, ownerState } from "./helpers";

// Ids that are not ids: each would name a different internal route, or none,
// if it were pasted into a path unchecked.
const BAD_IDS = [
  "..%2Fdoc",
  "..%2fdoc",
  "%2e%2e%2fdoc",
  "%2E%2E%2Fdoc",
  "..%5Cdoc",
  "x%2F..%2F..%2Fdoc",
  "..%2Fdoc%3F",
  "..%2Fdoc%23",
  "..%2Fedit%3F",
  "..%2Finit%3F",
  "..%2Fthreads%3F",
  "%252e%252e%252fdoc",
  "..%252Fdoc",
  ".%09.%2Fdoc",
  "%0A..%2Fdoc",
  "ABC",
  "abc%00",
  "abc%0A",
  "%EF%BC%8E%EF%BC%8E%EF%BC%8Fdoc",
  "%20",
  "abc%3Fx=1",
];

describe("ids in the path", () => {
  for (const surface of ["share", "owner"] as const) {
    it(`rejects a malformed thread or message id on ${surface} routes`, async () => {
      const doc = await makeDoc("edit");
      const base = surface === "share" ? doc.share : doc.api;
      const headers = surface === "share" ? ALICE : await ownerHeaders();
      const before = await ownerState(doc);
      const body = { edits: [{ append: " CHANGED" }], title: "CHANGED", markdown: "CHANGED", resolved: true, body: "x", quote: "two" };
      for (const id of BAD_IDS) {
        const replies = [
          await call("POST", `${base}/threads/${id}/replies`, { headers, body }),
          await call("PATCH", `${base}/threads/${id}`, { headers, body }),
          await call("DELETE", `${base}/threads/${id}`, { headers }),
          await call("PATCH", `${base}/messages/${id}`, { headers, body }),
          await call("DELETE", `${base}/messages/${id}`, { headers }),
        ];
        expect(replies.map((r) => r.status), id).toEqual([404, 404, 404, 404, 404]);
        expect(await ownerState(doc), id).toEqual(before);
      }
    });
  }

  it("keeps a comment link to comments", async () => {
    const doc = await makeDoc("comment");
    const before = await ownerState(doc);
    await call("DELETE", `${doc.share}/threads/..%2Fdoc`);
    await call("DELETE", `${doc.share}/messages/..%2Fdoc`);
    await call("POST", `${doc.share}/threads/..%2Fedit%3F/replies`, { body: { edits: [{ append: " X" }] } });
    expect(await ownerState(doc)).toEqual(before);
  });
});

const guestAt = (access: string) => ({ "x-mw-role": "guest", "x-mw-access": access });
const OWNER = { "x-mw-role": "owner", "x-mw-access": "owner" };

describe("the document's own access check", () => {
  const cases: Array<[string, string, unknown, string[]]> = [
    ["PUT", "/doc", { title: "CHANGED", markdown: "CHANGED" }, ["view", "comment", "edit"]],
    ["DELETE", "/doc", undefined, ["view", "comment", "edit"]],
    ["POST", "/edit", { edits: [{ append: " CHANGED" }] }, ["view", "comment"]],
    ["POST", "/threads", { quote: "two", body: "hi" }, ["view"]],
  ];
  const context = { "x-mw-guest-id": "alice00000000001", "x-mw-guest-name": "Alice" };

  for (const [method, path, body, denied] of cases) {
    it(`${method} ${path} needs the right access`, async () => {
      const doc = await makeDoc("edit");
      const before = await ownerState(doc);
      const attempts: Record<string, string>[] = [
        {},
        { "x-mw-role": "owner" },
        { "x-mw-access": "owner" },
        { "x-mw-role": "guest" },
        { "x-mw-role": "Owner", "x-mw-access": "owner" },
        ...["none", "owner", "", "EDIT", "constructor", "__proto__"].map(guestAt),
        ...denied.map(guestAt),
      ];
      for (const headers of attempts) {
        const response = await direct(doc.id, method, path, { ...context, ...headers }, body);
        expect(response.status, JSON.stringify(headers)).toBe(403);
        await response.text();
      }
      expect(await ownerState(doc)).toEqual(before);
    });
  }

  it("thread and message changes need comment access", async () => {
    const doc = await makeDoc("comment");
    const { threadId, messageId } = await comment(doc, ALICE);
    const before = await ownerState(doc);
    for (const access of ["none", "view", "owner"]) {
      const headers = { ...context, ...guestAt(access) };
      for (const [method, path] of [
        ["POST", `/threads/${threadId}/replies`],
        ["PATCH", `/threads/${threadId}`],
        ["DELETE", `/threads/${threadId}`],
        ["PATCH", `/messages/${messageId}`],
        ["DELETE", `/messages/${messageId}`],
      ]) {
        const response = await direct(doc.id, method, path, headers, method === "DELETE" ? undefined : { body: "x", resolved: true });
        expect(response.status, `${access} ${method} ${path}`).toBe(403);
        await response.text();
      }
    }
    expect(await ownerState(doc)).toEqual(before);
  });

  it("only the owner role can create a document", async () => {
    const body = { id: "fresh", shareId: "freshshare", markdown: "x" };
    for (const headers of [{}, guestAt("edit"), guestAt("owner")] as Record<string, string>[]) {
      const response = await direct("fresh", "POST", "/init", headers, body);
      expect(response.status).toBe(403);
      await response.text();
    }
    expect((await direct("fresh", "POST", "/init", OWNER, body)).status).toBe(200);
  });

  it("reading needs an access level too", async () => {
    const doc = await makeDoc("view");
    for (const path of ["/state", "/read", "/changes?since=0"]) {
      const bare = await direct(doc.id, "GET", path, {});
      expect(bare.status, path).toBe(403);
      await bare.text();
      const viewer = await direct(doc.id, "GET", path, guestAt("view"));
      expect(viewer.status, path).toBe(200);
      await viewer.text();
    }
  });
});

describe("what each link can still do", () => {
  it("a view link reads and nothing else", async () => {
    const doc = await makeDoc("view");
    const { threadId } = await comment(doc, "owner");
    expect((await call("GET", doc.share)).body.doc.markdown).toBe("one two three");
    expect((await call("GET", `${doc.share}/rendered`)).body.html).toContain("one two three");
    expect((await call("GET", `${doc.share}/changes?since=0`)).status).toBe(200);
    expect((await call("GET", `/s/${doc.shareId}?format=md`)).raw).toBe("one two three");
    expect((await call("POST", `${doc.share}/threads`, { headers: ALICE, body: { quote: "two", body: "x" } })).status).toBe(403);
    expect((await call("POST", `${doc.share}/threads/${threadId}/replies`, { headers: ALICE, body: { body: "x" } })).status).toBe(403);
    expect((await call("POST", `${doc.share}/edit`, { headers: ALICE, body: { edits: [{ append: "x" }] } })).status).toBe(403);
  });

  it("a comment link comments, replies, resolves, edits and deletes its own", async () => {
    const doc = await makeDoc("comment");
    const { threadId, messageId } = await comment(doc, ALICE, "first");
    const reply = await call("POST", `${doc.share}/threads/${threadId}/replies`, { headers: ALICE, body: { body: "second" } });
    expect(reply.status).toBe(200);
    expect((await call("PATCH", `${doc.share}/messages/${messageId}`, { headers: ALICE, body: { body: "first, edited" } })).status).toBe(200);
    expect((await call("PATCH", `${doc.share}/threads/${threadId}`, { headers: ALICE, body: { resolved: true } })).status).toBe(200);
    let [thread] = (await ownerState(doc)).threads;
    expect(thread.resolved).toBe(true);
    expect(thread.messages.map((m: any) => m.body)).toEqual(["first, edited", "second"]);
    for (const message of thread.messages) {
      expect((await call("DELETE", `${doc.share}/messages/${message.id}`, { headers: ALICE })).status).toBe(200);
    }
    expect((await ownerState(doc)).threads).toEqual([]);
    expect((await call("POST", `${doc.share}/edit`, { headers: ALICE, body: { edits: [{ append: "x" }] } })).status).toBe(403);
  });

  it("an edit link edits text and title, and comments", async () => {
    const doc = await makeDoc("edit");
    expect((await call("POST", `${doc.share}/edit`, { body: { edits: [{ append: " four" }], title: "New" } })).status).toBe(200);
    const state = await ownerState(doc);
    expect(state.doc.markdown).toContain("four");
    expect(state.doc.title).toBe("New");
    expect((await comment(doc, ALICE)).threadId).toMatch(/^[a-z0-9]+$/);
  });

  it("the owner does everything, on anyone's comments", async () => {
    const doc = await makeDoc("comment");
    const headers = await ownerHeaders();
    const { threadId, messageId } = await comment(doc, ALICE);
    expect((await call("POST", `${doc.api}/threads/${threadId}/replies`, { headers, body: { body: "r" } })).status).toBe(200);
    expect((await call("PATCH", `${doc.api}/threads/${threadId}`, { headers, body: { resolved: true } })).status).toBe(200);
    expect((await call("PATCH", `${doc.api}/messages/${messageId}`, { headers, body: { body: "tidied" } })).status).toBe(200);
    expect((await call("DELETE", `${doc.api}/messages/${messageId}`, { headers })).status).toBe(200);
    expect((await call("DELETE", `${doc.api}/threads/${threadId}`, { headers })).status).toBe(200);
    expect((await call("POST", `${doc.api}/edit`, { headers, body: { edits: [{ append: " four" }] } })).status).toBe(200);
    expect((await call("GET", `${doc.api}?offset=1&limit=1&anchors=1`, { headers })).status).toBe(200);
    expect((await call("GET", `${doc.api}/changes?since=0`, { headers })).status).toBe(200);
    expect((await call("PUT", doc.api, { headers, body: { title: "T", markdown: "new" } })).status).toBe(200);
    expect((await call("DELETE", doc.api, { headers })).status).toBe(200);
    expect((await call("GET", doc.api, { headers })).status).toBe(404);
  });
});
