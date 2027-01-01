import assert from "node:assert/strict";
import { test } from "node:test";
import { assertUniqueMenuIconNames, menuIconNames } from "./menu-icons.ts";

test("assigns the requested Location icons and unique icons to generated pages", () => {
  const icons = menuIconNames(["country", "state", "district", "city", "pincode", "orders"]);
  assert.deepEqual(
    [icons.country, icons.state, icons.district, icons.city, icons.pincode],
    ["GlobeIcon", "MapIcon", "LandmarkIcon", "Building2Icon", "MailIcon"],
  );
  assert.equal(new Set(Object.values(icons)).size, 6);
});

test("refuses duplicate or empty generated menu icons", () => {
  assert.throws(() => assertUniqueMenuIconNames(["BoxesIcon", "BoxesIcon"]), /used more than once/u);
  assert.throws(() => assertUniqueMenuIconNames(["BoxesIcon", " "]), /must not be empty/u);
});
