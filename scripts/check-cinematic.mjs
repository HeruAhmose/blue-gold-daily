import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";

const root = process.argv.includes("--dist") ? "dist/" : "";
const assets = [
  ["assets/cinematic/golden-angle-desktop.webp", 145528, "aaae4653d16314d862670cdbe700a50d23dd995117d9d63a8b8cc637b4a4b295"],
  ["assets/cinematic/golden-angle-mobile.webp", 98252, "3e3e0ac50d65f839c225ee497347c54b37c6bb039535bb079d3c92f7ab98915a"],
];
for (const [path, size, digest] of assets) {
  const bytes = readFileSync(root + path);
  assert.equal(bytes.length, size, path + " size");
  assert.equal(bytes.subarray(0, 4).toString(), "RIFF");
  assert.equal(bytes.subarray(8, 12).toString(), "WEBP");
  assert.equal(createHash("sha256").update(bytes).digest("hex"), digest, path + " provenance");
}
assert.ok(assets.reduce((total, entry) => total + entry[1], 0) <= 256 * 1024);
const page = readFileSync(root + "index.html", "utf8");
assert.ok(page.includes('src="assets/cinematic/golden-angle-desktop.webp"'));
assert.ok(page.includes('srcset="assets/cinematic/golden-angle-mobile.webp"'));
assert.ok(page.includes("AI-generated concept illustration · Not an operating farm or product photograph."));
assert.ok(!page.includes('id="field"') && !page.includes('id="mark"'));
console.log("BLUEGOLD_CINEMATIC_ASSET_CONTRACT=PASS");
