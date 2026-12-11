import { describe, expect, it } from "vitest";
import { andList } from "@/lib/sentence";

describe("andList", () => {
  it.each([
    [[], ""],
    [["#4"], "#4"],
    [["#9", "#12"], "#9 and #12"],
    [["#3", "#4", "#7"], "#3, #4 and #7"],
  ])("joins %j as %j", (items, want) => {
    expect(andList(items)).toBe(want);
  });
});
