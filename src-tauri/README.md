# Backend do Astro A50 Updater (Tauri 2)

Estrutura seguindo a documentação oficial do Tauri 2
(<https://v2.tauri.app/pt-br/>): comandos `#[tauri::command]` em
`src/lib.rs` registrados com `generate_handler!`, argumentos do
`invoke` em camelCase, eventos Rust→frontend com `Emitter::emit`
(progresso, log e término da gravação, escutados com `listen`),
capabilities em `capabilities/default.json` e `tauri.conf.json` no
formato v2, com bundle NSIS + MSI para Windows.

Pré-requisitos de build no Windows (doc oficial, "Pré-requisitos"):
Microsoft C++ Build Tools ("Desenvolvimento para desktop com C++"),
WebView2 (Evergreen Bootstrapper), Rust via rustup (toolchain MSVC) e
Node LTS. MSI exige o recurso opcional VBSCRIPT ativado. Na raiz do
projeto: `npm run dev` (desenvolvimento) e `npm run build`
(instaladores NSIS/MSI).

## Crates

- `crates/a50-protocol` — protocolo puro, sem dependência de SO:
  report/wire, mapa de componentes, allowlist por operação, leitura de
  versões, parse de `.afw`, validação modelo × pacote e máquina de
  escrita sobre o trait `Transport` (testável com transporte falso;
  `cargo test -p a50-protocol`).
- `src-tauri` — app Tauri: comandos IPC, download e validação do
  firmware atual do servidor oficial da Astro
  (`update.astrogaming.com`, `mimas_a50.xml` / `europa_a50.xml`, sem
  cache local), leitura do pacote de recuperação do ASTRO Command
  Center clássico instalado neste computador (Gen 4: `list_packages`
  só retorna o id `acc` quando o arquivo da instalação existe e
  valida, e a gravação relê o pacote de lá), transporte HID Windows,
  log em arquivo e atualização automática do próprio aplicativo
  (`src/updater.rs`). O projeto não distribui firmware da
  Astro/Logitech: as fontes são o servidor oficial, o ACC instalado
  neste computador ou um arquivo `.afw` do usuário.

## Transporte HID

A crate `hidapi` (só `cfg(windows)`; fora do Windows há um stub que
retorna "somente Windows") escreve reports HID com o report ID no
byte 0 e lê com timeout, report ID incluído na resposta — a semântica
validada em hardware. Enumeração com VID/PID/usage_page prontos evita
montar SetupDi/HidD na mão via FFI unsafe; report, sequência, allowlist
e retries vivem no crate puro.

Enumeração: VID `0x9886`; Gen 4 (Mimas) PID normal `0x002C`
(bootloader `0x002A` quando a base está em DFU), preferindo
usage_page `0xff32` e interface `mi_06`. Gen 3 (Europa): PID
`0x0015`/`0x0014`, pelo protocolo compartilhado com o Gen 4 —
habilitado, mas **não testado em hardware real**; a interface mostra
aviso permanente e pede confirmação extra antes de gravar.

## Atualização automática do aplicativo

`src/updater.rs` expõe `check_app_update` (retorna
`{version, body}` ou `null`; erro de rede vira `null`, sem rejeitar) e
`install_app_update` (retorna `bool` e
emite `app-update-progress` com `{percent, message}`; `percent` é
`null` quando o servidor não informa o tamanho) e `open_repository`
(abre o repositório público no navegador, URL fixa no Rust). Por trás
estão `tauri-plugin-updater` e `tauri-plugin-opener`, registrados em
`src/lib.rs`, com capabilities mínimas em `capabilities/default.json`
(`updater:default` e `opener:allow-open-url` restrito à URL do
repositório).

O endpoint é o `latest.json` direto das releases públicas do GitHub
(`plugins.updater` no `tauri.conf.json`), sem token: a origem do
instalador é garantida pela assinatura conferida com a chave pública
embutida. No Windows o modo de instalação é `passive` e o artefato do
updater é o NSIS. O processo de release (tag, secrets, chave privada)
está no `CONTRIBUTING.md` da raiz.

As notas (`body`) não vêm do `notes` do `latest.json` — esse campo
carrega o texto genérico que o workflow grava ao criar o draft. Ao
detectar a versão nova, `check_app_update` busca o texto da release
publicada da tag na API pública do GitHub
(`repos/wyrdwrks/astro-a50-updater/releases/tags/v{versão}`, sem
token, timeout de 5 s, teto de 512 KiB, em `spawn_blocking`), limpa o
markdown para texto puro em `src/release_notes.rs` (módulo puro, com
testes unitários) e devolve esse texto. Qualquer falha — rede,
timeout, release sem texto — cai silenciosamente para as notas do
`latest.json`, também limpas, com o motivo só no log em arquivo: o
check da abertura nunca vira erro na tela por causa das notas.

## Log em arquivo

Além dos eventos de log para a tela, cada gravação gera um arquivo
`.log` no diretório de logs do aplicativo (`app_log_dir`), com
fallback para `logs/` ao lado do executável e depois para o diretório
temporário. O caminho do arquivo é registrado no início da gravação.

## Segurança e limitações conhecidas

- Gravar exige confirmação digitada (**GRAVAR**) na interface e as
  validações de modelo × pacote e de componentes permitidos também no
  backend. No Gen 3 há um modal extra de confirmação.
- Em falha ou parada, a escrita para no próximo ponto seguro e
  **nunca é repetida automaticamente**; a releitura de estado ao final
  mostra onde o aparelho ficou.
- Gen 4 (Mimas): recuperação do rádio do headset e atualização
  completa validadas em hardware real. Gen 3 (Europa): habilitado,
  não testado em hardware — tratar qualquer gravação como
  experimental.
- Gen 5 / A50 X não são reconhecidos; para esses modelos o caminho é
  o Logitech G HUB.
- Sem readback do firmware atual: não existe backup nem "desfazer"
  além de regravar um pacote conhecido.
