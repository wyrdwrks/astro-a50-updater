// Astro A50 Updater — prepara a release a partir da tag.
//
// A tag vX.Y.Z é a única fonte da versão publicada: este script grava a
// versão no src-tauri/tauri.conf.json (campo version e título da janela
// principal) e no <title> do index.html. No workflow de release ele roda
// só no runner, antes do build — nada volta para o repositório, e a
// versão que estiver no tauri.conf.json é apenas a base de
// desenvolvimento (é ela que o getVersion() mostra no `npm run dev`).
//
// package.json não tem versão e os crates usam 0.0.0 interno de
// propósito: nenhum dos dois é tocado aqui.
//
// Uso: node scripts/prepare-release.mjs vX.Y.Z

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP_NAME = "Astro A50 Updater";

// SemVer estrito, sem zeros à esquerda e sem pré-release/build: o MSI
// (Windows Installer) só aceita major e minor até 255 e patch até
// 65535, então tag fora disso falha aqui, antes de compilar qualquer
// coisa, em vez de falhar no empacotamento.
const TAG_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const MSI_LIMITS = [255, 255, 65535];

export function parseReleaseTag(tag) {
  const match = typeof tag === "string" ? TAG_PATTERN.exec(tag) : null;
  if (!match) {
    throw new Error(
      `Tag inválida: ${JSON.stringify(tag)}. Esperado vX.Y.Z (ex.: v1.0.1), sem pré-release.`,
    );
  }
  const parts = match.slice(1).map(Number);
  const names = ["major", "minor", "patch"];
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] > MSI_LIMITS[i]) {
      throw new Error(
        `Tag ${tag} fora do limite do MSI: ${names[i]} ${parts[i]} > ${MSI_LIMITS[i]}.`,
      );
    }
  }
  return parts.join(".");
}

// Título atual aceito: o nome do app, com ou sem a versão de uma
// preparação anterior (rodar o script de novo com outra tag atualiza).
const TITLE_PATTERN = new RegExp(
  `^${APP_NAME}( v\\d+\\.\\d+\\.\\d+)?$`,
);

function replaceOnce(text, pattern, replacement, description) {
  const matches = text.match(new RegExp(pattern, "g"));
  if (!matches || matches.length !== 1) {
    throw new Error(
      `Estrutura inesperada: esperado exatamente um ${description}, ` +
        `encontrado ${matches ? matches.length : 0}. Nada foi alterado.`,
    );
  }
  return text.replace(pattern, replacement);
}

export function prepareRelease(tag, rootDir) {
  const version = parseReleaseTag(tag);
  const title = `${APP_NAME} v${version}`;

  const configPath = join(rootDir, "src-tauri", "tauri.conf.json");
  const indexPath = join(rootDir, "index.html");
  const configText = readFileSync(configPath, "utf8");
  const indexText = readFileSync(indexPath, "utf8");

  // --- validação da estrutura (antes de escrever qualquer arquivo) ---
  let config;
  try {
    config = JSON.parse(configText);
  } catch {
    throw new Error(
      "src-tauri/tauri.conf.json não é JSON válido. Nada foi alterado.",
    );
  }
  if (typeof config?.version !== "string" || config.version === "") {
    throw new Error(
      "src-tauri/tauri.conf.json sem campo version (string). Nada foi alterado.",
    );
  }
  const windows = config?.app?.windows;
  const mainWindows = Array.isArray(windows)
    ? windows.filter((w) => w?.label === "main")
    : [];
  if (mainWindows.length !== 1 || !TITLE_PATTERN.test(mainWindows[0].title ?? "")) {
    throw new Error(
      `src-tauri/tauri.conf.json sem exatamente uma janela "main" com ` +
        `título "${APP_NAME}" (com ou sem versão). Nada foi alterado.`,
    );
  }

  // --- novos conteúdos, ainda só em memória ---
  // Substituição pontual em vez de reserializar o JSON: o resto do
  // arquivo (formatação, ordem das chaves, pubkey do updater) fica
  // byte a byte como estava.
  let newConfigText = replaceOnce(
    configText,
    /"version"\s*:\s*"[^"]*"/,
    `"version": "${version}"`,
    'campo "version" em src-tauri/tauri.conf.json',
  );
  newConfigText = replaceOnce(
    newConfigText,
    new RegExp(`"title"\\s*:\\s*"${APP_NAME}( v\\d+\\.\\d+\\.\\d+)?"`),
    `"title": "${title}"`,
    `título da janela em src-tauri/tauri.conf.json`,
  );
  const newIndexText = replaceOnce(
    indexText,
    new RegExp(`<title>${APP_NAME}( v\\d+\\.\\d+\\.\\d+)?</title>`),
    `<title>${title}</title>`,
    "<title> em index.html",
  );

  // --- escrita (só depois de tudo validado) ---
  writeFileSync(configPath, newConfigText);
  writeFileSync(indexPath, newIndexText);
  return { version, title };
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const [tag, ...extra] = process.argv.slice(2);
  if (!tag || extra.length > 0) {
    console.error("Uso: node scripts/prepare-release.mjs vX.Y.Z");
    process.exit(1);
  }
  try {
    const rootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
    const { version, title } = prepareRelease(tag, rootDir);
    console.log(
      `Release v${version}: version e título "${title}" gravados em ` +
        "src-tauri/tauri.conf.json e index.html (só neste checkout).",
    );
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
