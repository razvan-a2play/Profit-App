import { afterEach, describe, expect, it, vi } from "vitest";
import { sendMail } from "./mailer";

describe("sending through Resend", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const setup = (status: number, body: unknown) => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("RESEND_FROM", "FBA Fee Auditor <reports@example.com>");
    const f = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("sends every recipient, the subject and the CSV", async () => {
    const f = setup(200, { id: "abc" });
    const r = await sendMail("a@x.slack.com, b@example.com", "✅ ok", "<p>hi</p>", [{ filename: "r.csv", content: "sku,é", contentType: "text/csv" }]);
    expect(r).toEqual({ sent: true, messageId: "abc" });
    const sent = JSON.parse(String(f.mock.calls[0][1].body));
    expect(sent.to).toEqual(["a@x.slack.com", "b@example.com"]);
    expect(sent.subject).toBe("✅ ok");
    expect(Buffer.from(sent.attachments[0].content, "base64").toString("utf8")).toBe("sku,é");
  });

  it("says why when Resend refuses", async () => {
    setup(403, { message: "The domain is not verified" });
    await expect(sendMail("a@x.slack.com", "s", "h")).rejects.toThrow("403): The domain is not verified");
  });
});
