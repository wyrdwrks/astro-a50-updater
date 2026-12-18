# Contribuindo com o Astro A50 Updater

Obrigado pelo interesse em contribuir! Este é um projeto pequeno e focado:
atualizar e recuperar o firmware do Astro A50 (Gen 4 validado em hardware,
Gen 3 habilitado sem teste em hardware real) no Windows, sem travar onde o
ASTRO Command Center trava.

Toda contribuição é bem-vinda — código, documentação, tradução, relato de
bug com log, ou teste de leitura de estado em um modelo que ainda não foi
validado. Leia este guia antes de começar; ele é curto e evita retrabalho.

> [!CAUTION]
> **Gravação de firmware é a parte perigosa deste projeto.** Nunca teste uma
> gravação sem um aparelho real conectado **e** sem a aprovação explícita do
> dono desse aparelho. Um erro aqui não quebra só o programa — pode deixar o
> headset ou a base inutilizáveis. Veja
> [Cuidado especial: gravação de firmware](#cuidado-especial-gravação-de-firmware).

## Antes de começar

- **Bug ou ideia?** Abra uma *issue* primeiro, descrevendo o problema, o
  modelo do aparelho (Gen 3 ou Gen 4), as versões lidas de base/headset e o
  que você esperava que acontecesse. Para bug de gravação, anexe o arquivo de
  log da execução (veja a regra de privacidade abaixo).
- **Mudança grande?** Discuta na issue antes de escrever código. Mudanças no
  protocolo de escrita, nas fontes de firmware (servidor oficial da Astro,
  ACC instalado neste computador, `.afw` do usuário) ou nas confirmações de
  segurança precisam de alinhamento prévio — não serão aceitas de surpresa
  num pull request.
- **Procure antes de abrir:** talvez já exista uma issue sobre o mesmo
  assunto. Comentar nela ajuda mais do que duplicar.

## Setup de desenvolvimento

O aplicativo é um **Tauri 2** (Rust + Vite/TypeScript) para **Windows**.
Instale os pré-requisitos oficiais do Tauri 2:

| Pré-requisito | Onde baixar | Observação |
| --- | --- | --- |
| Node.js LTS + npm | <https://nodejs.org/pt-br/download> | Feche e reabra o terminal depois de instalar |
| Rust via rustup (toolchain MSVC) | <https://rustup.rs/> | Aceite o padrão; a toolchain precisa ser a MSVC |
| Microsoft C++ Build Tools | <https://visualstudio.microsoft.com/pt-br/visual-cpp-build-tools/> | No instalador, marque **"Desenvolvimento para desktop com C++"** |
| Microsoft Edge WebView2 Runtime | <https://developer.microsoft.com/pt-br/microsoft-edge/webview2/> | "Evergreen Bootstrapper"; no Windows 11 costuma já vir instalado |

Documentação oficial: <https://v2.tauri.app/pt-br/start/prerequisites/>

Depois, na pasta do projeto:

```powershell
npm install
npm run dev
```

Isso sobe o frontend (Vite) e abre o aplicativo em modo de desenvolvimento,
com recarga automática. A leitura do aparelho funciona nesse modo; a gravação
também — por isso o aviso no topo deste guia vale em dobro aqui.

## Comandos

| Comando | O que faz |
| --- | --- |
| `npm run dev` | Desenvolvimento: aplicativo Tauri com recarga automática |
| `npm run build` | Build de produção: instaladores NSIS e MSI em `src-tauri\target\release\bundle\` |
| `npm run build:web` | Só o frontend (TypeScript + Vite), sem compilar o Rust |
| `cargo test -p a50-protocol` | Testes do crate de protocolo (puro, sem hardware) |

## Testes

Antes de abrir um pull request, rode os dois:

```powershell
cargo test -p a50-protocol
npm run build:web
```

- O crate `a50-protocol` é propositalmente isolado do sistema operacional:
  protocolo, parse de `.afw`, mapa de componentes e máquina de escrita são
  testáveis com transporte falso, **sem aparelho**. Mudança em lógica de
  protocolo deve vir acompanhada de teste nesse crate.
- `npm run build:web` garante que o frontend compila sem erro de tipos.
- A limpeza das notas da release (`src-tauri/src/release_notes.rs`) tem
  testes unitários próprios: `cargo test -p astro-a50-updater release_notes`.
- Se a sua mudança mexe na interface, confira o resultado renderizado no
  tamanho real da janela (1180×820): nenhuma tela pode rolar a página — só a
  caixa de registro rola por dentro — e os textos precisam continuar
  compreensíveis para quem não é técnico.
- Teste em hardware, quando houver, deve ser descrito no pull request: modelo
  do aparelho, versões antes/depois e quais componentes foram gravados.
  "Testei aqui" sem esses dados não conta como validação.

## Convenções

- **Interface em português**, em linguagem simples: a tela fala com o dono do
  headset, não com o desenvolvedor. Termos técnicos (TX_MCU, RX_RADIO etc.)
  só aparecem onde ajudam a conferir o que será gravado.
- **Sem rolagem de página.** Cada tela cabe inteira na janela; só o registro
  (log) rola internamente.
- **Nada de estado escondido:** se algo está atualizado, desabilitado ou
  pendente, a tela diz isso explicitamente (selo, frase de status), em vez de
  deixar o usuário adivinhar.
- **Validação em duas camadas:** regra de segurança (modelo × pacote,
  componentes permitidos, confirmações) vale na interface **e** no backend
  Rust. Nunca confie só no frontend.
- **Commits pequenos e descritivos**, um assunto por pull request. Descreva o
  *porquê* da mudança, não só o *o quê*.
- **O projeto não distribui firmware:** nunca adicione firmware da
  Astro/Logitech (pacote, `.afw`, `.bin` ou trecho dele) ao repositório,
  ao instalador ou a uma release. O programa lê o firmware do servidor
  oficial da Astro, do ASTRO Command Center instalado neste computador
  (recuperação do Gen 4) ou de um arquivo `.afw` do usuário. Outros
  binários (instaladores etc.) também só com alinhamento prévio numa
  issue.
- **Documentação acompanha o código:** mudou comportamento visível, atualize
  o README (e o `src-tauri/README.md`, se for detalhe do backend) no mesmo
  pull request.

## Cuidado especial: gravação de firmware

Estas regras não são burocracia — são o que separa uma recuperação de um
aparelho morto:

1. **Nunca teste escrita sem aparelho real e sem aprovação explícita do dono
   do aparelho.** Isso vale para o seu próprio headset também: saiba que uma
   gravação errada pode inutilizá-lo, e que não há backup/readback do
   firmware atual para "desfazer".
2. **Gen 3 (Europa) não foi testado em hardware real.** Qualquer mudança que
   afete o Gen 3 deve manter o aviso permanente na tela e o modal extra de
   confirmação. Não remova nem suavize esses avisos sem validação em
   hardware documentada numa issue.
3. **Não enfraqueça as confirmações.** A digitação de **GRAVAR**, a lista de
   pacote/componentes/versões e a trava modelo × pacote existem de propósito.
   Pull request que remova ou contorne uma delas será recusado.
4. **Grave o mínimo.** O padrão conservador (só componentes fora do alvo;
   recuperação só com rádio(s)) deve ser preservado. Não marque componentes
   adicionais por padrão.
5. **Parada segura e falha sem retry automático.** Em erro ou parada, a
   escrita para no ponto seguro e **nunca** é repetida sozinha. Mantenha
   esse comportamento em qualquer refatoração da máquina de escrita.
6. **Logs sem dados pessoais.** Ao anexar log em issue ou pull request,
   remova caminhos com seu nome de usuário, nomes de computador e qualquer
   dado que identifique você ou terceiros. Versões de firmware, modelo do
   aparelho e mensagens de erro são o que importa para o diagnóstico.
7. **Descreva o teste em hardware com honestidade.** Se você só rodou os
   testes automatizados, diga isso. Se gravou num aparelho, diga o modelo,
   as versões antes/depois e o resultado. Nunca declare "validado" o que não
   foi exercitado no aparelho.

## Pull requests

- Abra a partir de uma issue discutida, quando a mudança não for trivial
  (correção de texto e ajuste pequeno de documentação podem ir direto).
- Rode `cargo test -p a50-protocol` e `npm run build:web` e confirme no
  texto do PR que passaram.
- Explique o que mudou, por quê, e como você testou — incluindo, se for o
  caso, que **não** houve teste de gravação em hardware.
- Mudanças de interface: anexe uma captura da tela no tamanho real da janela.

## Release e atualização automática

O aplicativo se atualiza sozinho a partir das releases públicas do
repositório (<https://github.com/wyrdwrks/astro-a50-updater>): ele consulta
`releases/latest/download/latest.json`, baixa o instalador NSIS da release
e só instala depois de conferir a assinatura com a chave pública embutida
em `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). Como o
repositório é público, não há token envolvido — a assinatura é a garantia
de origem.

### Publicar uma versão

Release é **só a tag**: ninguém edita número de versão em arquivo
nenhum, nem antes nem depois.

1. **Crie e envie a tag** no formato `vX.Y.Z` (ex.: `v1.0.1`):

   ```powershell
   git tag v1.0.1
   git push origin v1.0.1
   ```

   A tag é a única fonte da versão publicada. O workflow
   `.github/workflows/release.yml` roda os testes de
   `scripts/prepare-release.mjs` (`node --test scripts/*.test.mjs`) e em
   seguida o próprio script com a tag: ele valida o formato e os
   limites do MSI (major e minor até 255, patch até 65535; sem
   pré-release) e grava a versão só no campo `version` do
   `src-tauri/tauri.conf.json` — **só no checkout do runner**, antes do
   build. Nada é commitado de volta. O título da janela principal e o
   `<title>` do `index.html` ficam só `Astro A50 Updater`, sem versão; a
   versão aparece na sidebar e no Sobre, via `getVersion()`.
   Não há disparo manual (`workflow_dispatch`) de propósito: release só
   nasce de tag, e falha transitória se resolve com **Re-run jobs** na
   execução da própria tag.
2. O workflow compila no Windows, gera os instaladores **NSIS e MSI**
   assinados e o `latest.json`, e sobe tudo para uma release em **draft**
   com o nome da tag.
3. **Edite o texto do draft e confira** (instaladores, `latest.json`,
   notas) antes de **publicar**. O texto que você deixar na release é o
   que o usuário vê dentro do aplicativo ao receber o aviso de versão
   nova (veja [Notas da atualização](#notas-da-atualização-no-aplicativo)):
   o workflow cria o draft com um texto genérico de instalação, então
   substitua ou complemente com o que mudou nesta versão. Só a
   publicação libera a atualização automática: enquanto é draft, nenhum
   aplicativo instalado enxerga a versão. Se algo estiver errado, não
   publique: apague o draft, corrija e suba uma **nova tag** — depois de
   publicada, a release não recebe novos arquivos por esse caminho.

### Notas da atualização no aplicativo

Ao detectar uma versão nova, o aplicativo busca o **texto da release
publicada** daquela tag na API pública do GitHub (sem token) e mostra
esse texto na tela **Sobre**, limpo do markdown (títulos sem `#`,
links só com o texto, imagens fora) e cortado nas primeiras linhas.
Escreva o essencial no começo: é o que aparece sem abrir o GitHub.

Editar o draft antes de publicar é, portanto, o que define as notas
que o usuário vê. Se o texto da release publicada for editado depois,
o aplicativo passa a mostrar o texto novo na verificação seguinte.

O texto genérico que o workflow grava ao criar o draft
(`releaseBody` no `.github/workflows/release.yml`) continua existindo
como texto inicial do draft e como reserva: ele também vai para o
campo `notes` do `latest.json`, e é o que o aplicativo mostra se a
busca na API falhar ou se a release estiver sem texto. Não é preciso
mexer no workflow para mudar as notas de uma versão — mexa no draft.

A versão que fica no repositório (`version` do
`src-tauri/tauri.conf.json`, hoje `1.0.0`) é só a **base de
desenvolvimento**: é ela que o aplicativo mostra na sidebar e no Sobre
(via `getVersion()`) rodando com `npm run dev`, e não precisa acompanhar
as tags. No build publicado, quem manda é a tag. `package.json` não tem
versão e os crates usam `0.0.0` interno de propósito; não sincronize
nada. A chave pública do updater continua em `plugins.updater.pubkey`
no `tauri.conf.json` — repositório público, nenhum passo extra.

O updater só oferece versão **maior** que a instalada: quem já tem o
aplicativo só recebe aviso quando uma release publicada tiver versão
acima da dele.

### Chave de assinatura do updater

A atualização automática usa um par de chaves próprio (minisign, gerado
pela CLI do Tauri) — não é assinatura de código do Windows:

- A **chave pública** fica em `plugins.updater.pubkey` no
  `src-tauri/tauri.conf.json` e pode ser compartilhada: é ela que cada
  aplicativo instalado usa para conferir a atualização.
- A **chave privada** assina os instaladores no build e **nunca** entra no
  repositório: nada de commitar o arquivo da chave, colar o conteúdo em
  issue, pull request, chat ou log. O `.gitignore` bloqueia `*.key` como
  rede de segurança, mas a regra é não deixar a chave perto do código.
- No GitHub, ela vive só como secret do repositório
  (**Settings → Secrets and variables → Actions**):
  `TAURI_SIGNING_PRIVATE_KEY` com o conteúdo da chave privada e,
  se a chave tiver senha, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
  (sem senha, o segundo secret pode ficar ausente). O workflow falha cedo
  se o primeiro estiver faltando.
- Fora do GitHub, guarde uma cópia de segurança da chave privada (e da
  senha, se houver) num cofre: gerenciador de senhas ou mídia offline
  segura, fora da pasta do projeto. **Perder a chave privada significa
  nunca mais conseguir atualizar os aplicativos já instalados** — eles só
  aceitam instaladores assinados por ela, e a saída seria pedir para todo
  mundo reinstalar manualmente uma versão com chave nova.
- Para compilar instaladores localmente (`npm run build`), exporte
  `TAURI_SIGNING_PRIVATE_KEY` (caminho ou conteúdo) no ambiente antes do
  build; arquivo `.env` não é lido para isso. Sem a chave oficial, use
  `npm run dev` — não gere uma chave própria por cima da configuração do
  projeto, ou os instaladores resultantes não serão aceitos pelos
  aplicativos instalados.

## Licença das contribuições

Ao contribuir, você concorda que sua contribuição será distribuída sob a
**mesma licença do projeto**: Commons Clause v1.0 combinada com a Apache
License, Version 2.0 (veja o arquivo [LICENSE](LICENSE)). Em resumo, o
código pode ser usado, modificado e redistribuído, mas não vendido nem usado
como base de produto/serviço pago cujo valor derive dele.
