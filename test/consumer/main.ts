import { createClient, type Issue, type IssueList } from "github-sdk";
import { createClient as ai, type ChatChunk } from "ai-gateway-sdk";
import {
  createClient as payments,
  type ClientError,
  SdkError,
} from "payments-sdk";
import assert from "node:assert/strict";

const issue: Issue = { number: 1, title: "strict", state: "open" };
globalThis.fetch = async (input) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("/chat/"))
    return new Response('data: {"delta":"hello"}\n\ndata: [DONE]\n\n', {
      headers: { "content-type": "text/event-stream" },
    });
  if (url.includes("/charges/"))
    return Response.json({ message: "gone" }, { status: 404 });
  return Response.json({ items: [issue] });
};
const path = { owner: "example", repo: "demo" };
const client = createClient({ baseUrl: "https://example.test" });
const result: Promise<IssueList> = client.issues.list({ path });
assert.deepEqual((await result).items, [issue]);
const pages: AsyncIterable<Issue> = client.issues.listAll({ path });
const chunks: AsyncIterable<ChatChunk> = ai().chat.streamChat({
  body: { model: "example", messages: [] },
  signal: new AbortController().signal,
});
const received: string[] = [];
for await (const x of pages) received.push(x.title);
for await (const x of chunks) received.push(x.delta);
assert.deepEqual(received, ["strict", "hello"]);
function describe(e: ClientError): string {
  if (e._tag === "NotFound") {
    const status: 404 = e.status;
    return status + " " + e.body.message;
  }
  return e.message;
}
await assert.rejects(
  payments().charges.get({ path: { id: "missing" } }),
  (e) => e instanceof SdkError && describe(e as ClientError) === "404 gone",
);
if (false) {
  // @ts-expect-error missing repo
  client.issues.list({ path: { owner: "a" } });
  // @ts-expect-error no key supplied
  payments().charges.create({ body: { amount: 1, currency: "usd" } });
  // @ts-expect-error wrong page element type
  const wrong: AsyncIterable<string> = pages;
}
console.log("stock tsc + Node passed", received);
