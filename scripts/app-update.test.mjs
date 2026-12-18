// Testes da verificação periódica de atualização do aplicativo e da
// regra do modal (lógica pura de src/app-update.ts).
//
// Uso: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import test from "node:test";

import {
  APP_UPDATE_CHECK_INTERVAL_MS,
  appUpdateModalDecision,
  compareAppVersions,
} from "../src/app-update.ts";

const base = {
  version: "1.3.0",
  dismissedVersion: null,
  writing: false,
  modalOpen: false,
  installing: false,
};

test("verificação periódica é de hora em hora", () => {
  assert.equal(APP_UPDATE_CHECK_INTERVAL_MS, 60 * 60 * 1000);
});

test("versão nova sem bloqueio abre o modal", () => {
  assert.equal(appUpdateModalDecision(base), "show");
});

test("sem versão nova não há modal", () => {
  assert.equal(appUpdateModalDecision({ ...base, version: null }), "skip");
});

test("Depois silencia a mesma versão pelo resto da abertura", () => {
  assert.equal(
    appUpdateModalDecision({ ...base, dismissedVersion: "1.3.0" }),
    "skip",
  );
  // Nem com "v" na frente ela volta.
  assert.equal(
    appUpdateModalDecision({ ...base, version: "v1.3.0", dismissedVersion: "1.3.0" }),
    "skip",
  );
});

test("versão ainda mais nova que a dispensada volta a avisar", () => {
  assert.equal(
    appUpdateModalDecision({ ...base, version: "1.3.1", dismissedVersion: "1.3.0" }),
    "show",
  );
  assert.equal(
    appUpdateModalDecision({ ...base, version: "1.4.0", dismissedVersion: "1.3.9" }),
    "show",
  );
});

test("durante gravação, outro modal ou instalação o aviso espera", () => {
  assert.equal(appUpdateModalDecision({ ...base, writing: true }), "wait");
  assert.equal(appUpdateModalDecision({ ...base, modalOpen: true }), "wait");
  assert.equal(appUpdateModalDecision({ ...base, installing: true }), "wait");
});

test("espera não ressuscita versão dispensada", () => {
  assert.equal(
    appUpdateModalDecision({ ...base, dismissedVersion: "1.3.0", writing: true }),
    "skip",
  );
});

test("comparação de versões", () => {
  assert.ok(compareAppVersions("1.3.0", "1.2.9") > 0);
  assert.ok(compareAppVersions("1.2.0", "1.10.0") < 0);
  assert.equal(compareAppVersions("v1.3.0", "1.3.0"), 0);
  assert.equal(compareAppVersions("1.3", "1.3.0"), 0);
  assert.ok(compareAppVersions("1.3.0-beta.1", "1.3.0") < 0);
  assert.ok(compareAppVersions("1.3.0-beta.2", "1.3.0-beta.10") < 0);
  assert.equal(compareAppVersions("1.3.0+build5", "1.3.0"), 0);
});
