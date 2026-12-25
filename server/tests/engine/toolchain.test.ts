import assert from "node:assert/strict";
import { test } from "node:test";

import { double } from "./double.js";

test("doubles a negative number", () => {
  assert.equal(double(-3), -6);
});
