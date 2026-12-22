import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  clampSidebarBannerHeight,
  clampSidebarTopSpotlightHeight,
  DEFAULT_SIDEBAR_CARD_SIZES,
  hasCustomSidebarCardSizes,
  resetSidebarCardSizes,
  resolveEffectiveSidebarCardHeights,
  setSidebarBannerHeight,
  setSidebarTopSpotlightHeight,
  SIDEBAR_BANNER_MAX_HEIGHT,
  SIDEBAR_BANNER_MIN_HEIGHT,
  SIDEBAR_BOTTOM_CARD_MIN_HEIGHT,
  SIDEBAR_CARD_GAP_TOTAL,
  SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT,
} from "./sidebarCardSizesStore";

describe("sidebarCardSizesStore", () => {
  beforeEach(() => {
    resetSidebarCardSizes();
  });

  it("clamps banner and top spotlight heights while preserving bottom card space", () => {
    expect(
      clampSidebarBannerHeight({
        rawHeight: 10,
        containerHeight: 800,
        topCardOccupiedHeight: 160,
      }),
    ).toBe(SIDEBAR_BANNER_MIN_HEIGHT);

    expect(
      clampSidebarBannerHeight({
        rawHeight: 500,
        containerHeight: 800,
        topCardOccupiedHeight: 160,
      }),
    ).toBe(SIDEBAR_BANNER_MAX_HEIGHT);

    // Small window limits banner so bottom card still keeps its minimum height.
    expect(
      clampSidebarBannerHeight({
        rawHeight: 260,
        containerHeight: 420,
        topCardOccupiedHeight: 120,
      }),
    ).toBe(420 - SIDEBAR_BOTTOM_CARD_MIN_HEIGHT - 120 - SIDEBAR_CARD_GAP_TOTAL);

    expect(
      clampSidebarTopSpotlightHeight({
        rawHeight: 20,
        containerHeight: 700,
        bannerOccupiedHeight: 96,
        topHeaderHeight: 48,
      }),
    ).toBe(SIDEBAR_TOP_SPOTLIGHT_MIN_HEIGHT);

    expect(
      clampSidebarTopSpotlightHeight({
        rawHeight: 900,
        containerHeight: 700,
        bannerOccupiedHeight: 96,
        topHeaderHeight: 48,
      }),
    ).toBe(700 - SIDEBAR_BOTTOM_CARD_MIN_HEIGHT - 96 - 48 - SIDEBAR_CARD_GAP_TOTAL);
  });

  it("resolves effective heights and hides spotlight height when spotlight is hidden", () => {
    const resolved = resolveEffectiveSidebarCardHeights({
      sizes: { bannerHeight: 180, topSpotlightHeight: 420 },
      containerHeight: 620,
      showTopSpotlight: true,
      topHeaderHeight: 48,
    });
    expect(resolved.bannerHeight).toBe(180);
    expect(resolved.topSpotlightHeight).toBe(
      620 - SIDEBAR_BOTTOM_CARD_MIN_HEIGHT - 180 - 48 - SIDEBAR_CARD_GAP_TOTAL,
    );

    const hiddenSpotlight = resolveEffectiveSidebarCardHeights({
      sizes: { bannerHeight: 180, topSpotlightHeight: 300 },
      containerHeight: 620,
      showTopSpotlight: false,
    });
    expect(hiddenSpotlight.bannerHeight).toBe(180);
    expect(hiddenSpotlight.topSpotlightHeight).toBeNull();
  });

  it("tracks custom state across updates and reset", () => {
    expect(hasCustomSidebarCardSizes(DEFAULT_SIDEBAR_CARD_SIZES)).toBe(false);
    setSidebarBannerHeight(164);
    expect(hasCustomSidebarCardSizes({ bannerHeight: 164, topSpotlightHeight: null })).toBe(true);
    setSidebarTopSpotlightHeight(260);
    expect(hasCustomSidebarCardSizes({ bannerHeight: 164, topSpotlightHeight: 260 })).toBe(true);
    resetSidebarCardSizes();
    expect(hasCustomSidebarCardSizes(DEFAULT_SIDEBAR_CARD_SIZES)).toBe(false);
  });
});
