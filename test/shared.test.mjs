import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertNoNotifications,
  createActor,
  notifications,
  reset,
} from "./helpers/foundry.mjs";
import { isUnKenny } from "../src/scripts/shared.js";

beforeEach(reset);

describe("isUnKenny", () => {
  it("is false and reports an error for a null actor", async () => {
    assert.equal(await isUnKenny(null), false);
    assert.equal(notifications("error").length, 1);
  });

  it("is false for an actor without alias", async () => {
    assert.equal(await isUnKenny(createActor()), false);
    assertNoNotifications();
  });

  it("is true for an actor with alias", async () => {
    assert.equal(
      await isUnKenny(createActor("Kenny", { alias: "kenny" })),
      true,
    );
    assertNoNotifications();
  });
});
