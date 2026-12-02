import { test } from "node:test"
import { readFileSync } from "node:fs"
import assert from "node:assert/strict"
import { verify, readBlock } from "../scripts/sync-design-tokens.mjs"

// The Hara design tokens are generated in the shared design source and copied by scripts/sync-design-tokens.mjs.
// This fails when a generated file is edited by hand or the record in DESIGN.md is stale. Set HARA_DESIGN_DIST to
// also regenerate the tokens from the design source and compare them byte for byte.
test("Hara design tokens match the version recorded in DESIGN.md", async () => {
  const { problems } = await verify({ from: process.env.HARA_DESIGN_DIST })
  assert.deepEqual(problems, [])
  assert.match(readBlock().version, /^\d+\.\d+\.\d+$/)
})

test("shared theme defaults come from one unlayered import", () => {
  const css = name => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8")
  const legacy = css("violet-tokens.css")
  assert.match(legacy, /^@import "\.\/hara-tokens\.generated\.css";/)
  for (const name of ["workspace-settings.css", "workspace-onboarding.css", "colleague-work-scope.css"]) {
    assert.doesNotMatch(css(name), /hara-tokens\.generated\.css/)
  }
  const declarations = new Set([...css("hara-tokens.generated.css").matchAll(/(--hara-[\w-]+):/g)].map(match => match[1]))
  for (const [rule, body] of legacy.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    if (/data-(?:transparency|motion)|backdrop-filter:blur\(1px\)/.test(rule) || body.includes("--hara-glass-a-bg:var(--hara-glass-a-solid)!important")) continue
    for (const [, token] of body.matchAll(/(--hara-[\w-]+)\s*:/g)) {
      assert.equal(declarations.has(token), false, `${token} is defined in both shared and local theme defaults`)
    }
  }
})
