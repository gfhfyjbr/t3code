import { beforeEach, describe, expect, it } from "vite-plus/test";

import { normalizeCustomSidebarBackdropUrl } from "./lib/customSidebarBackdropImage";
import {
  clearCustomSidebarBackdrop,
  createDefaultCustomSidebarBackdrop,
  getSavedCustomSidebarBackdrop,
  hasDefaultCustomSidebarBackdropFraming,
  saveCustomSidebarBackdrop,
} from "./sidebarBackdropStore";

describe("custom sidebar backdrop", () => {
  beforeEach(() => {
    clearCustomSidebarBackdrop();
  });

  it("allows only http(s) and data:image URLs", () => {
    expect(normalizeCustomSidebarBackdropUrl(" https://example.com/banner.webp ")).toBe(
      "https://example.com/banner.webp",
    );
    expect(normalizeCustomSidebarBackdropUrl("http://127.0.0.1:8080/a.png")).toBe(
      "http://127.0.0.1:8080/a.png",
    );
    expect(normalizeCustomSidebarBackdropUrl("data:image/png;base64,abc")).toBe(
      "data:image/png;base64,abc",
    );
    expect(normalizeCustomSidebarBackdropUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeCustomSidebarBackdropUrl("file:///etc/passwd")).toBeNull();
    expect(
      normalizeCustomSidebarBackdropUrl("data:text/html,<script>alert(1)</script>"),
    ).toBeNull();
    expect(normalizeCustomSidebarBackdropUrl("   ")).toBeNull();
  });

  it("clamps framing values when saving and resets cleanly", () => {
    const saved = saveCustomSidebarBackdrop({
      ...createDefaultCustomSidebarBackdrop("https://example.com/banner.webp"),
      positionX: -20,
      positionY: 140,
      scale: 400,
      opacity: 10,
      blur: 99,
    });
    expect(saved).toBe(true);
    expect(getSavedCustomSidebarBackdrop()).toEqual({
      src: "https://example.com/banner.webp",
      positionX: 0,
      positionY: 100,
      scale: 250,
      opacity: 25,
      blur: 12,
    });
    expect(hasDefaultCustomSidebarBackdropFraming(getSavedCustomSidebarBackdrop()!)).toBe(false);

    expect(clearCustomSidebarBackdrop()).toBe(true);
    expect(getSavedCustomSidebarBackdrop()).toBeNull();
  });

  it("drops invalid URLs instead of storing them", () => {
    expect(
      saveCustomSidebarBackdrop(createDefaultCustomSidebarBackdrop("javascript:void(0)")),
    ).toBe(true);
    expect(getSavedCustomSidebarBackdrop()).toBeNull();
  });
});
