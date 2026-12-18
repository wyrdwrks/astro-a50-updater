// ---------------------------------------------------------------------------
// Fonte do firmware de recuperação (lógica pura, testável)
// ---------------------------------------------------------------------------
//
// O programa não distribui firmware: a Recuperação só usa pacote que
// existe de verdade neste computador ou que foi buscado online.
// - Gen 4 (Mimas): prefere o pacote "acc" (firmware do ASTRO Command
//   Center clássico instalado neste computador, quando o backend o
//   encontra e valida); sem ACC, usa o Atual (online) já buscado.
// - Gen 3 (Europa): só o Atual (online), como antes — o ACC clássico
//   só tem pacote do Gen 4.
// Sem nenhuma das fontes, retorna null: a tela explica as opções em
// vez de oferecer um pacote inexistente.

export type RecoveryPackageId = "acc" | "online";

export function recoveryPackageId(
  model: string | null | undefined,
  presentIds: readonly string[],
): RecoveryPackageId | null {
  const has = (id: string) => presentIds.includes(id);
  if (model === "europa") return has("online") ? "online" : null;
  if (has("acc")) return "acc";
  return has("online") ? "online" : null;
}

// Indisponível de verdade (não só "ainda buscando"): sem fonte e a
// busca online já falhou. É quando a tela mostra as opções (internet,
// instalar o ACC clássico, .afw manual na Atualização).
export function recoveryUnavailable(
  model: string | null | undefined,
  presentIds: readonly string[],
  onlineFetchState: "idle" | "loading" | "ready" | "offline",
): boolean {
  return (
    recoveryPackageId(model, presentIds) === null &&
    onlineFetchState === "offline"
  );
}
