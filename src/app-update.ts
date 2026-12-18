// ---------------------------------------------------------------------------
// Atualização do aplicativo: cadência e regra do modal (lógica pura)
// ---------------------------------------------------------------------------
//
// Mesmo padrão do launcher da WyrdWrks: confere ao abrir e depois de
// hora em hora enquanto o programa fica aberto; achando versão nova,
// avisa num modal (versão + notas) com "Atualizar agora" / "Depois".
// Diferenças daqui: o repositório é público (sem token) e o modal
// nunca interrompe gravação de firmware nem outro modal — espera.
//
// Regra do "Depois": dispensar uma versão silencia o modal dela pelo
// resto desta abertura do programa. Ele só volta se aparecer uma
// versão ainda mais nova, ou na próxima abertura. O ponto âmbar no
// Sobre continua visível enquanto a atualização estiver pendente, e
// instalar pelo Sobre segue disponível o tempo todo.

// Intervalo da verificação periódica (igual ao launcher: 1 h).
export const APP_UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

// Compara versões "1.2.3" (com ou sem "v"): negativo se a < b, zero se
// iguais, positivo se a > b. Pré-release ("1.3.0-beta.1") é menor que
// a versão final correspondente; sufixo de build ("+...") é ignorado.
export function compareAppVersions(a: string, b: string): number {
  const parse = (version: string) => {
    const clean = version.trim().replace(/^[vV]/, "").split("+", 1)[0];
    const [core, pre] = clean.split("-", 2);
    return {
      core: core.split(".").map((part) => Number.parseInt(part, 10) || 0),
      pre: pre ? pre.split(".") : null,
    };
  };
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.core.length, right.core.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left.core[i] ?? 0) - (right.core[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (left.pre === null && right.pre === null) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  const preLength = Math.max(left.pre.length, right.pre.length);
  for (let i = 0; i < preLength; i += 1) {
    const l = left.pre[i];
    const r = right.pre[i];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    const lNum = /^\d+$/.test(l) ? Number(l) : null;
    const rNum = /^\d+$/.test(r) ? Number(r) : null;
    if (lNum !== null && rNum !== null) {
      if (lNum !== rNum) return lNum - rNum;
    } else if (lNum !== null) {
      return -1;
    } else if (rNum !== null) {
      return 1;
    } else if (l !== r) {
      return l < r ? -1 : 1;
    }
  }
  return 0;
}

export interface AppUpdateModalInput {
  // Versão nova detectada (null = nenhuma).
  version: string | null;
  // Versão dispensada com "Depois" nesta abertura (null = nenhuma).
  dismissedVersion: string | null;
  // Gravação de firmware em andamento.
  writing: boolean;
  // Outro modal aberto (GRAVAR/WRITE, Europa) ou o próprio modal de
  // atualização já aberto.
  modalOpen: boolean;
  // Download/instalação da atualização já em andamento.
  installing: boolean;
}

export type AppUpdateModalDecision = "show" | "wait" | "skip";

// "show": abrir o modal agora. "wait": há versão nova para avisar,
// mas algo bloqueia (gravação/modal/instalação) — tenta de novo
// quando desbloquear. "skip": nada a avisar (sem versão nova, ou a
// detectada já foi dispensada e não é mais nova que a dispensada).
export function appUpdateModalDecision(
  input: AppUpdateModalInput,
): AppUpdateModalDecision {
  if (!input.version) return "skip";
  if (
    input.dismissedVersion &&
    compareAppVersions(input.version, input.dismissedVersion) <= 0
  ) {
    return "skip";
  }
  if (input.writing || input.modalOpen || input.installing) return "wait";
  return "show";
}
