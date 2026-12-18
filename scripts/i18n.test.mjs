// Testes da internacionalização (dicionários pt-BR + en).
//
// Uso: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import test from "node:test";

import {
  confirmationWord,
  detectLocale,
  dictionaries,
  t,
  tp,
  translateBackendError,
} from "../src/i18n.ts";

const pt = dictionaries["pt-BR"];
const en = dictionaries.en;

// Códigos combinados com o backend (err:<codigo>|<detalhe>).
const BACKEND_ERROR_CODES = [
  "device-not-found",
  "device-busy",
  "write-in-progress",
  "invalid-package",
  "package-model-mismatch",
  "headset-not-connected",
  "europa-not-acknowledged",
  "confirmation-mismatch",
  "no-components",
  "unknown-component",
  "feed-unreachable",
  "feed-invalid",
  "download-failed",
  "afw-invalid",
  "afw-too-large",
  "acc-package-not-found",
  "acc-package-invalid",
  "hid-open-failed",
  "hid-io",
  "write-failed",
  "verify-failed",
  "stopped",
  "update-check-failed",
  "update-install-failed",
  "no-pending-update",
  "open-repo-failed",
  "internal",
];

const placeholders = (text) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test("pt-BR e en têm exatamente as mesmas chaves", () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(pt).sort());
});

test("nenhum valor vazio nos dois idiomas", () => {
  for (const [locale, dict] of Object.entries(dictionaries)) {
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, "string", `${locale} ${key}`);
      assert.ok(value.trim().length > 0, `${locale} ${key} vazio`);
    }
  }
});

test("placeholders {..} iguais nos dois idiomas", () => {
  for (const key of Object.keys(pt)) {
    assert.deepEqual(
      placeholders(en[key]),
      placeholders(pt[key]),
      `placeholders divergem em ${key}`,
    );
  }
});

test("todo código de erro do backend tem tradução nos dois idiomas", () => {
  for (const code of BACKEND_ERROR_CODES) {
    assert.ok(`error.${code}` in pt, `falta error.${code} em pt-BR`);
    assert.ok(`error.${code}` in en, `falta error.${code} em en`);
  }
});

test("t interpola {nome} e mantém parâmetro ausente visível", () => {
  assert.equal(
    t("write.summary.other", { label: "X", count: 2, names: "a, b" }, "en"),
    "Package X · 2 components: a, b.",
  );
  assert.match(t("write.summary.one", { label: "X" }, "pt-BR"), /\{count\}/);
});

test("tp escolhe singular/plural nos dois idiomas", () => {
  assert.match(tp("sit.diffCount", 1, undefined, "pt-BR"), /^1 componente difere/);
  assert.match(tp("sit.diffCount", 3, undefined, "pt-BR"), /^3 componentes diferem/);
  assert.match(tp("sit.diffCount", 1, undefined, "en"), /^1 component differs/);
  assert.match(tp("sit.diffCount", 3, undefined, "en"), /^3 components differ/);
});

test("palavra de confirmação por idioma", () => {
  assert.equal(confirmationWord("pt-BR"), "GRAVAR");
  assert.equal(confirmationWord("en"), "WRITE");
});

test("detectLocale: salvo vence; pt-* vira pt-BR; resto vira en", () => {
  assert.equal(detectLocale("en", "pt-BR"), "en");
  assert.equal(detectLocale("pt-BR", "en-US"), "pt-BR");
  assert.equal(detectLocale(null, "pt-PT"), "pt-BR");
  assert.equal(detectLocale(null, "pt"), "pt-BR");
  assert.equal(detectLocale(null, "en-US"), "en");
  assert.equal(detectLocale(null, "fr-FR"), "en");
  assert.equal(detectLocale("lixo", "pt-BR"), "pt-BR");
  assert.equal(detectLocale(null, ""), "en");
});

test("translateBackendError mapeia código conhecido nos dois idiomas", () => {
  assert.equal(
    translateBackendError("err:device-not-found", "pt-BR"),
    pt["error.device-not-found"],
  );
  assert.equal(
    translateBackendError("err:device-not-found", "en"),
    en["error.device-not-found"],
  );
  assert.equal(
    translateBackendError(new Error("err:stopped"), "en"),
    en["error.stopped"],
  );
});

test("translateBackendError anexa o detalhe como complemento técnico", () => {
  const text = translateBackendError("err:hid-io|timeout de 5000ms", "en");
  assert.ok(text.startsWith(en["error.hid-io"]));
  assert.match(text, /timeout de 5000ms/);
});

test("translateBackendError não duplica detalhe já contido na mensagem", () => {
  const detail = "Erro interno do programa.";
  assert.equal(
    translateBackendError(`err:internal|${detail}`, "pt-BR"),
    pt["error.internal"],
  );
});

test("translateBackendError: código desconhecido mostra detalhe ou texto cru", () => {
  assert.equal(
    translateBackendError("err:coisa-nova|detalhe técnico", "en"),
    "detalhe técnico",
  );
  assert.equal(translateBackendError("err:coisa-nova", "en"), "err:coisa-nova");
});

test("translateBackendError: texto fora do formato passa como veio", () => {
  assert.equal(translateBackendError("mensagem antiga", "en"), "mensagem antiga");
  assert.equal(translateBackendError(42, "en"), "42");
});

test("pacote ACC declara a origem e nada fala em firmware embutido/2019", () => {
  assert.equal(pt["pkg.acc.label"], "Recuperação (ACC instalado)");
  assert.equal(en["pkg.acc.label"], "Recovery (installed ACC)");
  assert.match(pt["pkg.acc.desc"], /ASTRO Command Center instalado neste computador/);
  assert.match(en["pkg.acc.desc"], /ASTRO Command Center installed on this computer/);
  assert.match(pt["about.sourceFeed"], /não distribui firmware da Astro\/Logitech/);
  assert.match(en["about.sourceFeed"], /does not distribute Astro\/Logitech firmware/);
  for (const [locale, dict] of Object.entries(dictionaries)) {
    for (const [key, value] of Object.entries(dict)) {
      assert.doesNotMatch(value, /2019|embutid|built[- ]in/i, `${locale} ${key}`);
    }
  }
});

test("recuperação sem ACC e sem internet explica as três opções", () => {
  assert.match(pt["recovery.statusUnavailable"], /conecte-se à internet/);
  assert.match(pt["recovery.statusUnavailable"], /instale o ASTRO Command Center clássico/);
  assert.match(pt["recovery.statusUnavailable"], /\.afw manual na tela Atualização/);
  assert.match(en["recovery.statusUnavailable"], /connect to the internet/);
  assert.match(en["recovery.statusUnavailable"], /install the classic ASTRO Command Center/);
  assert.match(en["recovery.statusUnavailable"], /manual \.afw file on the Update screen/);
});
