import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

import {
  applyStaticI18n,
  confirmationWord,
  getLocale,
  onLocaleChange,
  setLocale,
  t,
  tp,
  translateBackendError,
  translatorFor,
  type Locale,
  type MessageKey,
} from "./i18n";
import {
  packageSituation,
  type PackageDiffSummary,
} from "./package-situation";
import {
  recoveryPackageId as chooseRecoveryPackageId,
  recoveryUnavailable,
} from "./recovery-source";
import {
  APP_UPDATE_CHECK_INTERVAL_MS,
  appUpdateModalDecision,
} from "./app-update";

// ---------------------------------------------------------------------------
// Contrato IPC com o backend Rust (comandos Tauri, serde em camelCase)
// ---------------------------------------------------------------------------

type ComponentId = "tx_mcu" | "tx_radio" | "rx_mcu" | "rx_radio";
type PackageId = "online" | "acc" | "custom";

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
  batteryCharging: boolean | null;
  headsetResponding: boolean;
  headsetDocked: boolean | null;
  headsetOn: boolean | null;
  interfaceInfo: string | null;
  error: string | null;
}

// Polling leve de 1 s (read_live_state): só o que muda com o aparelho
// parado; versões principais vêm da última leitura completa.
interface LiveState {
  connected: boolean;
  busy: boolean;
  model: string | null;
  modelLabel: string | null;
  writeAllowed: boolean;
  headsetRadio: number | null;
  battery: number | null;
  batteryCharging: boolean | null;
  headsetResponding: boolean;
  headsetDocked: boolean | null;
  headsetOn: boolean | null;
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
  code: string;
  current: (s: DeviceState) => number | null;
  target: (t: Targets) => number | null;
}

const COMPONENTS: ComponentDef[] = [
  {
    id: "tx_mcu",
    code: "TX_MCU",
    current: (s) => s.baseMain,
    target: (t) => t.txMcu,
  },
  {
    id: "tx_radio",
    code: "TX_RADIO",
    current: (s) => s.baseRadio,
    target: (t) => t.txRadio,
  },
  {
    id: "rx_mcu",
    code: "RX_MCU",
    current: (s) => s.headsetMain,
    target: (t) => t.rxMcu,
  },
  {
    id: "rx_radio",
    code: "RX_RADIO",
    current: (s) => s.headsetRadio,
    target: (t) => t.rxRadio,
  },
];

function componentName(def: ComponentDef): string {
  return t(`component.${def.id}` as MessageKey);
}

// Rótulo do pacote traduzido pelo id; o label cru do backend nunca é
// exibido em en. Custom mantém o nome do arquivo escolhido.
// O programa não distribui firmware: "acc" só existe quando o backend
// encontra e valida o pacote do ASTRO Command Center clássico
// instalado neste computador (Gen 4); sem ACC, ele nem é oferecido.
function packageLabel(pkg: FirmwarePackage): string {
  if (pkg.id === "online") return t("pkg.online.label");
  if (pkg.id === "acc") return t("pkg.acc.label");
  return pkg.label;
}

function packageDescription(pkg: FirmwarePackage): string {
  if (pkg.id === "online") {
    return t(pkg.model === "europa" ? "pkg.online.descEuropa" : "pkg.online.descMimas");
  }
  if (pkg.id === "acc") return t("pkg.acc.desc");
  return t("pkg.custom.desc");
}

// ---------------------------------------------------------------------------
// Estado da tela
// ---------------------------------------------------------------------------

let previewMode = false;
let deviceState: DeviceState | null = null;
// Nenhum pacote até o backend responder: sem firmware distribuído, a
// lista só mostra o que existe (ACC instalado, online buscado, .afw).
let packages: FirmwarePackage[] = [];
let selectedPackageId: PackageId = "online";
// Seleção explícita do usuário (ou da Recuperação) não é trocada
// quando o pacote online chega atrasado.
let selectionExplicit = false;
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
let appUpdateError: Msg | null = null;
let appUpdateSilentPending = true;
// Modal da atualização: versão dispensada com "Depois" (silencia o
// modal dela nesta abertura; volta só versão mais nova ou na próxima
// abertura — ver app-update.ts) e aviso aguardando desbloquear
// (gravação ou outro modal em andamento).
let appUpdateDismissedVersion: string | null = null;
let appUpdateModalPending = false;
// Polling de 1 s em todas as telas (ver refreshState/scheduleStatePoll).
let activeSection = "estado";
let stateReadInFlight: Promise<void> | null = null;
let stateReadKind: "full" | "live" | null = null;
let fullReadQueued = false;
let pollTimer: number | null = null;
// Seleções padrão já calculadas para um aparelho conectado: a
// sincronização preserva as escolhas em vez de recalcular tudo.
let selectionDefaultsReady = false;
let pollFailures = 0;
let headsetFailures = 0;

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
const packageSituationEl = el<HTMLParagraphElement>("package-situation");
const afwInput = el<HTMLInputElement>("afw-input");
const afwError = el<HTMLParagraphElement>("afw-error");
const componentList = el<HTMLDivElement>("component-list");
const componentsNote = el<HTMLParagraphElement>("components-note");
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
const btnRecoveryRetry = el<HTMLButtonElement>("btn-recovery-retry");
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
const recoveryEmpty = el<HTMLDivElement>("recovery-empty");
const recoveryEmptyIcon = el<HTMLSpanElement>("recovery-empty-icon");
const recoveryEmptyTitle = el<HTMLHeadingElement>("recovery-empty-title");
const recoveryEmptyPurpose = el<HTMLParagraphElement>("recovery-empty-purpose");
const recoveryEmptyNext = el<HTMLParagraphElement>("recovery-empty-next");
const recoveryWhatCard = el<HTMLDivElement>("recovery-what-card");
const recoveryHowCard = el<HTMLDivElement>("recovery-how-card");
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
const btnAppUpdateNotesFull = el<HTMLButtonElement>("btn-app-update-notes-full");
const appUpdateProgress = el<HTMLDivElement>("app-update-progress");
const appUpdateBar = el<HTMLDivElement>("app-update-bar");
const appUpdateFill = el<HTMLDivElement>("app-update-fill");
const appUpdateProgressText = el<HTMLSpanElement>("app-update-progress-text");
const btnCheckAppUpdate = el<HTMLButtonElement>("btn-check-app-update");
const btnInstallAppUpdate = el<HTMLButtonElement>("btn-install-app-update");
const appUpdateModalBackdrop = el<HTMLDivElement>("app-update-modal-backdrop");
const appUpdateModalBody = el<HTMLParagraphElement>("app-update-modal-body");
const appUpdateModalNotes = el<HTMLParagraphElement>("app-update-modal-notes");
const btnAppUpdateModalNotesFull = el<HTMLButtonElement>(
  "btn-app-update-modal-notes-full",
);
const appUpdateModalHint = el<HTMLParagraphElement>("app-update-modal-hint");
const btnAppUpdateLater = el<HTMLButtonElement>("btn-app-update-later");
const btnAppUpdateNow = el<HTMLButtonElement>("btn-app-update-now");
const langButtons = Array.from(
  document.querySelectorAll<HTMLButtonElement>(".lang-switch__btn"),
);
const navItems = Array.from(document.querySelectorAll<HTMLButtonElement>(".nav__item"));
const panels = Array.from(document.querySelectorAll<HTMLElement>("[data-panel]"));

// Trava de navegação: durante a gravação, fica no Registro.
function showSection(name: string): void {
  activeSection = name;
  for (const item of navItems) {
    const active = item.dataset.section === name;
    item.classList.toggle("is-active", active);
    if (active) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  }
  for (const panel of panels) panel.hidden = panel.dataset.panel !== name;
  // Notas truncadas só dá para medir com o painel visível.
  if (name === "sobre") scheduleNotesTruncationCheck();
  // Sincronização contínua: Estado e Atualização relêem completo ao
  // entrar; as demais telas fazem a leitura leve. O polling de 1 s
  // segue em qualquer tela (sidebar sempre coerente).
  if (!writing && !previewMode && deviceState !== null) {
    const kind = name === "estado" || name === "atualizacao" ? "full" : "live";
    void refreshState(kind, false).then(() => scheduleStatePoll());
  }
}
for (const item of navItems) {
  item.addEventListener("click", () => {
    if (!writing && item.dataset.section) showSection(item.dataset.section);
  });
}
btnCollapse.addEventListener("click", () => {
  const collapsed = appEl.classList.toggle("is-collapsed");
  btnCollapse.setAttribute("aria-expanded", String(!collapsed));
  btnCollapse.setAttribute(
    "aria-label",
    t(collapsed ? "collapse.expand" : "collapse.collapse"),
  );
});

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function fmtVersion(main: number | null, radio: number | null): string {
  if (main === null && radio === null) return "—";
  return `${main ?? "?"}.${radio ?? "?"}`;
}

function fmtNumber(value: number | null): string {
  return value === null ? t("comp.unknown") : String(value);
}

// Erro do backend "err:<codigo>|<detalhe>" traduzido pelo dicionário;
// texto fora do formato passa como veio (ver i18n.ts).
function errorText(err: unknown): string {
  return translateBackendError(err);
}

// Códigos de estágio/progresso do backend viram texto do idioma ativo.
function stageText(stage: string): string {
  const key = `stage.${stage}` as MessageKey;
  const text = t(key);
  return text === key ? stage : text;
}

function finishedMessage(message: string): string {
  // Sucesso: "ok:write-complete|<componentes>[;final-state-unread]".
  if (message.startsWith("ok:write-complete")) {
    const rest = message.slice("ok:write-complete".length).replace(/^\|/, "");
    const unread = rest.includes(";final-state-unread");
    const components = rest.replace(";final-state-unread", "").trim();
    let text = components
      ? t("result.writeComplete", { components })
      : t("result.done");
    if (unread) text += ` ${t("result.finalStateUnread")}`;
    return text;
  }
  return errorText(message);
}

function appUpdateProgressMessage(message: string): string {
  if (message.startsWith("err:")) return errorText(message);
  const [code, version] = message.split("|", 2);
  switch (code) {
    case "update-downloading":
      return version
        ? t("appUpdate.progress.downloadingVersion", { version })
        : t("appUpdate.progress.downloading");
    case "update-installing":
      return t("appUpdate.progress.installing");
    case "update-installed-restarting":
      return t("appUpdate.progress.restarting");
    default:
      return message;
  }
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Mensagem guardada como chave+parâmetros para re-renderizar no idioma
// novo sem perder o estado (status, erro do .afw, updater, resultado).
// Parâmetro pode ser outra chave ou um erro do backend ainda cru.
type MsgParam =
  | string
  | number
  | { key: MessageKey; params?: Record<string, MsgParam> }
  | { backendError: unknown };

interface Msg {
  key: MessageKey;
  params?: Record<string, MsgParam>;
}

function renderMsg(msg: Msg): string {
  if (!msg.params) return t(msg.key);
  const resolved: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(msg.params)) {
    resolved[name] =
      typeof value === "object"
        ? "backendError" in value
          ? errorText(value.backendError)
          : renderMsg(value)
        : value;
  }
  return t(msg.key, resolved);
}

function isEuropa(): boolean {
  return deviceState?.model === "europa";
}

function isHeadsetComponent(id: ComponentId): boolean {
  return id === "rx_mcu" || id === "rx_radio";
}

// Sem headset, só a base grava: componentes do headset nem aparecem.
// Europa fica fora — presença não validada em hardware Gen 3.
function headsetWriteBlockedFor(state: DeviceState | null): boolean {
  return (
    state?.connected === true &&
    state.model === "mimas" &&
    !state.headsetResponding
  );
}

function headsetWriteBlocked(): boolean {
  return headsetWriteBlockedFor(deviceState);
}

function visibleComponents(): ComponentDef[] {
  return headsetWriteBlocked()
    ? COMPONENTS.filter((c) => !isHeadsetComponent(c.id))
    : COMPONENTS;
}

function pruneBlockedHeadsetSelection(): void {
  if (!headsetWriteBlocked()) return;
  for (const id of [...selectedComponents]) {
    if (isHeadsetComponent(id)) selectedComponents.delete(id);
  }
}

/** Pacotes do modelo detectado; pacote de outro modelo nunca é oferecido. */
function visiblePackages(): FirmwarePackage[] {
  const model = deviceState?.model;
  const list = model ? packages.filter((p) => p.model === model) : packages;
  return orderPackages(list);
}

function selectedPackage(): FirmwarePackage | null {
  const visible = visiblePackages();
  return visible.find((p) => p.id === selectedPackageId) ?? visible[0] ?? null;
}

// Recuperação (ACC instalado) primeiro, depois Atual (online);
// arquivo manual por último. A ordem é só visual: a seleção padrão
// continua sendo o Atual (online) fora da recuperação.
function orderPackages(list: FirmwarePackage[]): FirmwarePackage[] {
  const rank: Record<PackageId, number> = { acc: 0, online: 1, custom: 2 };
  return [...list].sort((a, b) => rank[a.id] - rank[b.id]);
}

// Pacote do ACC instalado presente para o modelo conectado (Gen 4).
function accPackagePresent(): boolean {
  const model = deviceState?.model;
  return packages.some(
    (p) => p.id === "acc" && (!model || p.model === model),
  );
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
    stateModel.textContent = t(previewMode ? "state.unverified" : "state.searching");
    stateHealth.textContent = t(
      previewMode ? "state.cannotVerifyHere" : "state.checkingBaseHeadset",
    );
    stateNext.textContent = t(previewMode ? "state.openCompiled" : "state.fewMoments");
    stateBase.textContent = "—";
    stateHeadset.textContent = "—";
    stateBattery.textContent = "—";
    stateBatteryFill.style.width = "0%";
    stateBatteryHelp.textContent = t("battery.notChecked");
    stateConnectionHelp.textContent = t("connection.notChecked");
    stateInterface.textContent = "—";
    setHealthChip(stateBaseHealth, t("chip.checking"), "");
    setHealthChip(stateHeadsetHealth, t("chip.checking"), "");
    europaBanner.hidden = true;
    stateHint.hidden = true;
    renderRecovery();
    return;
  }

  const zeroRadios = zeroRadioComponents(s);
  const modelName = s.modelLabel ?? (s.model === "europa" ? "Astro A50 Gen 3 (Europa)" : s.model === "mimas" ? "Astro A50 Gen 4 (Mimas)" : "Astro A50");

  if (!s.connected) {
    stateModel.textContent = t("state.notFoundModel");
    stateHealth.textContent = t("state.noUsbTalk");
    stateNext.textContent = t("state.notFoundNext");
  } else if (!s.headsetResponding) {
    stateModel.textContent = modelName;
    stateHealth.textContent = t(
      s.headsetRadio === 0 ? "state.baseOffZero" : "state.baseOff",
    );
    stateNext.textContent = t(
      s.headsetRadio === 0 ? "state.headsetOffZeroNext" : "state.headsetOffNext",
    );
  } else if (zeroRadios.length > 0) {
    stateModel.textContent = modelName;
    stateHealth.textContent = t(
      zeroRadios.length > 1
        ? "state.zeroProblemBoth"
        : zeroRadios[0] === "tx_radio"
          ? "state.zeroProblemBase"
          : "state.zeroProblemHeadset",
    );
    stateNext.textContent = t("state.zeroNext");
  } else {
    stateModel.textContent = modelName;
    stateHealth.textContent = t("state.allGood");
    stateNext.textContent = t("state.allGoodNext");
  }

  stateBase.textContent = fmtVersion(s.baseMain, s.baseRadio);
  stateHeadset.textContent = fmtVersion(s.headsetMain, s.headsetRadio);
  stateHeadset.classList.toggle("is-zero", s.headsetRadio === 0);
  stateBase.classList.toggle("is-zero", s.baseRadio === 0);
  setHealthChip(
    stateBaseHealth,
    !s.connected
      ? t("chip.notFoundBase")
      : s.baseRadio === 0
        ? t("chip.needsRecovery")
        : t("chip.working"),
    !s.connected || s.baseRadio === 0 ? "warn" : "ok",
  );
  setHealthChip(
    stateHeadsetHealth,
    !s.connected
      ? t("chip.notFoundHeadset")
      : !s.headsetResponding
        ? t("chip.disconnected")
        : s.headsetRadio === 0
          ? t("chip.needsRecovery")
          : t("chip.working"),
    !s.connected || !s.headsetResponding || s.headsetRadio === 0 ? "warn" : "ok",
  );

  // Clamp defensivo: a tela nunca mostra mais de 100%.
  const battery =
    s.battery === null || !s.headsetResponding
      ? null
      : Math.max(0, Math.min(100, s.battery));
  const charging = s.batteryCharging === true;
  stateBattery.textContent = battery === null ? "—" : `${battery}%`;
  stateBatteryFill.style.width = battery === null ? "0%" : `${battery}%`;
  stateBatteryFill.classList.toggle("is-low", battery !== null && battery <= 20 && !charging);
  stateBatteryHelp.textContent =
    battery === null
      ? t(
          s.connected && !s.headsetResponding
            ? "battery.disconnected"
            : "battery.cannotCheck",
        )
      : battery <= 20
        ? t(charging ? "battery.lowCharging" : "battery.low")
        : t(charging ? "battery.charging" : "battery.enough");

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
  stateConnectionHelp.textContent = t(
    s.connected ? "connection.usbOk" : "connection.usbFail",
  );

  const isEuropa = s.model === "europa";
  europaBanner.hidden = !isEuropa;
  if (brandSub) brandSub.textContent = isEuropa ? "Gen 3" : "Gen 4";
  sideBase.textContent = fmtVersion(s.baseMain, s.baseRadio);
  sideHeadset.textContent = fmtVersion(s.headsetMain, s.headsetRadio);
  // Selo do hero coerente com a presença: base sem headset não é
  // "aparelho conectado" verde (sidebar acompanha via sideKey).
  if (!writing) {
    if (s.connected && s.headsetResponding) {
      setStatus("pill.connected", "ok");
    } else if (s.connected) {
      setStatus("pill.baseConnected", "busy", undefined, "side.baseOnly");
    } else {
      setStatus("pill.notFound", "error");
    }
  }
  recoveryIndication.hidden = !(s.connected && zeroRadios.length > 0);
  if (zeroRadios.length > 0) {
    recoveryIndicationText.innerHTML = t(
      zeroRadios.length > 1
        ? "rec.indicationBoth"
        : zeroRadios[0] === "tx_radio"
          ? "rec.indicationBase"
          : "rec.indicationHeadset",
    );
  }
  renderRecovery();
  stateHint.hidden = true;
}

// Rádios em 0 conhecidos (inclui o do headset desligado, de leitura
// anterior): serve para avisar, não para oferecer gravação.
function knownZeroRadioComponents(s: DeviceState | null): ComponentId[] {
  if (!s?.connected) return [];
  const zero: ComponentId[] = [];
  if (s.baseRadio === 0) zero.push("tx_radio");
  if (s.headsetRadio === 0) zero.push("rx_radio");
  return zero;
}

// Rádios em 0 graváveis agora: sem headset, só o da base.
function zeroRadioComponents(s: DeviceState | null): ComponentId[] {
  return knownZeroRadioComponents(s).filter(
    (id) => !(id === "rx_radio" && headsetWriteBlocked()),
  );
}

// Fonte da recuperação (lógica pura em recovery-source): Gen 4 usa o
// ACC instalado quando presente, senão o Atual (online) já buscado;
// Gen 3 só o online. Null = nenhuma fonte disponível agora.
function recoveryPackageId(): PackageId | null {
  const model = deviceState?.model;
  const present = packages
    .filter((pkg) => !model || pkg.model === model)
    .map((pkg) => pkg.id);
  return chooseRecoveryPackageId(model, present);
}

function recoveryPackageReady(): boolean {
  return recoveryPackageId() !== null;
}

// Sem ACC e sem internet (busca online falhou): a tela explica as
// opções em vez de oferecer pacote inexistente.
function recoverySourceUnavailable(): boolean {
  const model = deviceState?.model;
  const present = packages
    .filter((pkg) => !model || pkg.model === model)
    .map((pkg) => pkg.id);
  return recoveryUnavailable(model, present, onlineFetchState);
}

// Textos "o que será corrigido"/passo 2 conforme a fonte real.
function renderRecoveryTexts(): void {
  if (isEuropa()) {
    recoveryWhat.innerHTML = t("recovery.whatEuropa");
    recoveryStep2.textContent = t("recovery.step2Europa");
    return;
  }
  const source = recoveryPackageId();
  if (source === "acc") {
    recoveryWhat.innerHTML = t("recovery.whatMimasAcc");
    recoveryStep2.textContent = t("recovery.step2MimasAcc");
  } else if (source === "online") {
    recoveryWhat.innerHTML = t("recovery.whatMimasOnline");
    recoveryStep2.textContent = t("recovery.step2MimasOnline");
  } else if (recoverySourceUnavailable()) {
    recoveryWhat.innerHTML = t("recovery.whatMimasUnavailable");
    recoveryStep2.textContent = t("recovery.step2MimasUnavailable");
  } else {
    // Ainda buscando (ACC instalado e/ou online): texto do caminho
    // online, que é o que está sendo procurado.
    recoveryWhat.innerHTML = t("recovery.whatMimasOnline");
    recoveryStep2.textContent = t("recovery.step2MimasOnline");
  }
}

function recoveryWriteLabel(zero: ComponentId[]): string {
  if (zero.length > 1) return t("recovery.btnBoth");
  return t(zero[0] === "tx_radio" ? "recovery.btnBase" : "recovery.btnHeadset");
}

// Estado vazio da Recuperação: sem rádio gravável em 0, os cards de
// ação somem e o status ocupa o centro da tela. "Tudo certo" só com
// base e headset respondendo; desconectado/bloqueado têm selo próprio.
const RECOVERY_EMPTY_ICONS = {
  ok: '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  warn: '<svg viewBox="0 0 24 24" width="34" height="34"><path d="M12 4L21 20H3z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/><path d="M12 10v4.5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17.2" r="1.2" fill="currentColor"/></svg>',
  neutral:
    '<svg viewBox="0 0 24 24" width="34" height="34"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M12 7.5V12l3 2" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
} as const;

const recoveryPurpose = (): string => t("recovery.purpose");
const recoveryHardReset = (): string => t("recovery.hardReset");

function showRecoveryEmpty(
  kind: keyof typeof RECOVERY_EMPTY_ICONS,
  title: string,
  purpose: string,
  next: string,
): void {
  // Idempotente: re-render com o mesmo conteúdo não mexe no aria-live.
  const unchanged =
    !recoveryEmpty.hidden &&
    recoveryEmpty.classList.contains(`recovery-empty--${kind}`) &&
    recoveryEmptyTitle.textContent === title &&
    recoveryEmptyPurpose.innerHTML === purpose &&
    recoveryEmptyNext.innerHTML === next;
  if (!unchanged) {
    recoveryEmpty.className = `card recovery-empty recovery-empty--${kind}`;
    recoveryEmptyIcon.innerHTML = RECOVERY_EMPTY_ICONS[kind];
    recoveryEmptyTitle.textContent = title;
    recoveryEmptyPurpose.innerHTML = purpose;
    recoveryEmptyNext.innerHTML = next;
  }
  recoveryEmpty.hidden = false;
  recoveryWhatCard.hidden = true;
  recoveryHowCard.hidden = true;
  btnRecoveryWrite.hidden = true;
  btnRecoveryRetry.hidden = true;
}

// Recuperação grava direto daqui; sem rádio em 0, nada é oferecido.
function renderRecovery(): void {
  renderRecoveryTexts();
  const zero = zeroRadioComponents(deviceState);
  const headsetZeroBlocked =
    headsetWriteBlocked() &&
    knownZeroRadioComponents(deviceState).includes("rx_radio");
  btnRecoveryWrite.textContent = recoveryWriteLabel(zero);
  if (!deviceState?.connected) {
    if (deviceState === null && !previewMode) {
      recoveryStatus.textContent = t("recovery.checking");
      showRecoveryEmpty(
        "neutral",
        t("recovery.checking"),
        t("recovery.checkingPurpose"),
        recoveryPurpose(),
      );
    } else if (previewMode) {
      recoveryStatus.textContent = t("recovery.unverifiedText");
      showRecoveryEmpty(
        "neutral",
        t("recovery.unverifiedTitle"),
        t("recovery.unverifiedText"),
        recoveryPurpose(),
      );
    } else {
      recoveryStatus.textContent = t("recovery.statusNotConnected");
      showRecoveryEmpty(
        "neutral",
        t("recovery.notConnectedTitle"),
        t("recovery.notConnectedText"),
        recoveryPurpose(),
      );
    }
    return;
  }
  if (zero.length === 0) {
    if (writing) {
      recoveryStatus.textContent = t("recovery.statusWriting");
      showRecoveryEmpty(
        "neutral",
        t("recovery.writingTitle"),
        t("recovery.writingText"),
        "",
      );
    } else if (headsetZeroBlocked) {
      recoveryStatus.textContent = t("recovery.headsetZeroBlockedStatus");
      showRecoveryEmpty(
        "warn",
        t("recovery.headsetZeroBlockedTitle"),
        t("recovery.headsetZeroBlockedText"),
        recoveryHardReset(),
      );
    } else if (!deviceState.headsetResponding) {
      recoveryStatus.textContent = t("recovery.headsetDisconnectedStatus");
      showRecoveryEmpty(
        "warn",
        t("recovery.headsetDisconnectedTitle"),
        t("recovery.headsetDisconnectedText"),
        recoveryHardReset(),
      );
    } else {
      recoveryStatus.textContent = t("recovery.okTitle");
      showRecoveryEmpty(
        "ok",
        t("recovery.okTitle"),
        recoveryPurpose(),
        t("recovery.okNextLead") + recoveryHardReset(),
      );
    }
    return;
  }
  recoveryEmpty.hidden = true;
  recoveryWhatCard.hidden = false;
  recoveryHowCard.hidden = false;
  const ready = recoveryPackageReady();
  const unavailable = !ready && recoverySourceUnavailable();
  // Sem fonte, o botão de gravar some (nada de pacote inexistente) e
  // entra o Tentar de novo, que relê o ACC instalado e busca online.
  btnRecoveryWrite.hidden = unavailable;
  btnRecoveryRetry.hidden =
    ready || writing || onlineFetchState === "loading";
  btnRecoveryRetry.textContent = t("recovery.retryBtn");
  btnRecoveryRetry.disabled =
    previewMode || onlineFetchState === "loading" ||
    appUpdateState === "downloading";
  btnRecoveryWrite.disabled =
    writing || previewMode || deviceState.writeAllowed === false || !ready ||
    appUpdateState === "downloading";
  recoveryStatus.textContent = writing
    ? t("recovery.statusWriting")
    : unavailable && !isEuropa()
      ? t("recovery.statusUnavailable")
      : !ready
        ? t(
            onlineFetchState === "loading" || onlineFetchState === "idle"
              ? "recovery.statusNotReadyLoading"
              : "recovery.statusNotReady",
          )
        : t(zero.length > 1 ? "recovery.statusWillWriteBoth" : "recovery.statusWillWriteOne", {
            pkg: t(
              isEuropa()
                ? "recovery.pkgEuropa"
                : recoveryPackageId() === "acc"
                  ? "recovery.pkgAcc"
                  : "recovery.pkgOnline",
            ),
          }) +
          (headsetZeroBlocked ? t("recovery.statusHeadsetZeroAlso") : "");
}

// Prepara a recuperação: fonte real do modelo, só o(s) rádio(s) em 0.
// Com ACC instalado usa ele; sem ACC busca o Atual online (e relê a
// lista, para o ACC recém-instalado aparecer sem reiniciar o programa).
function prepareRecovery(): void {
  const source = recoveryPackageId();
  if (source) {
    selectedPackageId = source;
    selectionExplicit = true;
    prepareRecoverySelection();
    return;
  }
  prepareRecoverySelection();
  void refreshRecoverySources();
}

// Relê os pacotes locais (ACC instalado) e, se ainda faltar fonte,
// busca o firmware atual online. Falhando os dois, renderRecovery
// mostra as opções (internet, instalar o ACC clássico, .afw manual).
async function refreshRecoverySources(): Promise<void> {
  await loadPackages();
  const source = recoveryPackageId();
  if (source) {
    selectedPackageId = source;
    selectionExplicit = true;
    if (zeroRadioComponents(deviceState).length > 0) {
      prepareRecoverySelection();
    }
    renderRecovery();
    return;
  }
  await fetchLatestFirmware();
  const fetched = recoveryPackageId();
  if (fetched) {
    selectedPackageId = fetched;
    selectionExplicit = true;
  }
  if (zeroRadioComponents(deviceState).length > 0) {
    prepareRecoverySelection();
  }
  renderRecovery();
}

function prepareRecoverySelection(): void {
  const zero = zeroRadioComponents(deviceState);
  selectionDefaultsReady = deviceState?.connected === true;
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
  // Polling roda em todas as telas, mas nunca puxa a navegação:
  // fora de Estado/Recuperação, o episódio fica armado para quando
  // o usuário voltar à tela Estado.
  if (activeSection !== "estado" && activeSection !== "recuperacao") return;
  if (!recoveryAutoArmed) return;
  recoveryAutoArmed = false;
  prepareRecovery();
  showSection("recuperacao");
}

type StatusKind = "ok" | "error" | "busy" | "";

interface StatusMsg extends Msg {
  kind: StatusKind;
  sideKey?: MessageKey;
}

let lastStatus: StatusMsg = { key: "pill.checking", kind: "busy" };

function setStatus(
  key: MessageKey,
  kind: StatusKind,
  params?: Record<string, MsgParam>,
  sideKey?: MessageKey,
): void {
  lastStatus = { key, kind, params, sideKey };
  applyStatus();
}

function applyStatus(): void {
  const text = renderMsg(lastStatus);
  stateStatusText.textContent = text;
  stateStatus.className =
    "connection-pill" + (lastStatus.kind ? ` connection-pill--${lastStatus.kind}` : "");
  stateStatus.title = text;
  sideDot.className = "dot" + (lastStatus.kind ? ` is-${lastStatus.kind}` : "");
  sideStatusText.textContent = writing
    ? t("side.writing")
    : lastStatus.sideKey
      ? t(lastStatus.sideKey)
      : lastStatus.kind === "ok"
        ? t("side.connected")
        : lastStatus.kind === "error"
          ? t("side.notFound")
          : lastStatus.kind === "busy"
            ? t("side.reading")
            : t("side.preview");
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

function packageDiffSummary(pkg: FirmwarePackage): PackageDiffSummary {
  const summary: PackageDiffSummary = {
    baseDiff: 0,
    baseUnknown: 0,
    headsetDiff: 0,
    headsetUnknown: 0,
  };
  if (!deviceState?.connected) return summary;
  for (const def of COMPONENTS) {
    const current = def.current(deviceState);
    const target = def.target(pkg.targets);
    const headset = isHeadsetComponent(def.id);
    if (current === null || target === null) {
      if (headset) summary.headsetUnknown += 1;
      else summary.baseUnknown += 1;
    } else if (current !== target) {
      if (headset) summary.headsetDiff += 1;
      else summary.baseDiff += 1;
    }
  }
  return summary;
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

// Frase acima dos pacotes: firmware atual x pacote selecionado,
// sem misturar as duas comparações (lógica pura em package-situation).
function renderPackageSituation(): void {
  const visible = visiblePackages();
  const online = visible.find((pkg) => pkg.id === "online") ?? null;
  const installed = installedPackage();
  const selected = selectedPackage();
  const result = packageSituation({
    connected: deviceState?.connected === true,
    previewMode,
    headsetBlocked: headsetWriteBlocked(),
    headsetResponding: deviceState?.headsetResponding === true,
    zeroWritable: zeroRadioComponents(deviceState).length,
    zeroBlockedHeadset:
      headsetWriteBlocked() &&
      knownZeroRadioComponents(deviceState).includes("rx_radio"),
    onlineFetchState,
    translator: translatorFor(getLocale()),
    selectedId: selected?.id ?? "",
    selectedLabel: selected ? packageLabel(selected) : "",
    selectedDiff: selected
      ? packageDiffSummary(selected)
      : { baseDiff: 0, baseUnknown: 0, headsetDiff: 0, headsetUnknown: 0 },
    onlineDiff: online ? packageDiffSummary(online) : null,
    installedId: installed?.id ?? null,
    installedLabel: installed ? packageLabel(installed) : null,
  });
  packageSituationEl.className =
    "package-situation" + (result.kind ? ` package-situation--${result.kind}` : "");
  packageSituationEl.innerHTML = result.html;
}

// Reconstruir a lista no polling não pode roubar o foco de quem
// está navegando por teclado nos pacotes/componentes.
function focusedInputKey(container: HTMLElement): string | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLInputElement) || !container.contains(active)) {
    return null;
  }
  return active.dataset.focusKey ?? null;
}

function restoreInputFocus(container: HTMLElement, key: string | null): void {
  if (!key) return;
  const next = container.querySelector<HTMLInputElement>(
    `input[data-focus-key="${key}"]`,
  );
  if (next && !next.disabled) next.focus({ preventScroll: true });
}

function renderPackages(): void {
  const focusKey = focusedInputKey(packageList);
  renderPackageSituation();
  packageList.innerHTML = "";
  const visible = visiblePackages();
  const effectiveSelectedId = selectedPackage()?.id ?? null;
  if (visible.length === 0 && !previewMode && onlineFetchState === "offline") {
    // Nenhum pacote existe agora: dizer as opções em vez de uma
    // lista vazia (o status online abaixo detalha a falha).
    const empty = document.createElement("p");
    empty.className = "package-empty";
    empty.textContent = t("pkg.noneAvailable");
    packageList.append(empty);
  }
  for (const pkg of visible) {
    const label = document.createElement("label");
    label.className =
      "package-card" +
      (pkg.id === effectiveSelectedId ? " is-selected" : "") +
      (packageDiffCount(pkg) === 0 ? " is-installed" : "") +
      (writing ? " is-disabled" : "");

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "package";
    radio.value = pkg.id;
    radio.dataset.focusKey = `package-${pkg.id}`;
    radio.checked = pkg.id === effectiveSelectedId;
    radio.disabled = writing;
    radio.addEventListener("change", () => {
      selectedPackageId = pkg.id;
      selectionExplicit = true;
      renderPackages();
      recalcDefaultComponents();
      renderComponents();
      renderWriteSummary();
    });

    const title = document.createElement("span");
    title.className = "package-card__label";
    title.textContent = packageLabel(pkg);

    const desc = document.createElement("p");
    desc.className = "package-card__desc";
    desc.textContent = packageDescription(pkg);

    const targets = document.createElement("p");
    targets.className = "package-card__targets";
    targets.innerHTML =
      `${t("pkg.targetsBase")} <span class="mono">${fmtVersion(pkg.targets.txMcu, pkg.targets.txRadio)}</span>` +
      ` · ${t("pkg.targetsHeadset")} <span class="mono">${fmtVersion(pkg.targets.rxMcu, pkg.targets.rxRadio)}</span>`;

    label.append(radio, title, desc, targets);
    if (packageDiffCount(pkg) === 0) {
      const badge = document.createElement("span");
      badge.className = "package-card__installed";
      badge.textContent = t(
        pkg.id === "online" ? "pkg.installedOnline" : "pkg.installed",
      );
      label.append(badge);
    }
    packageList.append(label);
  }
  restoreInputFocus(packageList, focusKey);
}

// ---------------------------------------------------------------------------
// Renderização: componentes
// ---------------------------------------------------------------------------

function recalcDefaultComponents(): void {
  selectedComponents.clear();
  selectionDefaultsReady = deviceState?.connected === true;
  if (!deviceState || !deviceState.connected) return;
  const targets = selectedPackage()?.targets;
  if (!targets) return;
  for (const def of visibleComponents()) {
    const current = def.current(deviceState);
    const target = def.target(targets);
    if (current !== null && target !== null && current !== target) {
      selectedComponents.add(def.id);
    }
  }
}

function addNewlyAvailableHeadsetComponents(): void {
  if (!deviceState?.connected || headsetWriteBlocked()) return;
  const targets = selectedPackage()?.targets;
  if (!targets) return;
  for (const def of COMPONENTS) {
    if (!isHeadsetComponent(def.id)) continue;
    const current = def.current(deviceState);
    const target = def.target(targets);
    if (current !== null && target !== null && current !== target) {
      selectedComponents.add(def.id);
    }
  }
}

function renderComponents(): void {
  const focusKey = focusedInputKey(componentList);
  pruneBlockedHeadsetSelection();
  componentList.innerHTML = "";
  const targets = selectedPackage()?.targets ?? null;
  if (!targets) {
    componentsCard.hidden = true;
    componentsNote.hidden = true;
    return;
  }
  const visible = visibleComponents();
  const anyDiffers = visible.some((def) => {
    const current = deviceState ? def.current(deviceState) : null;
    const target = def.target(targets);
    return current !== null && target !== null && current !== target;
  });
  // Sem diferenças graváveis, a seção some (ex.: só o headset difere
  // e ele está desconectado — a frase acima dos pacotes explica).
  componentsCard.hidden = !anyDiffers;
  componentsNote.hidden = !headsetWriteBlocked();
  componentsNote.textContent = headsetWriteBlocked()
    ? t("comp.headsetDisconnectedNote")
    : "";
  for (const def of visible) {
    const current = deviceState ? def.current(deviceState) : null;
    const target = def.target(targets);
    const differs = current !== null && target !== null && current !== target;
    const same = current !== null && target !== null && current === target;

    const row = document.createElement("label");
    row.className = "component-row" + (writing ? " is-disabled" : "");

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.focusKey = `component-${def.id}`;
    checkbox.checked = !same && selectedComponents.has(def.id);
    checkbox.disabled = writing || same;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedComponents.add(def.id);
      else selectedComponents.delete(def.id);
      renderWriteSummary();
    });

    const name = document.createElement("span");
    name.className = "component-row__name";
    name.textContent = componentName(def);
    const code = document.createElement("span");
    code.className = "component-row__code mono";
    code.textContent = ` ${def.code}`;
    name.append(code);

    const versions = document.createElement("span");
    versions.className = "component-row__versions";
    if (same) selectedComponents.delete(def.id);
    versions.innerHTML = same
      ? `<span class="mono">${fmtNumber(current)}</span> <span class="updated">${t("comp.updated")}</span>`
      : `${t("comp.current")} <span class="mono">${fmtNumber(current)}</span>` +
        ` → ${t("comp.target")} <span class="mono">${fmtNumber(target)}</span>`;

    row.append(checkbox, name);
    if (differs) {
      const tag = document.createElement("span");
      tag.className = "tag tag--diff";
      tag.textContent = t("comp.differsTag");
      row.append(tag);
    }
    row.append(versions);
    componentList.append(row);
  }
  restoreInputFocus(componentList, focusKey);
}

function renderWriteSummary(): void {
  const pkg = selectedPackage();
  pruneBlockedHeadsetSelection();
  const writable = pkg
    ? visibleComponents().filter((c) => {
        if (!selectedComponents.has(c.id)) return false;
        const current = deviceState ? c.current(deviceState) : null;
        const target = c.target(pkg.targets);
        return target !== null && current !== target;
      })
    : [];
  const names = writable.map((c) => componentName(c));
  writeCard.hidden = names.length === 0;
  if (previewMode) {
    writeSummary.textContent = t("write.summaryPreview");
  } else if (!deviceState?.connected) {
    writeSummary.textContent = t("write.summaryNotConnected");
  } else if (names.length === 0) {
    writeSummary.textContent = t("write.summaryNone");
  } else {
    writeSummary.textContent = tp("write.summary", names.length, {
      label: pkg ? packageLabel(pkg) : "",
      names: names.join(", "),
    });
  }
  btnWrite.disabled =
    writing || previewMode || !deviceState?.connected ||
    deviceState?.writeAllowed === false || names.length === 0 ||
    appUpdateState === "downloading";
}

function setWritingUi(active: boolean): void {
  writing = active;
  if (active) stopStatePoll();
  btnRead.disabled = active;
  afwInput.disabled = active;
  btnStop.hidden = !active;
  navWriting.hidden = !active;
  for (const item of navItems) item.disabled = active;
  if (active) { showSection("registro"); sideDot.className = "dot is-busy"; sideStatusText.textContent = t("side.writing"); }
  btnStop.disabled = false;
  btnStop.textContent = t("log.stop");
  renderPackages();
  renderComponents();
  renderWriteSummary();
  renderRecovery();
  renderAppUpdate();
  // Checagem silenciosa adiada enquanto gravava: roda ao terminar.
  // Modal de atualização que esperava a gravação também abre agora.
  if (!active && appUpdateSilentPending) void checkAppUpdate(true);
  if (!active) maybeShowAppUpdateModal();
  if (!active) scheduleStatePoll();
}

// ---------------------------------------------------------------------------
// Leitura do estado (completa e polling leve de 1 s) e dos pacotes
// ---------------------------------------------------------------------------

// Falhas seguidas toleradas antes de marcar desconectado/sem headset:
// um timeout isolado (reenumeração USB, sem fio ocupado) não derruba
// a tela; ~3 s de falha contínua, sim.
const POLL_FAILURE_TOLERANCE = 3;

function pollAllowed(): boolean {
  return (
    document.visibilityState === "visible" &&
    modalBackdrop.hidden &&
    europaModalBackdrop.hidden &&
    appUpdateModalBackdrop.hidden &&
    !writing &&
    appUpdateState !== "downloading" &&
    !previewMode &&
    deviceState !== null
  );
}

function stopStatePoll(): void {
  if (pollTimer !== null) {
    window.clearTimeout(pollTimer);
    pollTimer = null;
  }
}

// Agenda a próxima leitura leve ~1 s após o início da anterior (sem
// empilhar: o timer só nasce com a leitura anterior concluída).
function scheduleStatePoll(delayMs = 1000): void {
  stopStatePoll();
  if (!pollAllowed()) return;
  pollTimer = window.setTimeout(() => {
    pollTimer = null;
    if (!pollAllowed()) return;
    const started = performance.now();
    void refreshState("live", false).then(() => {
      scheduleStatePoll(Math.max(0, 1000 - (performance.now() - started)));
    });
  }, delayMs);
}

// Leitura única por vez: pedido completo durante uma leve entra na
// fila e roda logo depois; os demais reaproveitam a em andamento.
function refreshState(kind: "full" | "live", manual: boolean): Promise<void> {
  if (writing && kind === "live") return Promise.resolve();
  if (stateReadInFlight) {
    // Completa só entra na fila atrás de uma leve; atrás de outra
    // completa seria reler à toa.
    if (kind === "full" && stateReadKind === "live") fullReadQueued = true;
    return stateReadInFlight;
  }
  stateReadInFlight = (async () => {
    let next: "full" | "live" = kind;
    let nextManual = manual;
    for (;;) {
      fullReadQueued = false;
      stateReadKind = next;
      if (next === "full") await readFullState(nextManual);
      else await readLiveState();
      if (!fullReadQueued || writing) break;
      next = "full";
      nextManual = false;
    }
  })().finally(() => {
    stateReadInFlight = null;
    stateReadKind = null;
  });
  return stateReadInFlight;
}

async function readState(manual: boolean): Promise<void> {
  await refreshState("full", manual);
  scheduleStatePoll();
}

async function readFullState(manual: boolean): Promise<void> {
  if (writing) return;
  // "Verificando" só na abertura e no clique: reler ao entrar na tela
  // não pode piscar o selo a cada navegação.
  const showBusy = manual || deviceState === null;
  if (showBusy) setStatus("pill.checking", "busy");
  // Assinatura sem bateria: carga mudando não reseta seleções.
  const relevant = (d: DeviceState | null) =>
    d &&
    JSON.stringify([
      d.connected, d.model, d.baseMain, d.baseRadio,
      d.headsetMain, d.headsetRadio, d.headsetResponding, d.headsetDocked, d.headsetOn, d.interfaceInfo,
    ]);
  const prevSignature = relevant(deviceState);
  const prevState = deviceState;
  try {
    const state = await invoke<DeviceState>("read_state");
    deviceState = state;
    previewMode = false;
    previewBanner.hidden = true;
    pollFailures = 0;
    headsetFailures = 0;
    if (state.connected) {
      setStatus("pill.connected", "ok");
      stateHint.hidden = true;
    } else {
      if (state.error) {
        setStatus("pill.notFoundDetail", "error", {
          detail: { backendError: state.error },
        });
      } else {
        setStatus("pill.notFound", "error");
      }
      stateHint.hidden = false;
      stateHint.textContent = t("state.hintCheck");
    }
  } catch (err) {
    // Fora do Tauri (navegador) o invoke falha: entra em modo preview.
    if (!manual && deviceState === null) {
      previewMode = true;
      previewBanner.hidden = false;
      setStatus("pill.previewAccess", "");
    } else {
      setStatus("pill.readFailed", "error", { detail: { backendError: err } });
    }
  } finally {
    renderState();
    // Sem mudança no aparelho, não reconstruir pacotes/componentes.
    // Com mudança, preservar pacote e seleções do usuário: só
    // recalcular padrões na primeira conexão/troca de modelo, e
    // remarcar o headset quando ele volta a ficar disponível.
    if (relevant(deviceState) !== prevSignature) {
      const modelChanged =
        prevState?.connected === true &&
        deviceState?.connected === true &&
        prevState.model !== deviceState.model;
      if (deviceState?.connected && (!selectionDefaultsReady || modelChanged)) {
        recalcDefaultComponents();
      } else if (
        !headsetWriteBlocked() &&
        (headsetWriteBlockedFor(prevState) ||
          // O polling leve detecta a volta antes da versão principal;
          // é esta leitura completa que traz o dado para marcar.
          (prevState?.headsetMain == null &&
            deviceState?.headsetMain != null))
      ) {
        addNewlyAvailableHeadsetComponents();
      }
      renderPackages();
      renderComponents();
      renderWriteSummary();
    }
    maybeAutoOpenRecovery();
    const model = deviceState?.model ?? null;
    if (model && model !== lastKnownModel) {
      lastKnownModel = model;
      europaAcknowledged = false;
      void fetchLatestFirmware();
    }
  }
}

// Polling leve: mescla no estado conhecido sem reconstruir a tela.
// Só re-renderiza se algo visível mudou (sem piscar nem anunciar de
// novo no aria-live a cada segundo).
async function readLiveState(): Promise<void> {
  if (!pollAllowed()) return;
  let live: LiveState;
  try {
    live = await invoke<LiveState>("read_live_state");
  } catch {
    registerPollFailure(null);
    return;
  }
  if (live.busy) return; // gravando/instalando: pausa, não é falha
  if (!live.connected) {
    registerPollFailure(live);
    return;
  }
  pollFailures = 0;
  const prev = deviceState;
  if (!prev) return;

  // Headset parou de responder: tolera falhas seguidas antes de
  // apagar bateria/carregando da tela. Mas presença negativa
  // confirmada pela base (desligado e fora da base) vale na hora:
  // bateria/rádio cacheados não seguram o estado antigo.
  const presenceConfirmedOff =
    live.headsetDocked === false && live.headsetOn === false;
  if (!live.headsetResponding && prev.headsetResponding && !presenceConfirmedOff) {
    headsetFailures += 1;
    if (headsetFailures < POLL_FAILURE_TOLERANCE) return;
  } else {
    headsetFailures = 0;
  }

  const merged: DeviceState = {
    ...prev,
    connected: true,
    model: live.model,
    modelLabel: live.modelLabel,
    writeAllowed: live.writeAllowed,
    headsetRadio: live.headsetRadio ?? prev.headsetRadio,
    battery: live.headsetResponding ? (live.battery ?? prev.battery) : null,
    batteryCharging: live.headsetResponding
      ? (live.batteryCharging ?? prev.batteryCharging)
      : null,
    headsetResponding: live.headsetResponding,
    headsetDocked: live.headsetDocked,
    headsetOn: live.headsetOn,
    interfaceInfo: live.interfaceInfo,
    error: null,
  };
  const changed = JSON.stringify(merged) !== JSON.stringify(prev);
  deviceState = merged;
  if (changed) {
    if (!prev.connected) setStatus("pill.connected", "ok");
    stateHint.hidden = true;
    renderState();
    // Pacotes/componentes só dependem de conexão/modelo/rádio/presença.
    if (
      !prev.connected ||
      prev.model !== merged.model ||
      prev.headsetRadio !== merged.headsetRadio ||
      prev.headsetResponding !== merged.headsetResponding
    ) {
      if (headsetWriteBlockedFor(prev) && !headsetWriteBlocked()) {
        addNewlyAvailableHeadsetComponents();
      }
      renderPackages();
      renderComponents();
      renderWriteSummary();
    }
  }

  // Reconectou, trocou de modelo/interface, headset voltou ou rádio
  // mudou: leitura completa para versões principais frescas.
  if (
    !prev.connected ||
    prev.model !== merged.model ||
    prev.interfaceInfo !== merged.interfaceInfo ||
    (!prev.headsetResponding && merged.headsetResponding) ||
    (live.headsetRadio !== null && live.headsetRadio !== prev.headsetRadio)
  ) {
    fullReadQueued = true;
  } else if (changed) {
    maybeAutoOpenRecovery();
  }
}

function registerPollFailure(live: LiveState | null): void {
  pollFailures += 1;
  const prev = deviceState;
  // Mantém o último estado conhecido durante a tolerância.
  if (prev?.connected && pollFailures < POLL_FAILURE_TOLERANCE) return;
  if (!prev || !prev.connected) return; // já exibido como desconectado
  deviceState = {
    connected: false,
    model: null,
    modelLabel: null,
    writeAllowed: false,
    baseMain: null,
    baseRadio: null,
    headsetMain: null,
    headsetRadio: null,
    battery: null,
    batteryCharging: null,
    headsetResponding: false,
    headsetDocked: null,
    headsetOn: null,
    interfaceInfo: live?.interfaceInfo ?? null,
    error: live?.error ?? null,
  };
  if (live?.error) {
    setStatus("pill.notFoundDetail", "error", {
      detail: { backendError: live.error },
    });
  } else {
    setStatus("pill.notFound", "error");
  }
  stateHint.hidden = false;
  stateHint.textContent = t("state.hintCheck");
  renderState();
  renderPackages();
  renderComponents();
  renderWriteSummary();
}

async function loadPackages(): Promise<void> {
  try {
    const list = await invoke<FirmwarePackage[]>("list_packages");
    if (Array.isArray(list)) {
      // Contrato: "acc" só vem se o arquivo do ACC clássico existir
      // neste computador e validar. Id desconhecido nunca é oferecido.
      const local = list.filter(
        (pkg) => pkg.id === "acc" || pkg.id === "online" || pkg.id === "custom",
      );
      const byId = new Map<PackageId, FirmwarePackage>();
      for (const pkg of packages) {
        if (pkg.id === "custom" || pkg.id === "online") byId.set(pkg.id, pkg);
      }
      for (const pkg of local) byId.set(pkg.id, pkg);
      // Sem ACC na resposta, o pacote some da lista (nunca fantasma).
      if (!local.some((pkg) => pkg.id === "acc")) byId.delete("acc");
      packages = orderPackages([...byId.values()]);
      if (
        packages.length > 0 &&
        !packages.some((pkg) => pkg.id === selectedPackageId)
      ) {
        selectedPackageId =
          packages.find((pkg) => pkg.id === "online")?.id ?? packages[0].id;
      }
    }
  } catch {
    // Preview: nenhum pacote é oferecido sem o backend.
  }
  renderPackages();
  renderComponents();
  renderWriteSummary();
  renderRecovery();
  refreshOnlineRemaining();
}

// Status do pacote online guardado como descritor: na troca de idioma,
// a hora é reformatada com o locale ativo.
let onlineStatusMsg: Msg & { checkedAt?: number } = {
  key: "update.onlineSearching",
};

function renderOnlineStatus(): void {
  const { checkedAt, ...msg } = onlineStatusMsg;
  const params: Record<string, MsgParam> = { ...msg.params };
  if (checkedAt !== undefined) {
    params.time = new Date(checkedAt).toLocaleTimeString(getLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  onlineStatus.textContent = renderMsg({ key: msg.key, params });
}

function setOnlineStatus(msg: Msg & { checkedAt?: number }): void {
  onlineStatusMsg = msg;
  renderOnlineStatus();
}

// O que resta sem o online depende do ACC estar instalado; se ele
// aparecer depois (Tentar de novo), o aviso acompanha.
function onlineRemainingKey(model: string): MessageKey {
  if (previewMode) return "online.remainingPreview";
  if (model === "europa") return "online.remainingEuropa";
  return accPackagePresent()
    ? "online.remainingMimasAcc"
    : "online.remainingMimasNoAcc";
}

function refreshOnlineRemaining(): void {
  if (onlineFetchState !== "offline") return;
  if (!onlineStatusMsg.params?.remaining) return;
  onlineStatusMsg = {
    ...onlineStatusMsg,
    params: {
      ...onlineStatusMsg.params,
      remaining: {
        key: onlineRemainingKey(deviceState?.model ?? "mimas"),
      },
    },
  };
  renderOnlineStatus();
}

let fetchInFlight: Promise<void> | null = null;

function fetchLatestFirmware(): Promise<void> {
  if (fetchInFlight) return fetchInFlight;
  fetchInFlight = fetchLatestFirmwareOnce().finally(() => {
    fetchInFlight = null;
  });
  return fetchInFlight;
}

async function fetchLatestFirmwareOnce(): Promise<void> {
  const model = deviceState?.model ?? "mimas";
  onlineFetchState = "loading";
  renderPackageSituation();
  setOnlineStatus({ key: "update.onlineSearching" });
  try {
    const pkg = await invoke<FirmwarePackage>("fetch_latest_firmware", { model });
    onlineFetchState = "ready";
    packages = orderPackages([...packages.filter((p) => p.id !== "online"), pkg]);
    // Com rádio em 0, a seleção é a fonte da recuperação (ACC quando
    // presente, senão este online); sem rádio em 0, o Atual vira o
    // padrão só se o usuário ainda não escolheu um pacote.
    const recoveryActive = zeroRadioComponents(deviceState).length > 0;
    if (recoveryActive) {
      const source = recoveryPackageId();
      if (source) {
        selectedPackageId = source;
        selectionExplicit = true;
      }
    } else if (!selectionExplicit) {
      selectedPackageId = "online";
    }
    setOnlineStatus({
      key: "online.checkedAt",
      checkedAt: Date.now(),
      params: {
        base: fmtVersion(pkg.targets.txMcu, pkg.targets.txRadio),
        headset: fmtVersion(pkg.targets.rxMcu, pkg.targets.rxRadio),
      },
    });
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
    renderPackages();
    const remainingKey = onlineRemainingKey(model);
    setOnlineStatus(
      previewMode
        ? {
            key: "online.previewCannot",
            params: { remaining: { key: remainingKey } },
          }
        : {
            key: "online.noConnection",
            params: {
              detail: { backendError: err },
              remaining: { key: remainingKey },
            },
          },
    );
    renderRecovery();
  }
}

// ---------------------------------------------------------------------------
// Arquivo .afw próprio
// ---------------------------------------------------------------------------

let afwErrorMsg: Msg | null = null;

function renderAfwError(): void {
  afwError.hidden = afwErrorMsg === null;
  afwError.textContent = afwErrorMsg ? renderMsg(afwErrorMsg) : "";
}

function setAfwError(msg: Msg | null): void {
  afwErrorMsg = msg;
  renderAfwError();
}

async function handleAfwFile(file: File): Promise<void> {
  setAfwError(null);
  try {
    const buffer = await file.arrayBuffer();
    const bytes = Array.from(new Uint8Array(buffer));
    const pkg = await invoke<FirmwarePackage>("parse_afw", {
      bytes,
      filename: file.name,
    });
    if (deviceState?.model && pkg.model !== deviceState.model) {
      setAfwError({
        key: "afw.modelMismatch",
        params: {
          fileModel: { key: pkg.model === "europa" ? "model.gen3" : "model.gen4" },
          deviceModel: {
            key: deviceState.model === "europa" ? "model.gen3" : "model.gen4",
          },
        },
      });
      return;
    }
    packages = orderPackages([...packages.filter((p) => p.id !== "custom"), pkg]);
    selectedPackageId = "custom";
    selectionExplicit = true;
    renderPackages();
    recalcDefaultComponents();
    renderComponents();
    renderWriteSummary();
  } catch (err) {
    setAfwError(
      previewMode
        ? { key: "afw.previewCannot" }
        : { key: "afw.readFailed", params: { detail: { backendError: err } } },
    );
  }
}

// ---------------------------------------------------------------------------
// Gravação: progresso, log e resultado
// ---------------------------------------------------------------------------

const progressRows = new Map<ComponentId, {
  fill: HTMLDivElement;
  bar: HTMLDivElement;
  detail: HTMLSpanElement;
  row: HTMLDivElement;
  nameEl: HTMLSpanElement;
  waiting: boolean;
}>();

let progressComponents: ComponentId[] = [];

function buildProgressRows(components: ComponentId[]): void {
  progressComponents = components;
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
    name.textContent = `${componentName(def)} (${def.code})`;
    const detail = document.createElement("span");
    detail.className = "progress-row__detail mono";
    detail.textContent = t("log.waiting");
    head.append(name, detail);
    const bar = document.createElement("div");
    bar.className = "progress-bar";
    bar.setAttribute("role", "progressbar");
    bar.setAttribute("aria-label", t("log.progressAria", { name: componentName(def) }));
    bar.setAttribute("aria-valuemin", "0");
    bar.setAttribute("aria-valuemax", "100");
    bar.setAttribute("aria-valuenow", "0");
    const fill = document.createElement("div");
    fill.className = "progress-bar__fill";
    bar.append(fill);
    row.append(head, bar);
    progressList.append(row);
    progressRows.set(id, { fill, bar, detail, row, nameEl: name, waiting: true });
  }
}

function renderProgressLabels(): void {
  for (const id of progressComponents) {
    const entry = progressRows.get(id);
    if (!entry) continue;
    const def = componentDef(id);
    entry.nameEl.textContent = `${componentName(def)} (${def.code})`;
    entry.bar.setAttribute(
      "aria-label",
      t("log.progressAria", { name: componentName(def) }),
    );
    if (entry.waiting) entry.detail.textContent = t("log.waiting");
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
      entry.bar.setAttribute("aria-valuenow", String(Math.round(percent)));
      entry.waiting = false;
      const chunks =
        p.chunks > 0
          ? ` · ${t("log.chunk", { chunk: p.chunk, chunks: p.chunks })}`
          : "";
      entry.detail.textContent =
        `${percent.toFixed(0)}%${chunks}${p.stage ? ` · ${stageText(p.stage)}` : ""}` +
        (p.message ? ` · ${p.message.startsWith("err:") ? errorText(p.message) : p.message}` : "");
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

type ResultState =
  | { kind: "finished"; finished: WriteFinished }
  | { kind: "startError"; error: unknown }
  | null;

let resultState: ResultState = null;

function renderResult(): void {
  if (!resultState) {
    resultEl.hidden = true;
    return;
  }
  const success =
    resultState.kind === "finished" && resultState.finished.success;
  resultEl.hidden = false;
  resultEl.className = `result ${success ? "result--ok" : "result--error"}`;
  resultEl.innerHTML = "";
  const title = document.createElement("p");
  title.className = "result__title";
  title.textContent =
    resultState.kind === "startError"
      ? t("result.startFailed")
      : t(success ? "result.done" : "result.notDone");
  const message = document.createElement("p");
  // Mensagem do backend pode vir como err:<codigo> ou texto pronto.
  message.textContent =
    resultState.kind === "startError"
      ? errorText(resultState.error)
      : finishedMessage(resultState.finished.message);
  resultEl.append(title, message);
  if (resultState.kind === "finished" && !success) {
    const reset = document.createElement("p");
    reset.innerHTML = t("result.hardReset");
    resultEl.append(reset);
  }
}

async function handleFinished(finished: WriteFinished): Promise<void> {
  stopRequested = false;
  setWritingUi(false);

  resultState = { kind: "finished", finished };
  renderResult();
  if (!finished.success) {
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
  const pkg = selectedPackage();
  if (!pkg) return;
  pruneBlockedHeadsetSelection();
  const components = visibleComponents()
    .filter((c) => selectedComponents.has(c.id))
    .map((c) => c.id);
  if (components.length === 0) return;

  resultState = null;
  renderResult();
  logEmpty.hidden = true;
  progressArea.hidden = false;
  logEl.textContent = "";
  buildProgressRows(components);
  stopRequested = false;
  setWritingUi(true);
  // Polling/leitura em andamento termina antes de abrir p/ gravar
  // (o backend também serializa o acesso HID).
  if (stateReadInFlight) await stateReadInFlight;
  appendLog(
    t("log.startLine", {
      label: packageLabel(pkg),
      components: components.join(", "),
    }),
  );

  try {
    await invoke("start_write", {
      request: {
        packageId: pkg.id,
        components,
        europaAcknowledged: isEuropa() && europaAcknowledged,
        // Palavra digitada no idioma ativo (GRAVAR/WRITE); o backend
        // valida a palavra do locale enviado.
        confirmationWord: confirmationWord(),
        locale: getLocale(),
      },
    });
    // O fim chega pelo evento write-finished.
  } catch (err) {
    setWritingUi(false);
    resultState = { kind: "startError", error: err };
    renderResult();
    appendLog(t("log.startErrorLine", { detail: errorText(err) }));
  }
}

// ---------------------------------------------------------------------------
// Confirmação explícita (digitar GRAVAR/WRITE)
// ---------------------------------------------------------------------------

function buildConfirmationBody(): void {
  const pkg = selectedPackage();
  if (!pkg) {
    modalBody.innerHTML = "";
    return;
  }
  pruneBlockedHeadsetSelection();
  const items = visibleComponents()
    .filter((c) => selectedComponents.has(c.id))
    .map((c) => {
      const current = deviceState ? c.current(deviceState) : null;
      const target = c.target(pkg.targets);
      return `<li><strong>${componentName(c)}</strong> (${c.code}): ` +
        `<span class="mono">${fmtNumber(current)} → ${fmtNumber(target)}</span></li>`;
    })
    .join("");
  modalBody.innerHTML =
    `<p>${t("modal.body", {
      label: escapeHtml(packageLabel(pkg)),
      base: fmtVersion(pkg.targets.txMcu, pkg.targets.txRadio),
      headset: fmtVersion(pkg.targets.rxMcu, pkg.targets.rxRadio),
    })}</p><ul>${items}</ul>`;
}

function validateConfirm(): void {
  btnConfirm.disabled =
    confirmInput.value.trim().toUpperCase() !== confirmationWord();
}

function openConfirmation(): void {
  stopStatePoll();
  buildConfirmationBody();
  confirmInput.value = "";
  validateConfirm();
  modalBackdrop.hidden = false;
  confirmInput.focus();
}

let confirmationReturnFocus: HTMLButtonElement = btnWrite;

function closeConfirmation(): void {
  modalBackdrop.hidden = true;
  confirmationReturnFocus.focus();
  scheduleStatePoll();
  // Aviso de atualização do aplicativo que esperava este modal.
  maybeShowAppUpdateModal();
}

// Gravação (Atualização e Recuperação): modal Europa (Gen 3) e depois a palavra.
function requestWriteConfirmation(opener: HTMLButtonElement): void {
  if (appUpdateState === "downloading") return;
  confirmationReturnFocus = opener;
  if (isEuropa() && !europaAcknowledged) {
    stopStatePoll();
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
    appUpdateState === "installed" ||
    // Rechecagem periódica ou erro com versão já conhecida: o ponto
    // âmbar continua enquanto a atualização estiver pendente.
    ((appUpdateState === "checking" || appUpdateState === "error") &&
      appUpdateInfo !== null);
  navUpdateDot.hidden = !pending;
  if (pending) navSobre.setAttribute("aria-label", t("nav.sobreUpdateAria"));
  else navSobre.removeAttribute("aria-label");

  let text: string;
  let kind = "";
  switch (appUpdateState) {
    case "checking":
      text = t("appUpdate.checking");
      break;
    case "uptodate":
      kind = "ok";
      text = t("appUpdate.upToDate");
      break;
    case "available":
      kind = "available";
      text =
        t("appUpdate.available", {
          version: appVersionLabel(appUpdateInfo?.version ?? ""),
        }) +
        t(writing ? "appUpdate.availableWriting" : "appUpdate.availableInstall");
      break;
    case "downloading":
      kind = "available";
      text = t("appUpdate.downloading", {
        version: appVersionLabel(appUpdateInfo?.version ?? ""),
      });
      break;
    case "installed":
      kind = "ok";
      text = t("appUpdate.installed");
      break;
    case "error":
      kind = "error";
      text = appUpdateError ? renderMsg(appUpdateError) : "";
      break;
    default:
      text = t(writing ? "appUpdate.idleWriting" : "appUpdate.initial");
  }
  appUpdateStatus.textContent = text;
  appUpdateStatus.className =
    "app-update__status" + (kind ? ` app-update__status--${kind}` : "");

  const notes = appUpdateInfo?.body?.trim() ?? "";
  appUpdateNotes.hidden = !(notes && appUpdateState === "available");
  if (!appUpdateNotes.hidden) appUpdateNotes.textContent = notes;
  // Link para as notas na íntegra só com truncamento real (medido
  // após o layout); sem notas ou sem truncar, sem link.
  btnAppUpdateNotesFull.hidden = true;
  if (!appUpdateNotes.hidden) scheduleNotesTruncationCheck();

  appUpdateProgress.hidden = appUpdateState !== "downloading";
  btnCheckAppUpdate.disabled = busy || writing;
  btnCheckAppUpdate.textContent = t(
    appUpdateState === "checking" ? "appUpdate.checkingBtn" : "appUpdate.checkBtn",
  );
  btnInstallAppUpdate.hidden = !(
    appUpdateInfo && (appUpdateState === "available" || appUpdateState === "error")
  );
  btnInstallAppUpdate.disabled = busy || writing;
  btnInstallAppUpdate.textContent = t(
    appUpdateState === "error" ? "appUpdate.retryBtn" : "appUpdate.installBtn",
  );
  renderAppUpdateModal();
}

async function checkAppUpdate(silent: boolean): Promise<void> {
  if (writing) {
    // Gravação bloqueia o updater: a checagem automática (abertura ou
    // periódica) fica pendente e roda ao terminar a gravação.
    if (silent) appUpdateSilentPending = true;
    return;
  }
  if (appUpdateState === "checking" || appUpdateState === "downloading") return;
  if (silent) appUpdateSilentPending = false;
  appUpdateState = "checking";
  renderAppUpdate();
  try {
    const update = await invoke<AppUpdate | null>("check_app_update");
    appUpdateInfo = update;
    appUpdateState = update ? "available" : "uptodate";
    if (update && silent) {
      // Só a checagem automática avisa no modal; a manual já mostra o
      // resultado no Sobre, onde a pessoa está olhando.
      appUpdateModalPending = true;
    }
    if (!update) appUpdateModalPending = false;
  } catch (err) {
    if (silent) {
      // Offline: sem erro visível. Versão já conhecida continua
      // pendente (ponto âmbar e modal já dispensado não voltam).
      appUpdateState = appUpdateInfo ? "available" : "idle";
    } else {
      appUpdateState = "error";
      appUpdateError = previewMode
        ? { key: "appUpdate.checkPreviewOnly" }
        : {
            key: "appUpdate.checkFailed",
            params: { detail: { backendError: err } },
          };
    }
  }
  renderAppUpdate();
  maybeShowAppUpdateModal();
}

// Modal de atualização do aplicativo (padrão do launcher WyrdWrks,
// adaptado): abre quando a checagem automática acha versão nova e
// nada bloqueia; durante gravação ou com outro modal aberto, o aviso
// espera e abre ao desbloquear. "Depois" silencia aquela versão
// nesta abertura (ponto âmbar continua); volta só versão mais nova
// ou na próxima abertura. Regra pura em app-update.ts.
let appUpdateReturnFocus: HTMLElement | null = null;

function renderAppUpdateModal(): void {
  const version = appUpdateInfo?.version ?? "";
  appUpdateModalBody.textContent = t("appUpdate.modal.body", {
    version: appVersionLabel(version),
  });
  const notes = appUpdateInfo?.body?.trim() ?? "";
  appUpdateModalNotes.hidden = !notes;
  if (notes) appUpdateModalNotes.textContent = notes;
  btnAppUpdateModalNotesFull.hidden = true;
  if (!appUpdateModalBackdrop.hidden && notes) scheduleNotesTruncationCheck();
}

function maybeShowAppUpdateModal(): void {
  if (!appUpdateModalPending) return;
  const decision = appUpdateModalDecision({
    version: appUpdateInfo?.version ?? null,
    dismissedVersion: appUpdateDismissedVersion,
    writing,
    modalOpen:
      !modalBackdrop.hidden ||
      !europaModalBackdrop.hidden ||
      !appUpdateModalBackdrop.hidden,
    installing: appUpdateState === "downloading",
  });
  if (decision === "skip") {
    appUpdateModalPending = false;
    return;
  }
  if (decision === "wait") return;
  appUpdateModalPending = false;
  const active = document.activeElement;
  appUpdateReturnFocus =
    active instanceof HTMLElement && active !== document.body ? active : null;
  stopStatePoll();
  appUpdateModalHint.hidden = true;
  renderAppUpdateModal();
  appUpdateModalBackdrop.hidden = false;
  scheduleNotesTruncationCheck();
  // Foco no "Depois": nada acontece sem a pessoa escolher atualizar.
  btnAppUpdateLater.focus();
}

function dismissAppUpdateModal(): void {
  if (appUpdateModalBackdrop.hidden) return;
  appUpdateDismissedVersion = appUpdateInfo?.version ?? appUpdateDismissedVersion;
  appUpdateModalPending = false;
  appUpdateModalBackdrop.hidden = true;
  const target =
    appUpdateReturnFocus?.isConnected && !appUpdateReturnFocus.hasAttribute("disabled")
      ? appUpdateReturnFocus
      : navSobre;
  appUpdateReturnFocus = null;
  target.focus();
  scheduleStatePoll();
}

async function installAppUpdate(): Promise<void> {
  if (writing || !appUpdateInfo || appUpdateState === "downloading") return;
  appUpdateState = "downloading";
  stopStatePoll();
  // Leitura em andamento termina antes do download/instalação.
  if (stateReadInFlight) await stateReadInFlight;
  setAppUpdateProgress(null, { key: "appUpdate.preparing" });
  renderAppUpdate();
  renderWriteSummary();
  renderRecovery();
  try {
    const installed = await invoke<boolean>("install_app_update");
    if (installed) {
      appUpdateState = "installed";
    } else {
      appUpdateState = "error";
      appUpdateError = { key: "appUpdate.installIncomplete" };
    }
  } catch (err) {
    appUpdateState = "error";
    appUpdateError = {
      key: "appUpdate.installFailed",
      params: { detail: { backendError: err } },
    };
  }
  renderAppUpdate();
  renderWriteSummary();
  renderRecovery();
  scheduleStatePoll();
}

let appUpdateProgressState: {
  percent: number | null;
  message: Msg | string;
} | null = null;

function setAppUpdateProgress(
  percent: number | null,
  message: Msg | string,
): void {
  appUpdateProgressState = { percent, message };
  renderAppUpdateProgress();
}

function renderAppUpdateProgress(): void {
  if (!appUpdateProgressState) return;
  const { percent } = appUpdateProgressState;
  const message =
    typeof appUpdateProgressState.message === "string"
      ? appUpdateProgressState.message
      : renderMsg(appUpdateProgressState.message);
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
      setAppUpdateProgress(event.payload.percent, appUpdateProgressMessage(event.payload.message));
    });
  } catch {
    // Preview sem Tauri: sem eventos, a tela continua utilizável.
  }
}

// Truncamento real das notas: o clamp corta em 4 linhas no Sobre
// (3 na janela estreita) e 6 no modal (4 na estreita); se o conteúdo
// passa da altura visível, oferece o link para a release. Medição
// adiada para depois do layout e refeita ao entrar no Sobre, abrir o
// modal, trocar idioma ou redimensionar.
let notesTruncationFrame = 0;
function scheduleNotesTruncationCheck(): void {
  cancelAnimationFrame(notesTruncationFrame);
  notesTruncationFrame = requestAnimationFrame(() => {
    const measure = (notes: HTMLElement, link: HTMLButtonElement): void => {
      link.hidden =
        notes.hidden ||
        !appUpdateInfo ||
        notes.scrollHeight <= notes.clientHeight + 1;
    };
    measure(appUpdateNotes, btnAppUpdateNotesFull);
    measure(
      appUpdateModalNotes,
      btnAppUpdateModalNotesFull,
    );
    if (appUpdateModalBackdrop.hidden) btnAppUpdateModalNotesFull.hidden = true;
  });
}
window.addEventListener("resize", scheduleNotesTruncationCheck);

let appRepoHintKey: "appUpdate.repoOpenFailed" | "appUpdate.notesFullFailed" =
  "appUpdate.repoOpenFailed";

async function openReleaseNotes(
  hint: HTMLElement = appRepoHint,
): Promise<void> {
  const version = appUpdateInfo?.version;
  if (!version) return;
  hint.hidden = true;
  if (!previewMode) {
    try {
      await invoke("open_release_notes", { version });
      return;
    } catch {
      // Cai para a abertura direta abaixo.
    }
  }
  // Preview: mesma URL validada (só dígitos e . - +), nunca texto livre.
  const clean = version.trim().replace(/^[vV]/, "");
  const opened =
    /^[0-9][0-9A-Za-z.+-]*$/.test(clean) && !clean.includes("..")
      ? window.open(
          `https://github.com/wyrdwrks/astro-a50-updater/releases/tag/v${clean}`,
          "_blank",
          "noopener",
        )
      : null;
  if (!opened) {
    hint.hidden = false;
    appRepoHintKey = "appUpdate.notesFullFailed";
    hint.textContent = t(appRepoHintKey);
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
    appRepoHintKey = "appUpdate.repoOpenFailed";
    appRepoHint.textContent = t(appRepoHintKey);
  }
}

// ---------------------------------------------------------------------------
// Ligações da interface
// ---------------------------------------------------------------------------

btnRead.addEventListener("click", () => void readState(true));
// Janela oculta/minimizada pausa o polling; ao voltar, lê na hora.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    if (!writing && !previewMode && deviceState !== null) {
      void refreshState("live", false).then(() => scheduleStatePoll());
    }
  } else {
    stopStatePoll();
  }
});
btnCheckAppUpdate.addEventListener("click", () => void checkAppUpdate(false));
btnInstallAppUpdate.addEventListener("click", () => void installAppUpdate());
btnRepo.addEventListener("click", () => void openRepository());
btnAppUpdateNotesFull.addEventListener("click", () => void openReleaseNotes());
btnAppUpdateModalNotesFull.addEventListener("click", () =>
  void openReleaseNotes(appUpdateModalHint),
);
btnAppUpdateLater.addEventListener("click", dismissAppUpdateModal);
appUpdateModalBackdrop.addEventListener("click", (event) => {
  if (event.target === appUpdateModalBackdrop) dismissAppUpdateModal();
});
btnAppUpdateNow.addEventListener("click", () => {
  // Fluxo existente: progresso e erro aparecem no card do Sobre.
  appUpdateModalPending = false;
  appUpdateModalBackdrop.hidden = true;
  appUpdateReturnFocus = null;
  showSection("sobre");
  navSobre.focus();
  void installAppUpdate();
});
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

btnRecoveryRetry.addEventListener("click", () => {
  if (writing || previewMode) return;
  if (zeroRadioComponents(deviceState).length === 0) return;
  void refreshRecoverySources();
});

btnGotoRecovery.addEventListener("click", () => {
  if (!writing) showSection("recuperacao");
});

btnWrite.addEventListener("click", () => requestWriteConfirmation(btnWrite));
btnEuropaCancel.addEventListener("click", () => {
  europaModalBackdrop.hidden = true;
  confirmationReturnFocus.focus();
  scheduleStatePoll();
  maybeShowAppUpdateModal();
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
    scheduleStatePoll();
    maybeShowAppUpdateModal();
  }
});
btnCancel.addEventListener("click", closeConfirmation);
modalBackdrop.addEventListener("click", (event) => {
  if (event.target === modalBackdrop) closeConfirmation();
});
document.addEventListener("keydown", (event) => {
  // Foco preso no modal aberto: Tab circula entre os controles dele.
  if (event.key === "Tab") {
    const backdrop = !europaModalBackdrop.hidden
      ? europaModalBackdrop
      : !modalBackdrop.hidden
        ? modalBackdrop
        : !appUpdateModalBackdrop.hidden
          ? appUpdateModalBackdrop
          : null;
    if (backdrop) {
      const focusables = Array.from(
        backdrop.querySelectorAll<HTMLElement>(
          "button:not(:disabled), input:not(:disabled)",
        ),
      );
      if (focusables.length > 0) {
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        } else if (!backdrop.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    return;
  }
  if (event.key !== "Escape") return;
  if (!europaModalBackdrop.hidden) {
    europaModalBackdrop.hidden = true;
    confirmationReturnFocus.focus();
    scheduleStatePoll();
    maybeShowAppUpdateModal();
  } else if (!modalBackdrop.hidden) {
    closeConfirmation();
  } else if (!appUpdateModalBackdrop.hidden) {
    // Esc no modal de atualização = "Depois".
    dismissAppUpdateModal();
  }
});
confirmInput.addEventListener("input", validateConfirm);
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
  btnStop.textContent = t("log.stopping");
  appendLog(t("log.stopRequestedLine"));
  void invoke("request_stop").catch((err: unknown) => {
    appendLog(t("log.stopFailedLine", { detail: errorText(err) }));
    btnStop.disabled = false;
    btnStop.textContent = t("log.stop");
    stopRequested = false;
  });
});

btnCopyLog.addEventListener("click", () => {
  void navigator.clipboard
    .writeText(logEl.textContent ?? "")
    .then(() => {
      btnCopyLog.textContent = t("log.copied");
      setTimeout(() => (btnCopyLog.textContent = t("log.copy")), 2000);
    })
    .catch(() => {
      btnCopyLog.textContent = t("log.copyFailed");
      setTimeout(() => (btnCopyLog.textContent = t("log.copy")), 2000);
    });
});

// ---------------------------------------------------------------------------
// Idioma: troca reflete na hora em tudo, sem perder pacote/seleções/
// estado e sem reiniciar o polling (só re-renderiza).
// ---------------------------------------------------------------------------

function applyLocale(): void {
  applyStaticI18n();
  for (const btn of langButtons) {
    btn.setAttribute(
      "aria-pressed",
      String(btn.dataset.locale === getLocale()),
    );
  }
  btnCollapse.setAttribute(
    "aria-label",
    t(
      appEl.classList.contains("is-collapsed")
        ? "collapse.expand"
        : "collapse.collapse",
    ),
  );
  renderState();
  applyStatus();
  renderPackages();
  renderComponents();
  renderWriteSummary();
  renderRecovery();
  renderAppUpdate();
  renderOnlineStatus();
  renderAfwError();
  renderResult();
  renderProgressLabels();
  renderAppUpdateProgress();
  btnStop.textContent = t(stopRequested ? "log.stopping" : "log.stop");
  btnCopyLog.textContent = t("log.copy");
  if (!appRepoHint.hidden) {
    appRepoHint.textContent = t(appRepoHintKey);
  }
  if (!appUpdateModalHint.hidden) {
    appUpdateModalHint.textContent = t("appUpdate.notesFullFailed");
  }
  if (!modalBackdrop.hidden) {
    buildConfirmationBody();
    validateConfirm();
  }
}

for (const btn of langButtons) {
  btn.addEventListener("click", () => {
    const locale = btn.dataset.locale as Locale | undefined;
    if (locale && locale !== getLocale()) setLocale(locale);
  });
}
onLocaleChange(applyLocale);

// ---------------------------------------------------------------------------
// Abertura
// ---------------------------------------------------------------------------

setLocale(getLocale(), false);
applyLocale();
const secaoInicial = new URLSearchParams(location.search).get("secao");
if (secaoInicial && panels.some((panel) => panel.dataset.panel === secaoInicial)) {
  showSection(secaoInicial);
}
void loadAppVersion();
void registerWriteEvents();
void registerAppUpdateEvents();
// Checagem silenciosa ao abrir e de hora em hora enquanto aberto
// (mesma cadência do launcher WyrdWrks): havendo versão nova, modal
// com versão e notas — nunca durante gravação nem com outro modal
// aberto; nesses casos o aviso espera (ver app-update.ts).
void checkAppUpdate(true);
window.setInterval(
  () => void checkAppUpdate(true),
  APP_UPDATE_CHECK_INTERVAL_MS,
);
void loadPackages()
  .then(() => readState(false))
  .then(() => {
    if (!lastKnownModel) void fetchLatestFirmware();
  });
