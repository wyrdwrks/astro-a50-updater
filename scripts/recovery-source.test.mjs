// Testes da fonte do firmware de recuperação (lógica pura).
//
// Uso: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import test from "node:test";

import {
  recoveryPackageId,
  recoveryUnavailable,
} from "../src/recovery-source.ts";

test("Gen 4 com ACC instalado usa o pacote acc", () => {
  assert.equal(recoveryPackageId("mimas", ["acc"]), "acc");
  assert.equal(recoveryPackageId("mimas", ["online", "acc"]), "acc");
});

test("Gen 4 sem ACC usa o Atual (online) já buscado", () => {
  assert.equal(recoveryPackageId("mimas", ["online"]), "online");
  assert.equal(recoveryPackageId("mimas", ["online", "custom"]), "online");
});

test("Gen 4 sem ACC e sem online não oferece pacote nenhum", () => {
  assert.equal(recoveryPackageId("mimas", []), null);
  assert.equal(recoveryPackageId("mimas", ["custom"]), null);
});

test("Gen 3 inalterado: só online, ACC nunca é fonte", () => {
  assert.equal(recoveryPackageId("europa", ["online"]), "online");
  assert.equal(recoveryPackageId("europa", ["acc"]), null);
  assert.equal(recoveryPackageId("europa", []), null);
});

test("indisponível só quando sem fonte e a busca online falhou", () => {
  assert.equal(recoveryUnavailable("mimas", [], "offline"), true);
  assert.equal(recoveryUnavailable("mimas", [], "loading"), false);
  assert.equal(recoveryUnavailable("mimas", [], "idle"), false);
  assert.equal(recoveryUnavailable("mimas", ["acc"], "offline"), false);
  assert.equal(recoveryUnavailable("mimas", ["online"], "offline"), false);
  assert.equal(recoveryUnavailable("europa", [], "offline"), true);
});
