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

function componentsPhrase(count: number): string {
  return count === 1 ? "1 componente difere" : `${count} componentes diferem`;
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
function selectedRelation(input: PackageSituationInput): string {
  if (input.selectedId === "online") return "";
  const label = escapeHtml(input.selectedLabel);
  const writable = writableDiff(input.selectedDiff, input.headsetBlocked);
  const blocked = blockedDiff(input.selectedDiff, input.headsetBlocked);
  const unknown = unknownDiff(input.selectedDiff);

  if (writable > 0) {
    let text =
      ` Em relação ao pacote selecionado (${label}), ` +
      `${componentsPhrase(writable)} e pode${writable === 1 ? "" : "m"} ser gravado${writable === 1 ? "" : "s"} agora`;
    if (input.headsetBlocked) text += ", só na base";
    text += ".";
    if (blocked > 0) {
      text +=
        ` ${componentsPhrase(blocked)} no headset, que está desconectado e fica para quando ele conectar.`;
    }
    if (unknown > 0) {
      text += " Parte das versões não pôde ser lida para comparar.";
    }
    return text;
  }
  if (blocked > 0) {
    return (
      ` Em relação ao pacote selecionado (${label}), só ` +
      `${componentsPhrase(blocked)} no headset, que está desconectado: ` +
      "ligue o headset ou encaixe na base para gravar o dele."
    );
  }
  if (unknown > 0) {
    return (
      ` Não deu para comparar tudo com o pacote selecionado (${label}), ` +
      "porque parte das versões não pôde ser lida."
    );
  }
  return ` O pacote selecionado (${label}) também bate integralmente com o aparelho.`;
}

function headsetPendingNote(input: PackageSituationInput): string {
  return input.headsetBlocked
    ? " O headset está desconectado: só os componentes da base aparecem; ligue ou encaixe o headset para atualizar o dele também."
    : "";
}

export function packageSituation(input: PackageSituationInput): PackageSituation {
  if (!input.connected) {
    return {
      kind: "",
      html: input.previewMode
        ? "<strong>Aparelho não verificado.</strong> Abra o aplicativo compilado para saber se ele já está atualizado."
        : "<strong>Conecte o aparelho</strong> para saber se ele já está atualizado.",
    };
  }

  if (input.zeroWritable > 0) {
    return {
      kind: "warn",
      html:
        "<strong>Seu aparelho não está atualizado:</strong> há rádio em 0. " +
        "Use a Recuperação para corrigir só o rádio afetado." +
        selectedRelation(input),
    };
  }

  const online = input.onlineDiff;
  if (online) {
    const onlineDiff = online.baseDiff + online.headsetDiff;
    const onlineUnknown = unknownDiff(online);

    if (onlineDiff === 0 && onlineUnknown === 0) {
      return {
        kind: "ok",
        html:
          "<strong>Seu aparelho já está no firmware atual.</strong> " +
          "Ele está com o pacote Atual (online); não precisa gravar nada para atualizar." +
          selectedRelation(input),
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
          "<strong>A base já está no firmware atual.</strong> " +
          (input.headsetResponding
            ? "Não deu para ler a versão do headset para confirmar se ele também está."
            : "O headset está desconectado, então não dá para confirmar a versão dele; ligue o headset ou encaixe na base para conferir." +
              (input.zeroBlockedHeadset
                ? " O rádio dele está em 0 e precisará da Recuperação quando ele conectar."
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
        html:
          "<strong>A base já está no firmware atual. Falta o headset.</strong> " +
          "Ele está desconectado, então os componentes dele não aparecem para gravar. " +
          "Ligue o headset ou encaixe na base para atualizar o headset." +
          selectedRelation(input),
      };
    }

    if (onlineDiff > 0) {
      const countText =
        onlineUnknown > 0
          ? `Pelo menos ${componentsPhrase(onlineDiff)} do Atual (online); parte das versões não pôde ser lida.`
          : `${componentsPhrase(onlineDiff)} do Atual (online).`;
      const nextStep =
        input.selectedId === "online"
          ? " Para atualizar, grave os componentes marcados abaixo."
          : " Para ficar no firmware atual, selecione Atual (online) e grave os componentes marcados.";
      return {
        kind: "warn",
        html:
          "<strong>Seu aparelho ainda não está no firmware atual.</strong> " +
          countText +
          nextStep +
          (input.selectedId === "online"
            ? headsetPendingNote(input)
            : selectedRelation(input)),
      };
    }

    return {
      kind: "warn",
      html:
        "<strong>Não deu para confirmar se está atualizado.</strong> " +
        "Parte das versões não pôde ser lida para comparar com o Atual (online)." +
        selectedRelation(input),
    };
  }

  if (input.onlineFetchState === "loading" || input.onlineFetchState === "idle") {
    return {
      kind: "",
      html:
        "<strong>Conferindo se seu aparelho já está atualizado…</strong>" +
        selectedRelation(input),
    };
  }

  if (input.installedLabel) {
    const selectedIsInstalled = input.selectedId === input.installedId;
    return {
      kind: "ok",
      html:
        `<strong>Seu aparelho está com o pacote ${escapeHtml(input.installedLabel)}.</strong> ` +
        "Sem o pacote atual online, não dá para confirmar se há uma versão mais nova." +
        (selectedIsInstalled ? "" : selectedRelation(input)),
    };
  }

  return {
    kind: "warn",
    html:
      "<strong>Não deu para confirmar se está atualizado.</strong> " +
      "O aparelho não bate integralmente com nenhum pacote mostrado e o firmware atual online não pôde ser conferido." +
      selectedRelation(input),
  };
}
