import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ALICE, BOB, ORIGIN, call, comment, direct, guest, makeDoc, ownerHeaders, ownerState } from "./helpers";

describe("guest ids", () => {
  // The first is the author id every owner and agent comment carries.
  const NOT_GUEST_IDS = [
    "__owner__",
    "%5F%5Fowner%5F%5F",
    "%5f%5fowner__",
    "\"__owner__\"",
    "__OWNER__",
    "_",
    "__proto__",
    "%20__owner__",
    "__owner__%20",
    "%EF%BC%BF_owner__",
    "a%0Ab",
    "a%2Fb",
    "a%00",
    "x".repeat(65),
  ];

  it("a guest id that isn't one gives no identity", async () => {
    const doc = await makeDoc("edit");
    const { threadId, messageId } = await comment(doc, "owner", "from the owner");
    const before = await ownerState(doc);
    for (const id of NOT_GUEST_IDS) {
      const headers = { cookie: `mw_guest_id=${id}; mw_guest_name=x` };
      const replies = [
        await call("PATCH", `${doc.share}/messages/${messageId}`, { headers, body: { body: "forged" } }),
        await call("DELETE", `${doc.share}/messages/${messageId}`, { headers }),
        await call("PATCH", `${doc.share}/threads/${threadId}`, { headers, body: { resolved: true } }),
        await call("DELETE", `${doc.share}/threads/${threadId}`, { headers }),
        await call("POST", `${doc.share}/threads/${threadId}/replies`, { headers, body: { body: "forged" } }),
        await call("POST", `${doc.share}/threads`, { headers, body: { quote: "two", body: "forged" } }),
      ];
      expect(replies.map((r) => r.status), id).toEqual([403, 403, 403, 403, 400, 400]);
    }
    expect(await ownerState(doc)).toEqual(before);
  });

  it("the document refuses the owner's author id from a guest by itself", async () => {
    const doc = await makeDoc("comment");
    const { messageId } = await comment(doc, "owner");
    const headers = {
      "x-mw-role": "guest",
      "x-mw-access": "comment",
      "x-mw-guest-id": "__owner__",
      "x-mw-guest-name": "x",
    };
    const response = await direct(doc.id, "DELETE", `/messages/${messageId}`, headers);
    expect(response.status).toBe(403);
    await response.text();
    expect((await ownerState(doc)).threads).toHaveLength(1);
  });

  it("one guest cannot change another's comment", async () => {
    const doc = await makeDoc("comment");
    const { threadId, messageId } = await comment(doc, ALICE);
    expect((await call("PATCH", `${doc.share}/messages/${messageId}`, { headers: BOB, body: { body: "x" } })).status).toBe(403);
    expect((await call("DELETE", `${doc.share}/messages/${messageId}`, { headers: BOB })).status).toBe(403);
    expect((await call("PATCH", `${doc.share}/threads/${threadId}`, { headers: BOB, body: { resolved: true } })).status).toBe(403);
    expect((await call("POST", `${doc.share}/threads/${threadId}/replies`, { headers: BOB, body: { body: "hi" } })).status).toBe(200);
  });

  it("client-sent internal headers count for nothing", async () => {
    const doc = await makeDoc("comment");
    const { messageId } = await comment(doc, "owner");
    const headers = {
      ...BOB,
      "x-mw-role": "owner",
      "X-MW-Access": "owner",
      "x-mw-agent": "Robot",
      "x-mw-guest-id": "__owner__",
    };
    expect((await call("PATCH", `${doc.share}/messages/${messageId}`, { headers, body: { body: "x" } })).status).toBe(403);
    expect((await call("DELETE", doc.api, { headers })).status).toBe(401);
    expect((await call("POST", `${doc.share}/edit`, { headers, body: { edits: [{ append: "x" }] } })).status).toBe(403);
  });
});

describe("who sees author ids", () => {
  it("no guest response carries one, and names still show", async () => {
    const doc = await makeDoc("comment");
    await comment(doc, "owner");
    const { threadId } = await comment(doc, BOB);
    const replies = [];
    replies.push(await call("GET", doc.share));
    replies.push(await call("GET", doc.share, { headers: ALICE }));
    replies.push(await call("POST", `${doc.share}/threads`, { headers: ALICE, body: { quote: "one", body: "a" } }));
    const own = replies[2].body.thread.id;
    const ownMessage = replies[2].body.threads.find((t: any) => t.id === own).messages[0].id;
    replies.push(await call("POST", `${doc.share}/threads/${threadId}/replies`, { headers: ALICE, body: { body: "b" } }));
    replies.push(await call("PATCH", `${doc.share}/threads/${own}`, { headers: ALICE, body: { resolved: true } }));
    replies.push(await call("PATCH", `${doc.share}/messages/${ownMessage}`, { headers: ALICE, body: { body: "c" } }));
    replies.push(await call("DELETE", `${doc.share}/messages/${ownMessage}`, { headers: ALICE }));
    await call("PUT", doc.api, { headers: await ownerHeaders(), body: { shareAccess: "view" } });
    replies.push(await call("GET", doc.share));
    for (const reply of replies) {
      expect(reply.status).toBe(200);
      expect(reply.raw).not.toMatch(/authorId|bob0000000000002|alice00000000001|__owner__/);
      expect(reply.body.threads[1].messages[0]).toMatchObject({ authorName: "Bob", body: "hello" });
    }
  });

  it("the owner still gets them", async () => {
    const doc = await makeDoc("comment");
    await comment(doc, ALICE);
    expect((await ownerState(doc)).threads[0].messages[0].authorId).toBe("alice00000000001");
  });
});

describe("people keep what is theirs", () => {
  // Our own 16-character ids, a forge login passed on by the gatehouse, and
  // ids that scripts have chosen for themselves.
  for (const id of ["k3v9x0a1b2c3d4e5", "forge-Mary.Ann_o-Neil", "forge-" + "x".repeat(40), "kettlestitch00001", "abc", crypto.randomUUID()]) {
    it(`${id} can edit and delete its comments`, async () => {
      const doc = await makeDoc("comment");
      const who = guest(id, "Someone");
      const { messageId } = await comment(doc, who);
      expect((await call("PATCH", `${doc.share}/messages/${messageId}`, { headers: who, body: { body: "edited" } })).status).toBe(200);
      expect((await call("DELETE", `${doc.share}/messages/${messageId}`, { headers: who })).status).toBe(200);
    });
  }

  const setCookies = (headers: Headers) => headers.getSetCookie().join("\n");

  it("setting a name issues an id, keeps a good one, and replaces a bad one", async () => {
    const doc = await makeDoc("comment");
    const identify = (headers: Record<string, string>) =>
      call("POST", `${doc.share}/identity`, { headers, body: { name: "Ann" } });
    const issued = /mw_guest_id=([a-z0-9]{16});/;
    const fresh = await identify({});
    expect(setCookies(fresh.headers)).toMatch(issued);
    expect(setCookies((await identify(ALICE)).headers)).not.toContain("mw_guest_id");
    expect(setCookies((await identify(guest("__owner__"))).headers)).toMatch(issued);
    const id = issued.exec(setCookies(fresh.headers))![1];
    expect((await comment(doc, guest(id, "Ann"))).messageId).toMatch(/^[a-z0-9]+$/);
  });
});

describe("the websocket route", () => {
  async function connect(query: string, headers: Record<string, string>): Promise<{ status: number; messages: any[]; ws: WebSocket | null }> {
    const response = await SELF.fetch(`${ORIGIN}/ws?${query}`, { headers: { upgrade: "websocket", ...headers } });
    const messages: any[] = [];
    const ws = response.webSocket;
    if (ws) {
      ws.accept();
      ws.addEventListener("message", (event) => messages.push(JSON.parse(event.data as string)));
      for (let i = 0; i < 100 && !messages.some((m) => m.type === "roster"); i++) await new Promise((r) => setTimeout(r, 10));
    } else {
      await response.text();
    }
    return { status: response.status, messages, ws };
  }
  const names = (messages: any[]) => messages.filter((m) => m.type === "roster").at(-1).participants.map((p: any) => [p.name, p.kind]);

  it("connects a guest under their name, whatever internal headers they send", async () => {
    const doc = await makeDoc("comment");
    const forged = { "x-mw-role": "owner", "x-mw-access": "owner", "x-mw-guest-id": "__owner__", "x-mw-agent": "Robot" };
    const named = await connect(`shareId=${doc.shareId}`, { ...ALICE, ...forged });
    expect(named.status).toBe(101);
    expect(names(named.messages)).toEqual([["Alice", "guest"]]);
    named.ws!.close();

    const other = await makeDoc("comment");
    const unnamed = await connect(`shareId=${other.shareId}`, { ...forged, "x-mw-guest-name": "Owner" });
    expect(names(unnamed.messages)).toEqual([["Anonymous", "guest"]]);
    unnamed.ws!.close();
  });

  it("connects, without the id, when the guest id is no good", async () => {
    for (const id of ["__owner__", "a%0Ab", "%EF%BC%BF"]) {
      const doc = await makeDoc("view");
      const guestSocket = await connect(`shareId=${doc.shareId}`, guest(id, "Ann"));
      expect(guestSocket.status, id).toBe(101);
      expect(JSON.stringify(guestSocket.messages)).not.toContain("__owner__");
      guestSocket.ws!.close();
    }
  });

  it("the owner connects as the owner, and nobody else by document id", async () => {
    const doc = await makeDoc("edit");
    const owner = await connect(`docId=${doc.id}`, await ownerHeaders());
    expect(names(owner.messages)).toEqual([["Owner", "owner"]]);
    owner.ws!.close();
    expect((await connect(`docId=${doc.id}`, { ...ALICE, "x-mw-role": "owner", "x-mw-access": "owner" })).status).toBe(401);
  });
});
