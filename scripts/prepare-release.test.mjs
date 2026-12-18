// Testes do prepare-release.mjs. Rodam sempre sobre uma cópia
// temporária da estrutura — nunca sobre o repositório local, para o
// teste não gravar versão nenhuma no checkout de quem desenvolve.
//
// Uso: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { parseReleaseTag, prepareRelease } from "./prepare-release.mjs";

const CONFIG = `{
  "app": {
    "windows": [
      {
        "label": "main",
        "title": "Astro A50 Updater"
      }
    ]
  },
  "plugins": {
    "updater": {
      "pubkey": "chave-publica-de-teste"
    }
  },
  "productName": "Astro A50 Updater",
  "version": "1.0.0"
}
`;

const INDEX = `<!doctype html>
<html lang="pt-BR">
  <head>
    <title>Astro A50 Updater</title>
  </head>
  <body></body>
</html>
`;

function makeFixture(t, { config = CONFIG, index = INDEX } = {}) {
  const root = mkdtempSync(join(tmpdir(), "a50-prepare-release-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src-tauri"), { recursive: true });
  writeFileSync(join(root, "src-tauri", "tauri.conf.json"), config);
  writeFileSync(join(root, "index.html"), index);
  return root;
}

function readFixture(root) {
  return {
    config: readFileSync(join(root, "src-tauri", "tauri.conf.json"), "utf8"),
    index: readFileSync(join(root, "index.html"), "utf8"),
  };
}

test("tag válida grava só a versão e mantém os títulos sem versão", (t) => {
  const root = makeFixture(t);

  const result = prepareRelease("v1.2.3", root);

  assert.deepEqual(result, { version: "1.2.3" });
  const { config, index } = readFixture(root);
  const parsed = JSON.parse(config);
  assert.equal(parsed.version, "1.2.3");
  assert.equal(parsed.app.windows[0].title, "Astro A50 Updater");
  // O resto do arquivo não muda: pubkey e demais campos intactos.
  assert.equal(parsed.plugins.updater.pubkey, "chave-publica-de-teste");
  assert.equal(parsed.productName, "Astro A50 Updater");
  assert.equal(index, INDEX);
});

test("rodar de novo com outra tag atualiza a versão já gravada", (t) => {
  const root = makeFixture(t);
  prepareRelease("v1.2.3", root);

  prepareRelease("v2.0.0", root);

  const { config, index } = readFixture(root);
  assert.equal(JSON.parse(config).version, "2.0.0");
  assert.equal(JSON.parse(config).app.windows[0].title, "Astro A50 Updater");
  assert.equal(index, INDEX);
});

test("limites do MSI: 255.255.65535 passa", () => {
  assert.equal(parseReleaseTag("v255.255.65535"), "255.255.65535");
  assert.equal(parseReleaseTag("v0.0.1"), "0.0.1");
});

const INVALID_TAGS = [
  "1.2.3", // sem o v
  "v1.2", // faltando o patch
  "v1.2.3.4",
  "v1.2.3-beta.1", // pré-release não cabe no MSI
  "v1.2.3+build",
  "v01.2.3", // zero à esquerda
  "v256.0.0", // major acima do limite do MSI
  "v1.256.0", // minor acima do limite do MSI
  "v1.2.65536", // patch acima do limite do MSI
  "v-1.2.3",
  "v1.2.x",
  "vfoo",
  "",
];

for (const tag of INVALID_TAGS) {
  test(`tag inválida ${JSON.stringify(tag)} lança e não altera nada`, (t) => {
    const root = makeFixture(t);
    const before = readFixture(root);

    assert.throws(() => prepareRelease(tag, root), /Tag inválida|limite do MSI/);

    assert.deepEqual(readFixture(root), before);
  });
}

test("estrutura inesperada no index.html falha sem tocar o config", (t) => {
  const root = makeFixture(t, {
    index: INDEX.replace(
      "<title>Astro A50 Updater</title>",
      "<title>Outro nome</title>",
    ),
  });
  const before = readFixture(root);

  assert.throws(() => prepareRelease("v1.2.3", root), /Estrutura inesperada/);

  // Nem o tauri.conf.json, que estava válido, pode ter sido gravado.
  assert.deepEqual(readFixture(root), before);
});

test("janela main ausente ou com título estranho/com versão falha sem alterar", (t) => {
  for (const config of [
    CONFIG.replace('"label": "main"', '"label": "outra"'),
    CONFIG.replace(
      '"title": "Astro A50 Updater"',
      '"title": "Janela qualquer"',
    ),
    CONFIG.replace(
      '"title": "Astro A50 Updater"',
      '"title": "Astro A50 Updater v1.0.0"',
    ),
    CONFIG.replace('  "version": "1.0.0"\n', ""),
  ]) {
    const root = makeFixture(t, { config });
    const before = readFixture(root);

    assert.throws(() => prepareRelease("v1.2.3", root), /Nada foi alterado/);

    assert.deepEqual(readFixture(root), before);
  }
});

test("CLI: tag válida sai 0 e grava; inválida sai 1 e não grava", (t) => {
  const root = makeFixture(t);
  mkdirSync(join(root, "scripts"), { recursive: true });
  const script = join(root, "scripts", "prepare-release.mjs");
  copyFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "prepare-release.mjs"),
    script,
  );

  const invalid = spawnSync(process.execPath, [script, "v1.2"], {
    encoding: "utf8",
  });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Tag inválida/);
  assert.equal(JSON.parse(readFixture(root).config).version, "1.0.0");

  const valid = spawnSync(process.execPath, [script, "v3.4.5"], {
    encoding: "utf8",
  });
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(JSON.parse(readFixture(root).config).version, "3.4.5");
  assert.equal(
    JSON.parse(readFixture(root).config).app.windows[0].title,
    "Astro A50 Updater",
  );
  assert.equal(readFixture(root).index, INDEX);
});
