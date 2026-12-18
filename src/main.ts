import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

// ---------------------------------------------------------------------------
// Contrato IPC com o backend Rust (comandos Tauri, serde em camelCase)
// ---------------------------------------------------------------------------

type ComponentId = "tx_mcu" | "tx_radio" | "rx_mcu" | "rx_radio";
type PackageId = "online" | "2019" | "custom";

interface DeviceState {
  connected: boolean;
  model: string | null;
  modelLabel: string | null;
  writeAllowed: boolean;
  baseMain: number | null;
  baseRadio: number | null;
  headsetMain: number | null;
  headsetRadio: number | null;
  battery: number | null;
  interfaceInfo: string | null;
  error: string | null;
}

interface Targets {
  txMcu: number | null;
  txRadio: number | null;
  rxMcu: number | null;
  rxRadio: number | null;
}

interface FirmwarePackage {
  id: PackageId;
  label: string;
  model: string;
  targets: Targets;
}

interface WriteProgress {
  component: string;
  stage: string;
  percent: number;
  chunk: number;
  chunks: number;
  message: string;
}

interface WriteFinished {
  success: boolean;
  message: string;
  state: DeviceState | null;
}

interface AppUpdate {
  version: string;
  body: string | null;
}

interface AppUpdateProgress {
  percent: number | null;
  message: string;
}

// ---------------------------------------------------------------------------
// Catálogo de componentes e pacotes conhecidos (fallback do modo preview)
// ---------------------------------------------------------------------------

interface ComponentDef {
  id: ComponentId;
  name: string;
  code: string;
  current: (s: DeviceState) => number | null;
  target: (t: Targets) => number | null;
}

const COMPONENTS: ComponentDef[] = [
  {
    id: "tx_mcu",
    name: "Base — principal",
    code: "TX_MCU",
    current: (s) => s.baseMain,
    target: (t) => t.txMcu,
  },
  {
    id: "tx_radio",
    name: "Base — rádio",
    code: "TX_RADIO",
    current: (s) => s.baseRadio,
    target: (t) => t.txRadio,
  },
  {
    id: "rx_mcu",
    name: "Headset — principal",
    code: "RX_MCU",
    current: (s) => s.headsetMain,
    target: (t) => t.rxMcu,
  },
  {
    id: "rx_radio",
    name: "Headset — rádio",
    code: "RX_RADIO",
    current: (s) => s.headsetRadio,
    target: (t) => t.rxRadio,
  },
];

function packageDescription(pkg: FirmwarePackage): string {
  if (pkg.id === "online") {
    return pkg.model === "europa"
      ? "Firmware atual do Gen 3 (Europa), do servidor oficial. Não testado em hardware real."
      : "Firmware atual do Gen 4 (Mimas), do servidor oficial.";
  }
  if (pkg.id === "2019") return "Pacote de recuperação do par de fábrica de 2019.";
  return "Arquivo .afw escolhido por você, lido e conferido pelo programa.";
}

const FALLBACK_PACKAGES: FirmwarePackage[] = [
  {
    id: "2019",
    label: "2019 — recuperação",
    model: "mimas",
    targets: { txMcu: 35155, txRadio: 43, rxMcu: 34843, rxRadio: 43 },
  },
];

// ---------------------------------------------------------------------------
// Estado da tela
// ---------------------------------------------------------------------------

let previewMode = false;
let deviceState: DeviceState | null = null;
let packages: FirmwarePackage[] = [...FALLBACK_PACKAGES];
let selectedPackageId: PackageId = "2019";
const selectedComponents = new Set<ComponentId>();
let writing = false;
let stopRequested = false;
let europaAcknowledged = false;
let lastKnownModel: string | null = null;
let recoveryAutoArmed = true;
let onlineFetchState: "idle" | "loading" | "ready" | "offline" = "idle";
// Atualização do aplicativo (Sobre); nunca roda durante gravação de firmware.
type AppUpdateState = "idle" | "checking" | "uptodate" | "available" | "downloading" | "installed" | "error";
let appUpdateState: AppUpdateState = "idle";
let appUpdateInfo: AppUpdate | null = null;
let appUpdateError = "";
let appUpdateSilentPending = true;

// ---------------------------------------------------------------------------
// Atalhos de DOM
// ---------------------------------------------------------------------------

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Elemento #${id} não encontrado`);
  return node as T;
}

const previewBanner = el<HTMLParagraphElement>("preview-banner");
const btnRead = el<HTMLButtonElement>("btn-read");
const stateStatus = el<HTMLParagraphElement>("state-status");
const stateStatusText = el<HTMLSpanElement>("state-status-text");
const stateModel = el<HTMLParagraphElement>("state-model");
const stateHealth = el<HTMLParagraphElement>("state-health");
const stateNext = el<HTMLParagraphElement>("state-next");
const stateBaseHealth = el<HTMLSpanElement>("state-base-health");
const stateHeadsetHealth = el<HTMLSpanElement>("state-headset-health");
const stateBatteryHelp = el<HTMLParagraphElement>("state-battery-help");
const stateBatteryFill = el<HTMLSpanElement>("state-battery-fill");
const stateConnectionHelp = el<HTMLParagraphElement>("state-connection-help");
const stateBase = el<HTMLElement>("state-base");
const stateHeadset = el<HTMLElement>("state-headset");
const stateBattery = el<HTMLElement>("state-battery");
const stateInterface = el<HTMLElement>("state-interface");
const stateHint = el<HTMLParagraphElement>("state-hint");
const packageList = el<HTMLDivElement>("package-list");
const packageSituation = el<HTMLParagraphElement>("package-situation");
const afwInput = el<HTMLInputElement>("afw-input");
const afwError = el<HTMLParagraphElement>("afw-error");
const componentList = el<HTMLDivElement>("component-list");
const componentsCard = el<HTMLDivElement>("components-card");
const recoveryIndicationText = el<HTMLSpanElement>("recovery-indication-text");
const recoveryIndication = el<HTMLParagraphElement>("recovery-indication");
const btnGotoRecovery = el<HTMLButtonElement>("btn-goto-recovery");
const writeCard = el<HTMLDivElement>("write-card");
const writeSummary = el<HTMLParagraphElement>("write-summary");
const btnWrite = el<HTMLButtonElement>("btn-write");
const btnStop = el<HTMLButtonElement>("btn-stop");
const progressArea = el<HTMLDivElement>("progress-area");
const progressList = el<HTMLDivElement>("progress-list");
const logEl = el<HTMLPreElement>("log");
const btnCopyLog = el<HTMLButtonElement>("btn-copy-log");
const resultEl = el<HTMLDivElement>("result");
const modalBackdrop = el<HTMLDivElement>("modal-backdrop");
const modalBody = el<HTMLDivElement>("modal-body");
const confirmInput = el<HTMLInputElement>("confirm-input");
const btnCancel = el<HTMLButtonElement>("btn-cancel");
const btnConfirm = el<HTMLButtonElement>("btn-confirm");
const appEl = el<HTMLDivElement>("app");
const btnCollapse = el<HTMLButtonElement>("btn-collapse");
const btnRecoveryWrite = el<HTMLButtonElement>("btn-recovery-write");
const recoveryStatus = el<HTMLParagraphElement>("recovery-status");
const navWriting = el<HTMLSpanElement>("nav-writing");
const sideDot = el<HTMLSpanElement>("side-dot");
const sideStatusText = el<HTMLSpanElement>("side-status-text");
const sideBase = el<HTMLElement>("side-base");
const sideHeadset = el<HTMLElement>("side-headset");
const onlineStatus = el<HTMLParagraphElement>("online-status");
const europaBanner = el<HTMLParagraphElement>("europa-banner");
const europaModalBackdrop = el<HTMLDivElement>("europa-modal-backdrop");
const btnEuropaCancel = el<HTMLButtonElement>("btn-europa-cancel");
const btnEuropaContinue = el<HTMLButtonElement>("btn-europa-continue");
const recoveryWhat = el<HTMLParagraphElement>("recovery-what");
const recoveryStep2 = el<HTMLLIElement>("recovery-step2");
const brandSub = document.querySelector<HTMLElement>(".brand__sub");
const logEmpty = el<HTMLParagraphElement>("log-empty");
const navSobre = el<HTMLButtonElement>("nav-sobre");
const navVersion = el<HTMLSpanElement>("nav-version");
const aboutVersion = el<HTMLSpanElement>("about-version");
const navUpdateDot = el<HTMLSpanElement>("nav-update-dot");
const btnRepo = el<HTMLButtonElement>("btn-repo");
const appRepoHint = el<HTMLSpanElement>("app-repo-hint");
const appUpdateStatus = el<HTMLParagraphElement>("app-update-status");
const appUpdateNotes = el<HTMLParagraphElement>("app-update-notes");
const appUpdateProgress = el<HTMLDivElement>("app-update-progress");
const appUpdateBar = el<HTMLDivElement>("app-update-bar");
const appUpdateFill = el<HTMLDivElement>("app-update-fill");
const appUpdateProgressText = el<HTMLSpanElement>("app-update-progress-text");
const btnCheckAppUpdate = el<HTMLButtonElement>("btn-check-app-update");
const btnInstallAppUpdate = el<HTMLButtonElement>("btn-install-app-update");
const navItems = Array.from(document.querySelectorAll<HTMLButtonElement>(".nav__item"));
const panels = Array.from(document.querySelectorAll<HTMLElement>("[data-panel]"));

// Trava de navegação: durante a gravação, fica no Registro.
function showSection(name: string): void {
  for (const item of navItems) {
    const active = item.dataset.section === name;
    item.classList.toggle("is-active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const panel of panels) panel.hidden = panel.dataset.panel !== name;
}
for (const item of navItems) {
  item.addEventListener("click", () => {
    if (!writing && item.dataset.section) showSection(item.dataset.section);
  });
}
btnCollapse.addEventListener("click", () => {
  const collapsed = appEl.classList.toggle("is-collapsed");
  btnCollapse.setAttribute("aria-expanded", String(!collapsed));
  btnCollapse.setAttribute("aria-label", collapsed ? "Expandir menu lateral" : "Recolher menu lateral");
});

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function fmtVersion(main: number | null, radio: number | null): string {
  if (main === null && radio === null) return "—";
  return `${main ?? "?"}.${radio ?? "?"}`;
}

function fmtNumber(value: number | null): string {
  return value === null ? "desconhecida" : String(value);
}

function errorText(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  return String(err);
}

function isEuropa(): boolean {
  return deviceState?.model === "europa";
}

/** Pacotes do modelo detectado; pacote de outro modelo nunca é oferecido. */
function visiblePackages(): FirmwarePackage[] {
  const model = deviceState?.model;
  const list = model ? packages.filter((p) => p.model === model) : packages;
  return orderPackages(list);
}

function selectedPackage(): FirmwarePackage {
  const visible = visiblePackages();
  return visible.find((p) => p.id === selectedPackageId) ?? visible[0] ?? packages[0];
}

function orderPackages(list: FirmwarePackage[]): FirmwarePackage[] {
  const rank: Record<PackageId, number> = { "2019": 0, custom: 1, online: 2 };
  return [...list].sort((a, b) => rank[a.id] - rank[b.id]);
}

function componentDef(id: ComponentId): ComponentDef {
  return COMPONENTS.find((c) => c.id === id) as ComponentDef;
}

// ---------------------------------------------------------------------------
// Renderização: estado do aparelho
// ---------------------------------------------------------------------------

function setHealthChip(node: HTMLElement, text: string, kind: "ok" | "warn" | ""): void {
  node.textContent = text;
  node.className = "health-chip" + (kind ? ` health-chip--${kind}` : "");
}

function renderState(): void {
  const s = deviceState;
  if (!s) {
    stateModel.textContent = previewMode ? "Aparelho não verificado" : "Procurando seu Astro A50";
    stateHealth.textContent = previewMode
      ? "Não foi possível verificar o aparelho neste ambiente."
      : "Estamos verificando a base e o headset.";
    stateNext.textContent = previewMode
      ? "Abra o aplicativo compilado para ver as informações do aparelho."
      : "Isso leva só alguns instantes.";
    stateBase.textContent = "—";
    stateHeadset.textContent = "—";
    stateBattery.textContent = "—";
    stateBatteryFill.style.width = "0%";
    stateBatteryHelp.textContent = "Carga ainda não verificada.";
    stateConnectionHelp.textContent = "Conexão ainda não verificada.";
    stateInterface.textContent = "—";
    setHealthChip(stateBaseHealth, "Verificando", "");
    setHealthChip(stateHeadsetHealth, "Verificando", "");
    europaBanner.hidden = true;
    stateHint.hidden = true;
    renderRecovery();
    return;
  }

  const zeroRadios = zeroRadioComponents(s);
  const zeroNames = zeroRadios.map((id) =>
    id === "tx_radio" ? "rádio da base" : "rádio do headset",
  );
  const modelName = s.modelLabel ?? (s.model === "europa" ? "Astro A50 Gen 3 (Europa)" : s.model === "mimas" ? "Astro A50 Gen 4 (Mimas)" : "Astro A50");

  if (!s.connected) {
    stateModel.textContent = "Nenhum aparelho encontrado";
    stateHealth.textContent = "Não conseguimos falar com a base pelo USB.";
    stateNext.textContent = "Confira se a base está ligada ao computador, se a chave está em PC e se o headset está encaixado e ligado. Depois toque em Atualizar.";
  } else if (zeroRadios.length > 0) {
    stateModel.textContent = modelName;
    stateHealth.textContent = `Encontramos um problema: o ${zeroNames.join(" e o ")} está em 0.`;
    stateNext.textContent = "Isso pode impedir a parte sem fio de funcionar. Abra Recuperação para corrigir só a parte afetada.";
  } else {
    stateModel.textContent = modelName;
    stateHealth.textContent = "Tudo certo por aqui.";
    stateNext.textContent = "A base e o headset responderam. Você pode usar o aparelho ou verificar se há uma atualização.";
  }

  stateBase.textContent = fmtVersion(s.baseMain, s.baseRadio);
  stateHeadset.textContent = fmtVersion(s.headsetMain, s.headsetRadio);
  stateHeadset.classList.toggle("is-zero", s.headsetRadio === 0);
  stateBase.classList.toggle("is-zero", s.baseRadio === 0);
  setHealthChip(
    stateBaseHealth,
    !s.connected ? "Não encontrada" : s.baseRadio === 0 ? "Precisa de recuperação" : "Funcionando",
    !s.connected || s.baseRadio === 0 ? "warn" : "ok",
  );
  setHealthChip(
    stateHeadsetHealth,
    !s.connected ? "Não encontrado" : s.headsetRadio === 0 ? "Precisa de recuperação" : "Funcionando",
    !s.connected || s.headsetRadio === 0 ? "warn" : "ok",
  );

  stateBattery.textContent = s.battery === null ? "—" : `${s.battery}%`;
  stateBatteryFill.style.width = s.battery === null ? "0%" : `${Math.max(0, Math.min(100, s.battery))}%`;
  stateBatteryFill.classList.toggle("is-low", s.battery !== null && s.battery <= 20);
  stateBatteryHelp.textContent = s.battery === null
    ? "Não foi possível verificar a carga."
    : s.battery <= 20
      ? "Carga baixa. Deixe o headset encaixado na base para carregar."
      : "Carga suficiente para usar e atualizar.";

  // Path HID é longo: resumo na tela, texto integral no title.
  const info = s.interfaceInfo ?? "";
  const vid = /VID_([0-9A-Fa-f]+)/.exec(info)?.[1];
  const pid = /PID_([0-9A-Fa-f]+)/.exec(info)?.[1];
  const iface = /interface=(\d+)/.exec(info)?.[1];
  stateInterface.textContent =
    vid && pid
      ? `VID ${vid.toUpperCase()} · PID ${pid.toUpperCase()}${iface ? ` · interface ${iface}` : ""}`
      : info || "—";
  stateInterface.title = info;
  stateConnectionHelp.textContent = s.connected
    ? "A base está conectada ao computador pelo USB."
    : "A base não respondeu pelo USB.";

  const isEuropa = s.model === "europa";
  europaBanner.hidden = !isEuropa;
  if (brandSub) brandSub.textContent = isEuropa ? "Gen 3" : "Gen 4";
  sideBase.textContent = fmtVersion(s.baseMain, s.baseRadio);
  sideHeadset.textContent = fmtVersion(s.headsetMain, s.headsetRadio);
  recoveryWhat.innerHTML = isEuropa
    ? "Ela grava <strong>só o(s) rádio(s) em 0</strong>, com o firmware oficial " +
      "Ozmo v42 do pacote Europa. Os demais componentes não são tocados. " +
      "Atenção: o suporte ao Gen 3 não foi testado em hardware real."
    : "Ela grava <strong>só o(s) rádio(s) em 0</strong>, com o firmware oficial " +
      "Avnera v43 do pacote 2019. Os demais componentes não são tocados.";
  recoveryStep2.textContent = isEuropa
    ? "Toque no botão abaixo para gravar só o(s) rádio(s) em 0, com o pacote oficial Europa (Atual online)."
    : "Toque no botão abaixo para gravar só o(s) rádio(s) em 0, com o pacote 2019.";

  recoveryIndication.hidden = !(s.connected && zeroRadios.length > 0);
  if (zeroRadios.length > 0) {
    recoveryIndicationText.innerHTML =
      `<strong>${zeroNames.join(" e ")} em 0.</strong> ` +
      "A recuperação grava só o rádio afetado.";
  }
  renderRecovery();
  stateHint.hidden = true;
}

function zeroRadioComponents(s: DeviceState | null): ComponentId[] {
  if (!s?.connected) return [];
  const zero: ComponentId[] = [];
  if (s.baseRadio === 0) zero.push("tx_radio");
  if (s.headsetRadio === 0) zero.push("rx_radio");
  return zero;
}

function recoveryPackageId(): PackageId {
  return isEuropa() ? "online" : "2019";
}

function recoveryPackageReady(): boolean {
  const model = deviceState?.model;
  return packages.some(
    (p) => p.id === recoveryPackageId() && (!model || p.model === model),
  );
}

function recoveryWriteLabel(zero: ComponentId[]): string {
  if (zero.length > 1) return "Gravar rádios da base e do headset";
  return zero[0] === "tx_radio"
    ? "Gravar rádio da base"
    : "Gravar rádio do headset";
}

// Recuperação grava direto daqui; sem rádio em 0, nada é oferecido.
function renderRecovery(): void {
  const zero = zeroRadioComponents(deviceState);
  btnRecoveryWrite.textContent = recoveryWriteLabel(zero);
  if (!deviceState?.connected) {
    btnRecoveryWrite.hidden = true;
    recoveryStatus.textContent = previewMode
      ? "Abra o aplicativo compilado e conecte o aparelho para verificar se algum rádio precisa de recuperação."
      : "Conecte o aparelho para verificar se algum rádio precisa de recuperação.";
    return;
  }
  if (zero.length === 0) {
    btnRecoveryWrite.hidden = true;
    recoveryStatus.textContent =
      "Nenhum rádio está em 0. Nada precisa de recuperação.";
    return;
  }
  btnRecoveryWrite.hidden = false;
  const ready = recoveryPackageReady();
  btnRecoveryWrite.disabled =
    writing || previewMode || deviceState.writeAllowed === false || !ready ||
    appUpdateState === "downloading";
  recoveryStatus.textContent = writing
    ? "Gravando. Acompanhe no Registro."
    : !ready
      ? onlineFetchState === "loading"
        ? "Buscando o pacote oficial de recuperação…"
        : "O pacote oficial de recuperação ainda não foi conferido. Verifique a conexão e toque em Atualizar na tela Estado."
      : `Será gravado só ${zero.length > 1 ? "os rádios em 0" : "o rádio em 0"}, ` +
        `com o pacote ${isEuropa() ? "oficial Europa (Atual online)" : "2019"}.`;
}

// Prepara a recuperação: pacote do modelo, só o(s) rádio(s) em 0.
function prepareRecovery(): void {
  selectedPackageId = recoveryPackageId();
  if (isEuropa() && !recoveryPackageReady()) {
    void fetchLatestFirmware().then(() => {
      if (zeroRadioComponents(deviceState).length > 0) prepareRecoverySelection();
      renderRecovery();
    });
  }
  prepareRecoverySelection();
}

function prepareRecoverySelection(): void {
  const zero = zeroRadioComponents(deviceState);
  selectedComponents.clear();
  for (const id of zero) selectedComponents.add(id);
  renderPackages();
  renderComponents();
  renderWriteSummary();
  renderRecovery();
}

// Abre a Recuperação ao detectar rádio em 0, uma vez por episódio;
// rearma quando nenhum rádio está em 0 (não puxa o usuário de volta).
function maybeAutoOpenRecovery(): void {
  if (writing) return;
  const zero = zeroRadioComponents(deviceState);
  if (zero.length === 0) {
    recoveryAutoArmed = true;
    return;
  }
  if (!recoveryAutoArmed) return;
  recoveryAutoArmed = false;
  prepareRecovery();
  showSection("recuperacao");
}

function setStatus(text: string, kind: "ok" | "error" | "busy" | ""): void {
  stateStatusText.textContent = text;
  stateStatus.className = "connection-pill" + (kind ? ` connection-pill--${kind}` : "");
  stateStatus.title = text;
  sideDot.className = "dot" + (kind ? ` is-${kind}` : "");
  sideStatusText.textContent = writing
    ? "Gravando firmware…"
    : kind === "ok" ? "Aparelho conectado"
    : kind === "error" ? "Aparelho não encontrado"
    : kind === "busy" ? "Lendo o aparelho…"
    : "Modo preview";
}

// ---------------------------------------------------------------------------
// Renderização: pacotes
// ---------------------------------------------------------------------------

/** Componentes do pacote que diferem do aparelho; null = não dá para comparar. */
function packageDiffCount(pkg: FirmwarePackage): number | null {
  if (!deviceState?.connected) return null;
  let diffs = 0;
  for (const def of COMPONENTS) {
    const current = def.current(deviceState);
    const target = def.target(pkg.targets);
    if (current === null || target === null) return null;
    if (current !== target) diffs += 1;
  }
  return diffs;
}

function installedPackage(): FirmwarePackage | null {
  const visible = visiblePackages();
  // Empate .afw x online: online vence (diz se está na versão mais recente).
  return (
    visible.find((pkg) => pkg.id === "online" && packageDiffCount(pkg) === 0) ??
    visible.find((pkg) => packageDiffCount(pkg) === 0) ??
    null
  );
}

// Frase acima dos pacotes: próximo passo (o selo no card diz qual está instalado).
function renderPackageSituation(): void {
  const visible = visiblePackages();
  const online = visible.find((pkg) => pkg.id === "online") ?? null;
  const installed = installedPackage();
  let kind: "ok" | "warn" | "" = "";
  let html: string;

  if (!deviceState?.connected) {
    html = previewMode
      ? "<strong>Aparelho não verificado.</strong> Abra o aplicativo compilado para saber se ele já está atualizado."
      : "<strong>Conecte o aparelho</strong> para saber se ele já está atualizado.";
  } else if (installed?.id === "online") {
    kind = "ok";
    html =
      "<strong>Seu aparelho já está atualizado.</strong> " +
      "Ele está com o pacote Atual (online); não precisa gravar nada.";
  } else if (installed) {
    kind = online ? "warn" : "ok";
    html =
      `<strong>Seu aparelho está com o pacote ${installed.label}.</strong> ` +
      (online
        ? selectedPackageId === "online"
          ? "Para ficar no firmware atual, grave os componentes marcados abaixo."
          : "Para ficar no firmware atual, selecione Atual (online) e grave os componentes marcados."
        : "Sem o pacote atual online, não dá para confirmar se há uma versão mais nova.");
  } else if (zeroRadioComponents(deviceState).length > 0) {
    kind = "warn";
    html =
      "<strong>Seu aparelho não está atualizado:</strong> há rádio em 0. " +
      "Use a Recuperação para corrigir só o rádio afetado.";
  } else if (online) {
    const diffs = packageDiffCount(online) ?? 0;
    kind = "warn";
    html =
      "<strong>Seu aparelho ainda não está no firmware atual.</strong> " +
      `${diffs} componente(s) difere(m) do Atual (online). Para atualizar, ` +
      (selectedPackageId === "online"
        ? "grave os componentes marcados abaixo."
        : "selecione Atual (online) e grave os componentes marcados.");
  } else if (onlineFetchState === "loading" || onlineFetchState === "idle") {
    html = "<strong>Conferindo se seu aparelho já está atualizado…</strong>";
  } else {
    kind = "warn";
    html =
      "<strong>Não deu para confirmar se está atualizado.</strong> " +
      "O aparelho não bate integralmente com nenhum pacote mostrado e o firmware atual online não pôde ser conferido.";
  }

  packageSituation.className =
    "package-situation" + (kind ? ` package-situation--${kind}` : "");
  packageSituation.innerHTML = html;
}

function renderPackages(): void {
  renderPackageSituation();
  packageList.innerHTML = "";
  for (const pkg of visiblePackages()) {
    const label = document.createElement("label");
    label.className =
      "package-card" +
      (pkg.id === selectedPackageId ? " is-selected" : "") +
      (packageDiffCount(pkg) === 0 ? " is-installed" : "") +
      (writing ? " is-disabled" : "");

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "package";
    radio.value = pkg.id;
    radio.checked = pkg.id === selectedPackageId;
    radio.disabled = writing;
    radio.addEventListener("change", () => {
      selectedPackageId = pkg.id;
      renderPackages();
      recalcDefaultComponents();
      renderComponents();
      renderWriteSummary();
    });

    const title = document.createElement("span");
    title.className = "package-card__label";
    title.textContent = pkg.label;

    const desc = document.createElement("p");
    desc.className = "package-card__desc";
    desc.textContent = packageDescription(pkg);

    const targets = document.createElement("p");
    targets.className = "package-card__targets";
    targets.innerHTML =
      `Base <span class="mono">${fmtVersion(pkg.targets.txMcu, pkg.targets.txRadio)}</span>` +
      ` · Headset <span class="mono">${fmtVersion(pkg.targets.rxMcu, pkg.targets.rxRadio)}</span>`;

    label.append(radio, title, desc, targets);
    if (packageDiffCount(pkg) === 0) {
      const badge = document.createElement("span");
      badge.className = "package-card__installed";
      badge.textContent =
        pkg.id === "online"
          ? "✓ Seu aparelho está atualizado com este"
          : "✓ Seu aparelho está com este pacote";
      label.append(badge);
    }
    packageList.append(label);
  }
}

// ---------------------------------------------------------------------------
// Renderização: componentes
// ---------------------------------------------------------------------------

function recalcDefaultComponents(): void {
  selectedComponents.clear();
  if (!deviceState || !deviceState.connected) return;
  const targets = selectedPackage().targets;
  for (const def of COMPONENTS) {
    const current = def.current(deviceState);
    const target = def.target(targets);
    if (current !== null && target !== null && current !== target) {
      selectedComponents.add(def.id);
    }
  }
}

function renderComponents(): void {
  componentList.innerHTML = "";
  const targets = selectedPackage().targets;
  const anyDiffers = COMPONENTS.some((def) => {
    const current = deviceState ? def.current(deviceState) : null;
    const target = def.target(targets);
    return current !== null && target !== null && current !== target;
  });
  // Sem diferenças, a seção some.
  componentsCard.hidden = !anyDiffers;
  for (const def of COMPONENTS) {
    const current = deviceState ? def.current(deviceState) : null;
    const target = def.target(targets);
    const differs = current !== null && target !== null && current !== target;
    const same = current !== null && target !== null && current === target;

    const row = document.createElement("label");
    row.className = "component-row" + (writing ? " is-disabled" : "");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = !same && selectedComponents.has(def.id);
    checkbox.disabled = writing || same;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedComponents.add(def.id);
      else selectedComponents.delete(def.id);
      renderWriteSummary();
    });

    const name = document.createElement("span");
    name.className = "component-row__name";
    name.textContent = def.name;
    const code = document.createElement("span");
    code.className = "component-row__code mono";
    code.textContent = ` ${def.code}`;
    name.append(code);

    const versions = document.createElement("span");
    versions.className = "component-row__versions";
    if (same) selectedComponents.delete(def.id);
    versions.innerHTML = same
      ? `<span class="mono">${fmtNumber(current)}</span> <span class="updated">(atualizado)</span>`
      : `atual <span class="mono">${fmtNumber(current)}</span>` +
        ` → alvo <span class="mono">${fmtNumber(target)}</span>`;

    row.append(checkbox, name);
    if (differs) {
      const tag = document.createElement("span");
      tag.className = "tag tag--diff";
      tag.textContent = "difere do alvo";
      row.append(tag);
    }
    row.append(versions);
    componentList.append(row);
  }
}

function renderWriteSummary(): void {
  const pkg = selectedPackage();
  const writable = COMPONENTS.filter((c) => {
    if (!selectedComponents.has(c.id)) return false;
    const current = deviceState ? c.current(deviceState) : null;
    const target = c.target(pkg.targets);
    return target !== null && current !== target;
  });
  const names = writable.map((c) => c.name);
  writeCard.hidden = names.length === 0;
  if (previewMode) {
    writeSummary.textContent =
      "Modo preview: a gravação só funciona no aplicativo compilado.";
  } else if (!deviceState?.connected) {
    writeSummary.textContent =
      "Aparelho não conectado. Conecte a base, encaixe o headset e clique em “Atualizar”.";
  } else if (names.length === 0) {
    writeSummary.textContent =
      "Nenhum componente marcado para gravar.";
  } else {
    writeSummary.textContent =
      `Pacote ${pkg.label} · ${names.length} componente(s): ${names.join(", ")}.`;
  }
  btnWrite.disabled =
    writing || previewMode || !deviceState?.connected ||
    deviceState?.writeAllowed === false || names.length === 0 ||
    appUpdateState === "downloading";
}

function setWritingUi(active: boolean): void {
  writing = active;
  btnRead.disabled = active;
  afwInput.disabled = active;
  btnStop.hidden = !active;
  navWriting.hidden = !active;
  for (const item of navItems) item.disabled = active;
  if (active) { showSection("registro"); sideDot.className = "dot is-busy"; sideStatusText.textContent = "Gravando firmware…"; }
  btnStop.disabled = false;
  btnStop.textContent = "Parar com segurança";
  renderPackages();
  renderComponents();
  renderWriteSummary();
  renderRecovery();
  renderAppUpdate();
  // Checagem silenciosa adiada enquanto gravava: roda ao terminar.
  if (!active && appUpdateSilentPending) void checkAppUpdate(true);
}

// ---------------------------------------------------------------------------
// Leitura do estado e dos pacotes
// ---------------------------------------------------------------------------

async function readState(manual: boolean): Promise<void> {
  if (writing) return;
  setStatus("Verificando", "busy");
  btnRead.disabled = true;
  try {
    const state = await invoke<DeviceState>("read_state");
    deviceState = state;
    previewMode = false;
    previewBanner.hidden = true;
    if (state.connected) {
      setStatus("Aparelho conectado", "ok");
    } else {
      setStatus(
        state.error
          ? `Aparelho não encontrado: ${state.error}`
          : "Aparelho não encontrado.",
        "error",
      );
      stateHint.hidden = false;
      stateHint.textContent =
        "Confira: base ligada no USB, chave da base em PC, headset encaixado e ligado, " +
        "e o ASTRO Command Center fechado. Depois clique em “Atualizar”.";
    }
  } catch (err) {
    // Fora do Tauri (navegador) o invoke falha: entra em modo preview.
    if (!manual && deviceState === null) {
      previewMode = true;
      previewBanner.hidden = false;
      setStatus("Sem acesso ao aparelho neste ambiente (modo preview).", "");
    } else {
      setStatus(`Falha ao ler o aparelho: ${errorText(err)}`, "error");
    }
  } finally {
    btnRead.disabled = writing;
    renderState();
    renderPackages();
    recalcDefaultComponents();
    renderComponents();
    renderWriteSummary();
    maybeAutoOpenRecovery();
    const model = deviceState?.model ?? null;
    if (model && model !== lastKnownModel) {
      lastKnownModel = model;
      europaAcknowledged = false;
      void fetchLatestFirmware();
    }
  }
}

async function loadPackages(): Promise<void> {
  try {
    const list = await invoke<FirmwarePackage[]>("list_packages");
    if (Array.isArray(list) && list.length > 0) {
      const kept = packages.filter((p) => p.id === "custom" || p.id === "online");
      packages = orderPackages([
        ...list,
        ...kept,
      ]);
      if (!packages.some((p) => p.id === selectedPackageId)) {
        selectedPackageId = packages.find((p) => p.id === "online")?.id ?? packages[0].id;
      }
    }
  } catch {
    // Preview: mantém o catálogo local (sem dados reais do aparelho).
  }
  renderPackages();
  renderComponents();
  renderWriteSummary();
}


async function fetchLatestFirmware(): Promise<void> {
  const model = deviceState?.model ?? "mimas";
  onlineFetchState = "loading";
  renderPackageSituation();
  onlineStatus.textContent = "Buscando o firmware atual no servidor da Astro…";
  try {
    const pkg = await invoke<FirmwarePackage>("fetch_latest_firmware", { model });
    onlineFetchState = "ready";
    packages = orderPackages([...packages.filter((p) => p.id !== "online"), pkg]);
    // Com rádio em 0, não trocar pacote/seleção já preparados p/ recuperação.
    const recoveryActive = zeroRadioComponents(deviceState).length > 0;
    if (!recoveryActive) selectedPackageId = "online";
    const hora = new Date().toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
    onlineStatus.textContent =
      `Firmware atual conferido às ${hora} em update.astrogaming.com — ` +
      `base ${fmtVersion(pkg.targets.txMcu, pkg.targets.txRadio)}, ` +
      `headset ${fmtVersion(pkg.targets.rxMcu, pkg.targets.rxRadio)}.`;
    renderPackages();
    if (recoveryActive) prepareRecoverySelection();
    else {
      recalcDefaultComponents();
      renderComponents();
      renderWriteSummary();
    }
    renderRecovery();
  } catch (err) {
    onlineFetchState = "offline";
    renderPackageSituation();
    const restam =
      model === "europa"
        ? "Resta um arquivo .afw Europa próprio."
        : "Restam o pacote 2019 e um arquivo .afw próprio.";
    onlineStatus.textContent = previewMode
      ? `Modo preview: o firmware atual não pôde ser conferido aqui. ${restam}`
      : `Sem conexão com o servidor da Astro (${errorText(err)}): o firmware atual não pôde ser conferido. ${restam}`;
    renderRecovery();
  }
}

// ---------------------------------------------------------------------------
// Arquivo .afw próprio
// ---------------------------------------------------------------------------

async function handleAfwFile(file: File): Promise<void> {
  afwError.hidden = true;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buffer));
    const pkg = await invoke<FirmwarePackage>("parse_afw", {
      bytes,
      filename: file.name,
    });
    if (deviceState?.model && pkg.model !== deviceState.model) {
      afwError.hidden = false;
      afwError.textContent =
        `Este .afw é do modelo ${pkg.model === "europa" ? "Gen 3 (Europa)" : "Gen 4 (Mimas)"}, ` +
        `mas o aparelho conectado é ${deviceState.model === "europa" ? "Gen 3 (Europa)" : "Gen 4 (Mimas)"}. ` +
        "Pacote de outro modelo não é oferecido nem gravado.";
      return;
    }
    packages = orderPackages([...packages.filter((p) => p.id !== "custom"), pkg]);
    selectedPackageId = "custom";
    renderPackages();
    recalcDefaultComponents();
    renderComponents();
    renderWriteSummary();
  } catch (err) {
    afwError.hidden = false;
    afwError.textContent = previewMode
      ? "No modo preview não dá para conferir o arquivo. Abra o aplicativo compilado."
      : `Não consegui ler esse .afw: ${errorText(err)}`;
  }
}

// ---------------------------------------------------------------------------
// Gravação: progresso, log e resultado
// ---------------------------------------------------------------------------

const progressRows = new Map<ComponentId, {
  fill: HTMLDivElement;
  detail: HTMLSpanElement;
  row: HTMLDivElement;
}>();

function buildProgressRows(components: ComponentId[]): void {
  progressRows.clear();
  progressList.innerHTML = "";
  for (const id of components) {
    const def = componentDef(id);
    const row = document.createElement("div");
    row.className = "progress-row";
    const head = document.createElement("div");
    head.className = "progress-row__head";
    const name = document.createElement("span");
    name.className = "progress-row__name";
    name.textContent = `${def.name} (${def.code})`;
    const detail = document.createElement("span");
    detail.className = "progress-row__detail mono";
    detail.textContent = "aguardando…";
    head.append(name, detail);
    const bar = document.createElement("div");
    bar.className = "progress-bar";
    const fill = document.createElement("div");
    fill.className = "progress-bar__fill";
    bar.append(fill);
    row.append(head, bar);
    progressList.append(row);
    progressRows.set(id, { fill, detail, row });
  }
}

function appendLog(line: string): void {
  const nearBottom =
    logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
  logEl.textContent += (logEl.textContent ? "\n" : "") + line;
  const lines = logEl.textContent.split("\n");
  if (lines.length > 2000) {
    logEl.textContent = lines.slice(-2000).join("\n");
  }
  if (nearBottom) logEl.scrollTop = logEl.scrollHeight;
}

function normalizeComponent(raw: string): ComponentId | null {
  const id = raw.toLowerCase() as ComponentId;
  return COMPONENTS.some((c) => c.id === id) ? id : null;
}

async function registerWriteEvents(): Promise<void> {
  try {
    await listen<WriteProgress>("write-progress", (event) => {
      const p = event.payload;
      const id = normalizeComponent(p.component);
      if (!id) return;
      const entry = progressRows.get(id);
      if (!entry) return;
      const percent = Math.max(0, Math.min(100, p.percent));
      entry.fill.style.width = `${percent}%`;
      const chunks =
        p.chunks > 0 ? ` · bloco ${p.chunk}/${p.chunks}` : "";
      entry.detail.textContent =
        `${percent.toFixed(0)}%${chunks}${p.stage ? ` · ${p.stage}` : ""}` +
        (p.message ? ` · ${p.message}` : "");
      if (percent >= 100) entry.row.classList.add("is-done");
    });
    await listen<{ line: string }>("write-log", (event) => {
      appendLog(event.payload.line);
    });
    await listen<WriteFinished>("write-finished", (event) => {
      void handleFinished(event.payload);
    });
  } catch {
  }
}

async function handleFinished(finished: WriteFinished): Promise<void> {
  stopRequested = false;
  setWritingUi(false);

  resultEl.hidden = false;
  resultEl.className = `result ${finished.success ? "result--ok" : "result--error"}`;
  resultEl.innerHTML = "";
  const title = document.createElement("p");
  title.className = "result__title";
  title.textContent = finished.success
    ? "Gravação concluída"
    : "Gravação não concluída";
  const message = document.createElement("p");
  message.textContent = finished.message;
  resultEl.append(title, message);

  if (!finished.success) {
    const reset = document.createElement("p");
    reset.innerHTML =
      "Se o headset não responder ou não for detectado, faça o <strong>hard reset</strong>: " +
      "tire o headset da base e segure os botões <strong>Game + Dolby por 30 segundos</strong>. " +
      "Depois encaixe de novo na base, clique em “Atualizar” e, se o rádio continuar em 0, " +
      "repita a gravação só do rádio do headset (RX_RADIO).";
    resultEl.append(reset);
    for (const entry of progressRows.values()) {
      if (!entry.row.classList.contains("is-done")) {
        entry.row.classList.add("is-failed");
      }
    }
  }

  // Releitura final: exibir o estado real do aparelho agora.
  if (finished.state) {
    deviceState = finished.state;
    renderState();
  }
  await readState(false);
  resultEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function startWrite(): Promise<void> {
  const components = COMPONENTS.filter((c) =>
    selectedComponents.has(c.id),
  ).map((c) => c.id);
  if (components.length === 0) return;

  resultEl.hidden = true;
  logEmpty.hidden = true;
  progressArea.hidden = false;
  logEl.textContent = "";
  buildProgressRows(components);
  stopRequested = false;
  setWritingUi(true);
  appendLog(
    `Iniciando gravação do pacote ${selectedPackage().label}: ${components.join(", ")}.`,
  );

  try {
    await invoke("start_write", {
      request: {
        packageId: selectedPackage().id,
        components,
        europaAcknowledged: isEuropa() && europaAcknowledged,
      },
    });
    // O fim chega pelo evento write-finished.
  } catch (err) {
    setWritingUi(false);
    resultEl.hidden = false;
    resultEl.className = "result result--error";
    resultEl.innerHTML = "";
    const title = document.createElement("p");
    title.className = "result__title";
    title.textContent = "Não consegui iniciar a gravação";
    const message = document.createElement("p");
    message.textContent = errorText(err);
    resultEl.append(title, message);
    appendLog(`Erro ao iniciar: ${errorText(err)}`);
  }
}

// ---------------------------------------------------------------------------
// Confirmação explícita (digitar GRAVAR)
// ---------------------------------------------------------------------------

function openConfirmation(): void {
  const pkg = selectedPackage();
  const items = COMPONENTS.filter((c) => selectedComponents.has(c.id))
    .map((c) => {
      const current = deviceState ? c.current(deviceState) : null;
      const target = c.target(pkg.targets);
      return `<li><strong>${c.name}</strong> (${c.code}): ` +
        `<span class="mono">${fmtNumber(current)} → ${fmtNumber(target)}</span></li>`;
    })
    .join("");
  modalBody.innerHTML =
    `<p>Você vai gravar o pacote <strong>${pkg.label}</strong> ` +
    `(base <span class="mono">${fmtVersion(pkg.targets.txMcu, pkg.targets.txRadio)}</span>, ` +
    `headset <span class="mono">${fmtVersion(pkg.targets.rxMcu, pkg.targets.rxRadio)}</span>) ` +
    `nos componentes:</p><ul>${items}</ul>`;
  confirmInput.value = "";
  btnConfirm.disabled = true;
  modalBackdrop.hidden = false;
  confirmInput.focus();
}

let confirmationReturnFocus: HTMLButtonElement = btnWrite;

function closeConfirmation(): void {
  modalBackdrop.hidden = true;
  confirmationReturnFocus.focus();
}

// Gravação (Atualização e Recuperação): modal Europa (Gen 3) e depois GRAVAR.
function requestWriteConfirmation(opener: HTMLButtonElement): void {
  if (appUpdateState === "downloading") return;
  confirmationReturnFocus = opener;
  if (isEuropa() && !europaAcknowledged) {
    europaModalBackdrop.hidden = false;
    btnEuropaCancel.focus();
    return;
  }
  openConfirmation();
}



// ---------------------------------------------------------------------------
// Atualização do aplicativo e repositório (Sobre)
// ---------------------------------------------------------------------------

// Versão exibida vem do backend (getVersion lê a do tauri.conf.json,
// fonte única); fora do Tauri (dev:web) não há versão para mostrar.
async function loadAppVersion(): Promise<void> {
  try {
    const label = appVersionLabel(await getVersion());
    navVersion.textContent = label;
    aboutVersion.textContent = label;
  } catch {
    navVersion.textContent = "dev";
    aboutVersion.textContent = "dev";
  }
}

function appVersionLabel(version: string): string {
  return version.startsWith("v") ? version : `v${version}`;
}

function renderAppUpdate(): void {
  const busy = appUpdateState === "checking" || appUpdateState === "downloading";
  const pending =
    appUpdateState === "available" || appUpdateState === "downloading" ||
    appUpdateState === "installed";
  navUpdateDot.hidden = !pending;
  if (pending) navSobre.setAttribute("aria-label", "Sobre — atualização do aplicativo disponível");
  else navSobre.removeAttribute("aria-label");

  let text: string;
  let kind = "";
  switch (appUpdateState) {
    case "checking":
      text = "Verificando se há uma versão mais nova do aplicativo…";
      break;
    case "uptodate":
      kind = "ok";
      text = "Você já está na versão mais recente do aplicativo.";
      break;
    case "available":
      kind = "available";
      text = `Nova versão ${appVersionLabel(appUpdateInfo?.version ?? "")} disponível. ` +
        (writing
          ? "Instale depois que a gravação de firmware terminar."
          : "Instale quando puder reiniciar o programa para usar a nova versão.");
      break;
    case "downloading":
      kind = "available";
      text = `Baixando e instalando a versão ${appVersionLabel(appUpdateInfo?.version ?? "")}… ` +
        "Não feche o programa durante a instalação.";
      break;
    case "installed":
      kind = "ok";
      text = "Atualização instalada. Feche e abra o Astro A50 Updater para usar a nova versão.";
      break;
    case "error":
      kind = "error";
      text = appUpdateError;
      break;
    default:
      text = writing
        ? "A verificação fica disponível depois que a gravação de firmware terminar."
        : "Verifique se há uma versão mais nova do Astro A50 Updater.";
  }
  appUpdateStatus.textContent = text;
  appUpdateStatus.className =
    "app-update__status" + (kind ? ` app-update__status--${kind}` : "");

  const notes = appUpdateInfo?.body?.trim() ?? "";
  appUpdateNotes.hidden = !(notes && appUpdateState === "available");
  if (!appUpdateNotes.hidden) appUpdateNotes.textContent = notes;

  appUpdateProgress.hidden = appUpdateState !== "downloading";
  btnCheckAppUpdate.disabled = busy || writing;
  btnCheckAppUpdate.textContent =
    appUpdateState === "checking" ? "Verificando…" : "Verificar atualização do aplicativo";
  btnInstallAppUpdate.hidden = !(
    appUpdateInfo && (appUpdateState === "available" || appUpdateState === "error")
  );
  btnInstallAppUpdate.disabled = busy || writing;
  btnInstallAppUpdate.textContent =
    appUpdateState === "error" ? "Tentar instalar de novo" : "Baixar e instalar";
}

async function checkAppUpdate(silent: boolean): Promise<void> {
  if (writing || appUpdateState === "checking" || appUpdateState === "downloading") return;
  if (silent) appUpdateSilentPending = false;
  appUpdateState = "checking";
  renderAppUpdate();
  try {
    const update = await invoke<AppUpdate | null>("check_app_update");
    appUpdateInfo = update;
    appUpdateState = update ? "available" : "uptodate";
  } catch (err) {
    if (silent) {
      // Offline na abertura: sem erro visível, volta ao estado neutro.
      appUpdateState = "idle";
    } else {
      appUpdateState = "error";
      appUpdateError = previewMode
        ? "A verificação de atualização só funciona no aplicativo compilado."
        : `Não consegui verificar agora (${errorText(err)}). Confira a conexão e tente de novo.`;
    }
  }
  renderAppUpdate();
}

async function installAppUpdate(): Promise<void> {
  if (writing || !appUpdateInfo || appUpdateState === "downloading") return;
  appUpdateState = "downloading";
  setAppUpdateProgress(null, "Preparando o download…");
  renderAppUpdate();
  renderWriteSummary();
  renderRecovery();
  try {
    const installed = await invoke<boolean>("install_app_update");
    if (installed) {
      appUpdateState = "installed";
    } else {
      appUpdateState = "error";
      appUpdateError = "A instalação não foi concluída. Tente de novo; se persistir, baixe a nova versão pelo repositório.";
    }
  } catch (err) {
    appUpdateState = "error";
    appUpdateError = `Não consegui instalar a atualização (${errorText(err)}). Tente de novo; se persistir, baixe a nova versão pelo repositório.`;
  }
  renderAppUpdate();
  renderWriteSummary();
  renderRecovery();
}

function setAppUpdateProgress(percent: number | null, message: string): void {
  if (percent === null) {
    appUpdateFill.classList.add("is-indeterminate");
    appUpdateFill.style.width = "";
    appUpdateBar.removeAttribute("aria-valuenow");
    appUpdateProgressText.textContent = message;
    appUpdateProgressText.title = message;
  } else {
    const clamped = Math.max(0, Math.min(100, percent));
    appUpdateFill.classList.remove("is-indeterminate");
    appUpdateFill.style.width = `${clamped}%`;
    appUpdateBar.setAttribute("aria-valuenow", String(Math.round(clamped)));
    appUpdateProgressText.textContent =
      `${Math.round(clamped)}%${message ? ` · ${message}` : ""}`;
    appUpdateProgressText.title = appUpdateProgressText.textContent;
  }
}

async function registerAppUpdateEvents(): Promise<void> {
  try {
    await listen<AppUpdateProgress>("app-update-progress", (event) => {
      if (appUpdateState !== "downloading") return;
      setAppUpdateProgress(event.payload.percent, event.payload.message);
    });
  } catch {
    // Preview sem Tauri: sem eventos, a tela continua utilizável.
  }
}

async function openRepository(): Promise<void> {
  appRepoHint.hidden = true;
  // Preview: abre direto no clique (preserva o gesto p/ o navegador).
  if (!previewMode) {
    try {
      await invoke("open_repository");
      return;
    } catch {
      // Cai para a abertura direta abaixo.
    }
  }
  const opened = window.open(
    "https://github.com/wyrdwrks/astro-a50-updater",
    "_blank",
    "noopener",
  );
  if (!opened) {
    appRepoHint.hidden = false;
    appRepoHint.textContent = "Não consegui abrir o navegador. Acesse github.com/wyrdwrks/astro-a50-updater.";
  }
}

// ---------------------------------------------------------------------------
// Ligações da interface
// ---------------------------------------------------------------------------

btnRead.addEventListener("click", () => void readState(true));
btnCheckAppUpdate.addEventListener("click", () => void checkAppUpdate(false));
btnInstallAppUpdate.addEventListener("click", () => void installAppUpdate());
btnRepo.addEventListener("click", () => void openRepository());
afwInput.addEventListener("change", () => {
  const file = afwInput.files?.[0];
  if (file) void handleAfwFile(file);
  afwInput.value = "";
});

btnRecoveryWrite.addEventListener("click", () => {
  if (writing || previewMode) return;
  if (zeroRadioComponents(deviceState).length === 0) return;
  prepareRecovery();
  if (!recoveryPackageReady()) {
    renderRecovery();
    return;
  }
  requestWriteConfirmation(btnRecoveryWrite);
});

btnGotoRecovery.addEventListener("click", () => {
  if (!writing) showSection("recuperacao");
});

btnWrite.addEventListener("click", () => requestWriteConfirmation(btnWrite));
btnEuropaCancel.addEventListener("click", () => {
  europaModalBackdrop.hidden = true;
  confirmationReturnFocus.focus();
});
btnEuropaContinue.addEventListener("click", () => {
  europaAcknowledged = true;
  europaModalBackdrop.hidden = true;
  openConfirmation();
});
europaModalBackdrop.addEventListener("click", (event) => {
  if (event.target === europaModalBackdrop) {
    europaModalBackdrop.hidden = true;
    confirmationReturnFocus.focus();
  }
});
btnCancel.addEventListener("click", closeConfirmation);
modalBackdrop.addEventListener("click", (event) => {
  if (event.target === modalBackdrop) closeConfirmation();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!europaModalBackdrop.hidden) {
    europaModalBackdrop.hidden = true;
    confirmationReturnFocus.focus();
  } else if (!modalBackdrop.hidden) {
    closeConfirmation();
  }
});
confirmInput.addEventListener("input", () => {
  btnConfirm.disabled = confirmInput.value.trim().toUpperCase() !== "GRAVAR";
});
confirmInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !btnConfirm.disabled) btnConfirm.click();
});
btnConfirm.addEventListener("click", () => {
  modalBackdrop.hidden = true;
  void startWrite();
});

btnStop.addEventListener("click", () => {
  if (stopRequested) return;
  stopRequested = true;
  btnStop.disabled = true;
  btnStop.textContent = "Parando no próximo ponto seguro…";
  appendLog("Parada solicitada. Aguardando o próximo ponto seguro.");
  void invoke("request_stop").catch((err: unknown) => {
    appendLog(`Falha ao pedir a parada: ${errorText(err)}`);
    btnStop.disabled = false;
    btnStop.textContent = "Parar com segurança";
    stopRequested = false;
  });
});

btnCopyLog.addEventListener("click", () => {
  void navigator.clipboard
    .writeText(logEl.textContent ?? "")
    .then(() => {
      btnCopyLog.textContent = "Registro copiado";
      setTimeout(() => (btnCopyLog.textContent = "Copiar registro"), 2000);
    })
    .catch(() => {
      btnCopyLog.textContent = "Não consegui copiar";
      setTimeout(() => (btnCopyLog.textContent = "Copiar registro"), 2000);
    });
});

// ---------------------------------------------------------------------------
// Abertura
// ---------------------------------------------------------------------------

renderPackages();
renderComponents();
renderWriteSummary();
renderRecovery();
renderAppUpdate();
const secaoInicial = new URLSearchParams(location.search).get("secao");
if (secaoInicial && panels.some((panel) => panel.dataset.panel === secaoInicial)) {
  showSection(secaoInicial);
}
void loadAppVersion();
void registerWriteEvents();
void registerAppUpdateEvents();
// Checagem silenciosa ao abrir: só o ponto no Sobre se houver novidade.
void checkAppUpdate(true);
void loadPackages()
  .then(() => readState(false))
  .then(() => {
    if (!lastKnownModel) void fetchLatestFirmware();
  });
