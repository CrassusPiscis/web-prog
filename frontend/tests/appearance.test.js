import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pageKey,
  readStyles,
  styleFor,
} from "../src/appearance/preferences.js";

test("appearance preferences reject damaged storage and unknown styles", () => {
  for (const value of ["broken", "null", "[]", "1"])
    assert.deepEqual(readStyles(value), {});
  const styles = readStyles(
    '{"/game":"bare","/students":"cachemonet","/profile":"unknown","//evil":"bare","__proto__":"bare"}',
  );
  assert.deepEqual(styles, { "/game": "bare", "/students": "cachemonet" });
  assert.equal(styleFor(styles, "/profile"), "standard");
});

test("each page has its own style; query and trailing slash do not change its key", () => {
  const styles = {
    "/game": "bare",
    "/2048": "cachemonet",
    "/students/12": "bare",
  };
  assert.equal(styleFor(styles, "/game/"), "bare");
  assert.equal(styleFor(styles, "/2048?play=1"), "cachemonet");
  assert.equal(styleFor(styles, "/students/13"), "standard");
  assert.equal(pageKey("/"), "/");
  assert.equal(pageKey(null), "/");
});
