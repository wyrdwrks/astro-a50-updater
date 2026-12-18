// ---------------------------------------------------------------------------
// Frase de situação da tela Atualização (lógica pura, testável)
// ---------------------------------------------------------------------------
//
// A frase responde duas perguntas separadas, sem misturá-las:
// 1. o aparelho está no firmware atual (pacote Atual online)?
// 2. o que difere do pacote selecionado e dá para gravar agora?
// Componente sem versão lida conta como desconhecido, nunca como
// igual nem como diferente — é o caso do headset desconectado, em
// que a base pode estar atual sem dar para confirmar o headset.
//
// As frases vêm do dicionário (chaves sit.*) via tradutor preso ao
// locale (input.translator); os rótulos de pacote chegam já traduzidos
// pelo main (pelo id). Import só de tipos de propósito: este módulo é
// testado com node --test, que exigiria extensão .ts no import, e o
// tsc do build a recusa sem allowImportingTsExtensions.

import type { Translator } from "./i18n";

export interface PackageDiffSummary {
  baseDiff: number;
  baseUnknown: number;
  headsetDiff: number;
  headsetUnknown: number;
}

export interface PackageSituationInput {
  connected: boolean;
  previewMode: boolean;
  headsetBlocked: boolean;
  headsetResponding: boolean;
  zeroWritable: number;
  zeroBlockedHeadset: boolean;
  onlineFetchState: "idle" | "loading" | "ready" | "offline";
  selectedId: string;
  selectedLabel: string;
  selectedDiff: PackageDiffSummary;
  onlineDiff: PackageDiffSummary | null;
  installedId: string | null;
  installedLabel: string | null;
  translator: Translator;
}

export interface PackageSituation {
  kind: "ok" | "warn" | "";
  html: string;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function writableDiff(diff: PackageDiffSummary, headsetBlocked: boolean): number {
  return diff.baseDiff + (headsetBlocked ? 0 : diff.headsetDiff);
}

function blockedDiff(diff: PackageDiffSummary, headsetBlocked: boolean): number {
  return headsetBlocked ? diff.headsetDiff : 0;
}

function unknownDiff(diff: PackageDiffSummary): number {
  return diff.baseUnknown + diff.headsetUnknown;
}

// Relação com o pacote selecionado: o que difere dele e o que dá
// para gravar agora, sem mandar selecionar o que já está selecionado.
// Sem pacote selecionado (nenhum disponível) não há relação a contar.
// O pacote "acc" é o de recuperação do ACC instalado, mais antigo que
// o Atual: com o aparelho já no firmware atual, a frase deixa isso
// claro para a gravação não parecer uma atualização.
function selectedRelation(input: PackageSituationInput): string {
  if (input.selectedId === "online" || input.selectedId === "") return "";
  const accNote =
    input.selectedId === "acc"
      ? input.translator.t("sit.selectedAccOlder")
      : "";
  const tr = input.translator;
  const label = escapeHtml(input.selectedLabel);
  const writable = writableDiff(input.selectedDiff, input.headsetBlocked);
  const blocked = blockedDiff(input.selectedDiff, input.headsetBlocked);
  const unknown = unknownDiff(input.selectedDiff);

  if (writable > 0) {
    let text = tr.tp("sit.selectedWritable", writable, { label });
    if (input.headsetBlocked) text += tr.t("sit.selectedBaseOnly");
    text += ".";
    if (blocked > 0) {
      text += tr.tp("sit.selectedBlockedExtra", blocked);
    }
    if (unknown > 0) {
      text += tr.t("sit.selectedUnknownExtra");
    }
    return text + accNote;
  }
  if (blocked > 0) {
    return tr.tp("sit.selectedOnlyBlocked", blocked, { label }) + accNote;
  }
  if (unknown > 0) {
    return tr.t("sit.selectedCannotCompare", { label });
  }
  return tr.t("sit.selectedMatches", { label });
}

function headsetPendingNote(input: PackageSituationInput): string {
  return input.headsetBlocked ? input.translator.t("sit.headsetPendingNote") : "";
}

export function packageSituation(input: PackageSituationInput): PackageSituation {
  const tr = input.translator;
  if (!input.connected) {
    return {
      kind: "",
      html: tr.t(input.previewMode ? "sit.notVerified" : "sit.connectDevice"),
    };
  }

  if (input.zeroWritable > 0) {
    return {
      kind: "warn",
      html: tr.t("sit.zero") + selectedRelation(input),
    };
  }

  const online = input.onlineDiff;
  if (online) {
    const onlineDiff = online.baseDiff + online.headsetDiff;
    const onlineUnknown = unknownDiff(online);

    if (onlineDiff === 0 && onlineUnknown === 0) {
      return {
        kind: "ok",
        html: tr.t("sit.upToDate") + selectedRelation(input),
      };
    }

    // Base atual e headset sem leitura (desconectado): não dá para
    // afirmar nem que está tudo atual nem que falta atualizar.
    if (
      online.baseDiff === 0 &&
      online.baseUnknown === 0 &&
      online.headsetDiff === 0 &&
      online.headsetUnknown > 0
    ) {
      return {
        kind: "warn",
        html:
          (input.headsetResponding
            ? tr.t("sit.baseUpHeadsetUnread")
            : tr.t("sit.baseUpHeadsetOff") +
              (input.zeroBlockedHeadset
                ? tr.t("sit.headsetZeroNote")
                : "")) +
          selectedRelation(input),
      };
    }

    if (
      input.headsetBlocked &&
      online.baseDiff === 0 &&
      online.baseUnknown === 0 &&
      online.headsetDiff > 0
    ) {
      return {
        kind: "warn",
        html: tr.t("sit.baseUpHeadsetPending") + selectedRelation(input),
      };
    }

    if (onlineDiff > 0) {
      const countText =
        onlineUnknown > 0
          ? tr.tp("sit.diffAtLeast", onlineDiff)
          : tr.tp("sit.diffCount", onlineDiff);
      const nextStep = tr.t(
        input.selectedId === "online" ? "sit.nextWriteMarked" : "sit.nextSelectOnline",
      );
      return {
        kind: "warn",
        html:
          tr.t("sit.notUpToDateLead") +
          countText +
          nextStep +
          (input.selectedId === "online"
            ? headsetPendingNote(input)
            : selectedRelation(input)),
      };
    }

    return {
      kind: "warn",
      html: tr.t("sit.cannotConfirm") + selectedRelation(input),
    };
  }

  if (input.onlineFetchState === "loading" || input.onlineFetchState === "idle") {
    return {
      kind: "",
      html: tr.t("sit.checking") + selectedRelation(input),
    };
  }

  if (input.installedLabel) {
    const selectedIsInstalled = input.selectedId === input.installedId;
    return {
      kind: "ok",
      html:
        tr.t("sit.installedPackage", {
          label: escapeHtml(input.installedLabel),
        }) +
        tr.t("sit.noOnlineConfirm") +
        (selectedIsInstalled ? "" : selectedRelation(input)),
    };
  }

  return {
    kind: "warn",
    html: tr.t("sit.cannotConfirmNoMatch") + selectedRelation(input),
  };
}
