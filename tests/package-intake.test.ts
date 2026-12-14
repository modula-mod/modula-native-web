import test from "node:test";
import assert from "node:assert/strict";
import { readProductManifest, repositoryName } from "../apps/web/src/lib/package-intake";

const product = {
  schema: "modula.product.1.0",
  publisher: { id: "example" },
  identity: { id: "org.example.game", displayName: "Sample", kind: "game", version: "1.0.0" },
  source: { provider: "github", repository: "https://github.com/example/sample.git" },
};

test("import only copies product hints and never accepts authority or exposure", () => {
  const parsed = readProductManifest(JSON.stringify({
    ...product, visibility: "PUBLIC", firstPartyAuthorized: true, accountId: "ignored", signed: true,
  }));
  assert.deepEqual(parsed, {
    id: "org.example.game", publisher: "example", kind: "game", displayName: "Sample",
    version: "1.0.0", repository: "example/sample",
  });
});

test("unknown kinds, ambiguous product IDs and invalid manifests fail closed", () => {
  for (const fields of [{ kind: "constructor" }, { kind: "unknown" }, { id: "../sample" }, { displayName: "name\u202e" }]) {
    assert.throws(() => readProductManifest(JSON.stringify({ ...product, identity: { ...product.identity, ...fields } })));
  }
  for (const json of ["{}", "null", "[]", "x", " ".repeat(512 * 1024 + 1)]) {
    assert.throws(() => readProductManifest(json));
  }
});

test("only bare owner/repo and clean GitHub HTTPS links are accepted", () => {
  assert.equal(repositoryName("owner/repo"), "owner/repo");
  assert.equal(repositoryName("https://github.com/org/my.game/"), "org/my.game");
  for (const value of ["https://github.com.example/a/b", "http://github.com/a/b",
    "https://a@github.com/org/repo", "org/..", "org/repo#tag", "org/repo/main", "org/repo?x"]) {
    assert.throws(() => repositoryName(value));
  }
});
