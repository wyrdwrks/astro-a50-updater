// Testes da frase de situação da tela Atualização (lógica pura).
//
// Uso: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import test from "node:test";

import { packageSituation } from "../src/package-situation.ts";

const diff = (baseDiff = 0, headsetDiff = 0, baseUnknown = 0, headsetUnknown = 0) => ({
  baseDiff,
  headsetDiff,
  baseUnknown,
  headsetUnknown,
});

const base = {
  connected: true,
  previewMode: false,
  headsetBlocked: false,
  headsetResponding: true,
  zeroWritable: 0,
  zeroBlockedHeadset: false,
  onlineFetchState: "ready",
  selectedId: "online",
  selectedLabel: "Atual (online)",
  selectedDiff: diff(),
  onlineDiff: diff(),
  installedId: "online",
  installedLabel: "Atual (online)",
};

test("print do relato: atual, selecionado 2019, headset desconectado sem leitura", () => {
  const result = packageSituation({
    ...base,
    headsetBlocked: true,
    headsetResponding: false,
    selectedId: "2019",
    selectedLabel: "2019 — recuperação",
    // Base difere do 2019 nos 2 componentes; headset não foi lido.
    selectedDiff: diff(2, 0, 0, 2),
    // Base bate com o Atual; headset desconhecido.
    onlineDiff: diff(0, 0, 0, 2),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /A base já está no firmware atual/);
  assert.match(result.html, /pacote selecionado \(2019 — recuperação\), 2 componentes diferem/);
  assert.match(result.html, /só na base/);
  assert.doesNotMatch(result.html, /ainda não está no firmware atual/);
  assert.doesNotMatch(result.html, /0 componente/);
});

test("atual com selecionado antigo e headset presente", () => {
  const result = packageSituation({
    ...base,
    selectedId: "2019",
    selectedLabel: "2019 — recuperação",
    selectedDiff: diff(2, 1),
    onlineDiff: diff(),
  });
  assert.equal(result.kind, "ok");
  assert.match(result.html, /já está no firmware atual/);
  assert.match(result.html, /3 componentes diferem e podem ser gravados agora/);
});

test("atual e selecionado é o Atual: nada a gravar, sem mandar selecionar", () => {
  const result = packageSituation(base);
  assert.match(result.html, /já está no firmware atual/);
  assert.doesNotMatch(result.html, /selecione/);
});

test("desatualizado com Atual selecionado", () => {
  const result = packageSituation({
    ...base,
    selectedDiff: diff(1, 1),
    onlineDiff: diff(1, 1),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /ainda não está no firmware atual/);
  assert.match(result.html, /2 componentes diferem do Atual \(online\)/);
  assert.match(result.html, /grave os componentes marcados abaixo/);
  assert.doesNotMatch(result.html, /selecione Atual/);
});

test("desatualizado com outro pacote selecionado separa as duas informações", () => {
  const result = packageSituation({
    ...base,
    selectedId: "2019",
    selectedLabel: "2019 — recuperação",
    selectedDiff: diff(0, 0),
    onlineDiff: diff(2, 1),
    installedId: "2019",
    installedLabel: "2019 — recuperação",
  });
  assert.match(result.html, /ainda não está no firmware atual/);
  assert.match(result.html, /selecione Atual \(online\)/);
  assert.match(result.html, /também bate integralmente/);
});

test("só o headset difere e está desconectado", () => {
  const result = packageSituation({
    ...base,
    headsetBlocked: true,
    headsetResponding: false,
    selectedDiff: diff(0, 2),
    onlineDiff: diff(0, 2),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /A base já está no firmware atual\. Falta o headset/);
  assert.doesNotMatch(result.html, /0 componente/);
});

test("base desatualizada e headset desconectado: contagem não zera", () => {
  const result = packageSituation({
    ...base,
    headsetBlocked: true,
    headsetResponding: false,
    selectedDiff: diff(1, 0, 0, 2),
    onlineDiff: diff(1, 0, 0, 2),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /ainda não está no firmware atual/);
  assert.match(result.html, /Pelo menos 1 componente difere/);
  assert.match(result.html, /só os componentes da base aparecem/);
});

test("offline com pacote instalado e outro selecionado", () => {
  const result = packageSituation({
    ...base,
    onlineFetchState: "offline",
    onlineDiff: null,
    selectedId: "custom",
    selectedLabel: "meu-pacote.afw",
    selectedDiff: diff(1, 0),
    installedId: "2019",
    installedLabel: "2019 — recuperação",
  });
  assert.match(result.html, /está com o pacote 2019 — recuperação/);
  assert.match(result.html, /não dá para confirmar se há uma versão mais nova/);
  assert.match(result.html, /pacote selecionado \(meu-pacote\.afw\), 1 componente difere/);
});

test("offline sem pacote instalado", () => {
  const result = packageSituation({
    ...base,
    onlineFetchState: "offline",
    onlineDiff: null,
    selectedId: "2019",
    selectedLabel: "2019 — recuperação",
    selectedDiff: diff(1, 1),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /Não deu para confirmar se está atualizado/);
  assert.match(result.html, /2 componentes diferem e podem ser gravados agora/);
});

test("Gen 3: headset presente, sem trava de presença", () => {
  const result = packageSituation({
    ...base,
    selectedDiff: diff(0, 1),
    onlineDiff: diff(0, 1),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /ainda não está no firmware atual/);
  assert.match(result.html, /1 componente difere do Atual \(online\)/);
  assert.doesNotMatch(result.html, /desconectado/);
});

test("rádio em 0 manda para a Recuperação", () => {
  const result = packageSituation({
    ...base,
    zeroWritable: 1,
    selectedId: "2019",
    selectedLabel: "2019 — recuperação",
    selectedDiff: diff(0, 1),
    onlineDiff: diff(0, 1),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /há rádio em 0/);
  assert.match(result.html, /Recuperação/);
});

test("desconectado e preview", () => {
  assert.match(
    packageSituation({ ...base, connected: false }).html,
    /Conecte o aparelho/,
  );
  assert.match(
    packageSituation({ ...base, connected: false, previewMode: true }).html,
    /Aparelho não verificado/,
  );
});
