import { boardFixture } from "./fixtures-board.ts";
import { reviewsFixture } from "./fixtures-reviews.ts";

/**
 * Two distinctly structured reference fixtures exercising every block kind,
 * record property inspector, and 1C typed action descriptor.
 */
export function composableFixtures() {
  return { reviewsPack: reviewsFixture(), boardPack: boardFixture() };
}
