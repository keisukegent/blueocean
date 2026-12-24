import { afterEach, describe, expect, it, vi } from "vitest";
import { mergeDrafts, type Statement } from "../statements";
import { sendEach, sendErrorMessage, sendSummary, UPLOAD_MAX_BYTES } from "../upload";

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name);
afterEach(() => vi.restoreAllMocks());

describe("sendEach", () => {
  it("sends one file per request, in order, with progress", async () => {
    const sent: string[][] = [], progress: string[] = [];
    await sendEach([file("a.pdf"), file("b.csv")], async (form) => {
      sent.push(form.getAll("files").map((f) => (f as File).name));
      return { message: "" };
    }, (i, name) => progress.push(`${i}:${name}`));
    expect(sent).toEqual([["a.pdf"], ["b.csv"]]);
    expect(progress).toEqual(["0:a.pdf", "1:b.csv"]);
  });

  it("does not send an oversized file, and a failure does not stop the rest", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const send = vi.fn(async (form: FormData) => {
      const { name } = form.get("files") as File;
      if (name === "bad.pdf") throw new Error("413");
      return { message: `${name}: ok` };
    });
    const r = await sendEach([file("big.pdf", UPLOAD_MAX_BYTES + 1), file("bad.pdf"), file("max.pdf", UPLOAD_MAX_BYTES)], send);
    expect(send).toHaveBeenCalledTimes(2);
    const lines = sendSummary(r).split("\n");
    expect(lines[0]).toMatch(/^big\.pdf: 4MBを超える/);
    expect(lines[1]).toMatch(/^bad\.pdf: サーバーとのやり取りに失敗/);
    expect(lines[2]).toBe("max.pdf: ok");
  });

  it("reports an empty file instead of dropping it silently", async () => {
    const send = vi.fn(async () => ({ message: "" }));
    expect(sendSummary(await sendEach([file("empty.pdf", 0)], send))).toMatch(/^empty\.pdf: 中身が空/);
    expect(send).not.toHaveBeenCalled();
  });

  it("shows a repeated message once and includes the digest", () => {
    expect(sendSummary([{ name: "a", result: { message: "未登録" } }, { name: "b", result: { message: "未登録" } }])).toBe("未登録");
    expect(sendErrorMessage(Object.assign(new Error("x"), { digest: "123" }))).toContain("エラー番号 123");
  });
});

it("mergeDrafts keeps the later file for a year and sorts by year", () => {
  const s = (fy: number, source: string) => ({ fy, source }) as Statement;
  expect(mergeDrafts([s(2025, "a"), s(2023, "b"), s(2025, "c")]).map((d) => [d.fy, d.source])).toEqual([[2023, "b"], [2025, "c"]]);
});
