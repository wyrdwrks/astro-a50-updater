// Testes da frase de situação da tela Atualização (lógica pura).
//
// Uso: node --test scripts/*.test.mjs

import assert from "node:assert/strict";
import test from "node:test";

import { packageSituation } from "../src/package-situation.ts";
import { translatorFor } from "../src/i18n.ts";

const diff = (baseDiff = 0, headsetDiff = 0, baseUnknown = 0, headsetUnknown = 0) => ({
  baseDiff,
  headsetDiff,
  baseUnknown,
  headsetUnknown,
});

const base = {
  translator: translatorFor("pt-BR"),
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

test("print do relato: atual, selecionado ACC, headset desconectado sem leitura", () => {
  const result = packageSituation({
    ...base,
    headsetBlocked: true,
    headsetResponding: false,
    selectedId: "acc",
    selectedLabel: "Recuperação (ACC instalado)",
    // Base difere do ACC nos 2 componentes; headset não foi lido.
    selectedDiff: diff(2, 0, 0, 2),
    // Base bate com o Atual; headset desconhecido.
    onlineDiff: diff(0, 0, 0, 2),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /A base já está no firmware atual/);
  assert.match(result.html, /pacote selecionado \(Recuperação \(ACC instalado\)\), 2 componentes diferem/);
  assert.match(result.html, /só na base/);
  assert.doesNotMatch(result.html, /ainda não está no firmware atual/);
  assert.doesNotMatch(result.html, /0 componente/);
});

test("atual com selecionado antigo e headset presente", () => {
  const result = packageSituation({
    ...base,
    selectedId: "acc",
    selectedLabel: "Recuperação (ACC instalado)",
    selectedDiff: diff(2, 1),
    onlineDiff: diff(),
  });
  assert.equal(result.kind, "ok");
  assert.match(result.html, /já está no firmware atual/);
  assert.match(result.html, /3 componentes diferem e podem ser gravados agora/);
  // Selecionado é recuperação/mais antigo, não uma atualização.
  assert.match(
    result.html,
    /pacote de recuperação \(ACC instalado\), mais antigo que o Atual \(online\)/,
  );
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
    selectedId: "acc",
    selectedLabel: "Recuperação (ACC instalado)",
    selectedDiff: diff(0, 0),
    onlineDiff: diff(2, 1),
    installedId: "acc",
    installedLabel: "Recuperação (ACC instalado)",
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
    installedId: "acc",
    installedLabel: "Recuperação (ACC instalado)",
  });
  assert.match(result.html, /está com o pacote Recuperação \(ACC instalado\)/);
  assert.match(result.html, /não dá para confirmar se há uma versão mais nova/);
  assert.match(result.html, /pacote selecionado \(meu-pacote\.afw\), 1 componente difere/);
});

test("offline sem pacote instalado", () => {
  const result = packageSituation({
    ...base,
    onlineFetchState: "offline",
    onlineDiff: null,
    selectedId: "acc",
    selectedLabel: "Recuperação (ACC instalado)",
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
    selectedId: "acc",
    selectedLabel: "Recuperação (ACC instalado)",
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

test("sem nenhum pacote disponível (sem ACC e sem internet)", () => {
  const result = packageSituation({
    ...base,
    onlineFetchState: "offline",
    onlineDiff: null,
    selectedId: "",
    selectedLabel: "",
    selectedDiff: diff(),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /Não deu para confirmar se está atualizado/);
  assert.doesNotMatch(result.html, /pacote selecionado/);
  assert.doesNotMatch(result.html, /2019|embutid/);
});

test("offline com aparelho no pacote ACC instalado", () => {
  const result = packageSituation({
    ...base,
    onlineFetchState: "offline",
    onlineDiff: null,
    selectedId: "acc",
    selectedLabel: "Recuperação (ACC instalado)",
    selectedDiff: diff(),
    installedId: "acc",
    installedLabel: "Recuperação (ACC instalado)",
  });
  assert.match(result.html, /está com o pacote Recuperação \(ACC instalado\)/);
  assert.match(result.html, /não dá para confirmar se há uma versão mais nova/);
});

// --- EN: mesmos casos principais, frases completas em inglês ---

const baseEn = {
  ...base,
  translator: translatorFor("en"),
  selectedLabel: "Current (online)",
  installedLabel: "Current (online)",
};

test("EN: up to date, older package selected, headset disconnected unread", () => {
  const result = packageSituation({
    ...baseEn,
    headsetBlocked: true,
    headsetResponding: false,
    selectedId: "acc",
    selectedLabel: "Recovery (installed ACC)",
    selectedDiff: diff(2, 0, 0, 2),
    onlineDiff: diff(0, 0, 0, 2),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /The base station is already on the current firmware/);
  assert.match(result.html, /selected package \(Recovery \(installed ACC\)\), 2 components differ/);
  assert.match(
    result.html,
    /recovery package \(installed ACC\), older than Current \(online\)/,
  );
  assert.match(result.html, /on the base station only/);
  assert.doesNotMatch(result.html, /isn't on the current firmware yet/);
  assert.doesNotMatch(result.html, /0 component/);
});

test("EN: up to date with Current selected says nothing to write", () => {
  const result = packageSituation(baseEn);
  assert.equal(result.kind, "ok");
  assert.match(result.html, /already on the current firmware/);
  assert.doesNotMatch(result.html, /select Current/);
});

test("EN: outdated with Current selected", () => {
  const result = packageSituation({
    ...baseEn,
    selectedDiff: diff(1, 1),
    onlineDiff: diff(1, 1),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /isn't on the current firmware yet/);
  assert.match(result.html, /2 components differ from Current \(online\)/);
  assert.match(result.html, /write the components checked below/);
});

test("EN: outdated with another package selected separates both facts", () => {
  const result = packageSituation({
    ...baseEn,
    selectedId: "acc",
    selectedLabel: "Recovery (installed ACC)",
    selectedDiff: diff(0, 0),
    onlineDiff: diff(2, 1),
    installedId: "acc",
    installedLabel: "Recovery (installed ACC)",
  });
  assert.match(result.html, /select Current \(online\)/);
  assert.match(result.html, /also matches the device in full/);
});

test("EN: only the headset differs and it is disconnected", () => {
  const result = packageSituation({
    ...baseEn,
    headsetBlocked: true,
    headsetResponding: false,
    selectedDiff: diff(0, 2),
    onlineDiff: diff(0, 2),
    installedId: null,
    installedLabel: null,
  });
  assert.match(result.html, /already on the current firmware\. The headset still needs it/);
  assert.doesNotMatch(result.html, /0 component/);
});

test("EN: radio at 0 sends to Recovery; disconnected and preview", () => {
  const zero = packageSituation({
    ...baseEn,
    zeroWritable: 1,
    selectedId: "acc",
    selectedLabel: "Recovery (installed ACC)",
    selectedDiff: diff(0, 1),
    onlineDiff: diff(0, 1),
    installedId: null,
    installedLabel: null,
  });
  assert.match(zero.html, /a radio is at 0/);
  assert.match(zero.html, /Recovery/);
  assert.match(packageSituation({ ...baseEn, connected: false }).html, /Connect the device/);
  assert.match(
    packageSituation({ ...baseEn, connected: false, previewMode: true }).html,
    /Device not verified/,
  );
});

test("EN: offline with installed package and another selected", () => {
  const result = packageSituation({
    ...baseEn,
    onlineFetchState: "offline",
    onlineDiff: null,
    selectedId: "custom",
    selectedLabel: "my-package.afw",
    selectedDiff: diff(1, 0),
    installedId: "acc",
    installedLabel: "Recovery (installed ACC)",
  });
  assert.match(result.html, /on the Recovery \(installed ACC\) package/);
  assert.match(result.html, /can't confirm whether there's a newer version/);
  assert.match(result.html, /selected package \(my-package\.afw\), 1 component differs/);
});
