# Astro A50 Updater

<div align="center">
  <img src="https://i.imgur.com/3b01aj6.png" alt="Astro A50 Updater" />
</div>

**Atualize e recupere o firmware do seu Astro A50 no Windows — inclusive quando o ASTRO Command Center trava em 75% e o rádio do headset fica em `0`.**

Windows · Tauri 2 (Rust + Vite/TypeScript) ·
Código e downloads: <https://github.com/wyrdwrks/astro-a50-updater>

[![CI](https://img.shields.io/github/actions/workflow/status/wyrdwrks/astro-a50-updater/ci.yml?label=CI)](https://github.com/wyrdwrks/astro-a50-updater/actions/workflows/ci.yml)
[![Release mais recente](https://img.shields.io/github/v/release/wyrdwrks/astro-a50-updater?label=release)](https://github.com/wyrdwrks/astro-a50-updater/releases/latest)
[![Licença: Apache 2.0 + Commons Clause](https://img.shields.io/badge/licen%C3%A7a-Apache%202.0%20%2B%20Commons%20Clause-blue)](LICENSE)

English version: [README.en.md](README.en.md)

> [!WARNING]
> Este é um projeto independente, **sem afiliação com a ASTRO ou a Logitech**.
> Gravar firmware sempre envolve risco: uma interrupção no meio da gravação
> pode deixar um componente incompleto e o aparelho inutilizável. Use por sua
> conta e risco, leia a tela de confirmação com atenção e grave apenas o
> necessário.

## Download

Os instaladores para Windows são publicados na
[página de releases](https://github.com/wyrdwrks/astro-a50-updater/releases)
do GitHub. Em cada release, baixe um destes arquivos:

- **`Astro A50 Updater_<versão>_x64-setup.exe`** (NSIS) — o recomendado:
  instala só para o seu usuário, sem pedir administrador.
- **`Astro A50 Updater_<versão>_x64_en-US.msi`** — alternativa para quem
  prefere o instalador MSI do Windows.

Os demais arquivos da release (`.sig`, `latest.json`) são da
[atualização automática](#atualização-automática) — não precisa baixar.

> O instalador não tem assinatura de código, então o Windows SmartScreen
> pode estranhar na primeira execução: clique em **Mais informações** e
> depois em **Executar assim mesmo**. Isso é diferente da assinatura das
> atualizações automáticas, que o aplicativo confere sozinho.

Depois de instalado, você não precisa voltar aqui: o aplicativo verifica
sozinho se há versão nova e, com a sua confirmação, baixa, instala e
reinicia — veja [Atualização automática](#atualização-automática).

## Por que ele existe

Existe um defeito conhecido no caminho de atualização do ASTRO Command Center
(ACC): ao gravar o rádio do headset, a atualização trava em **75%** — sempre no
mesmo ponto, quantas vezes você tentar — e o rádio continua lendo `0`
(ex.: headset `34843.0` com a base em `35155.43`). O headset até funciona
encaixado, mas o rádio não volta.

O Astro A50 Updater foi feito para esse caso: ele lê o estado do aparelho,
mostra em linguagem simples o que está funcionando e o que precisa de
recuperação, e grava somente os componentes necessários para resolver —
sem travar onde o ACC trava.

## Recursos

- **Estado do aparelho para leigos, em tempo real** — o aplicativo se
  mantém sincronizado com o aparelho a cada segundo (bateria, carregando,
  conexão e presença do headset) nas telas Estado e Atualização e na barra
  lateral, sem resetar o pacote ou os componentes que você selecionou.
  Base e headset têm selo "Funcionando", "Desconectado" (headset desligado
  fora da base, sem bateria exibida) ou "Precisa de recuperação", versões
  em linguagem simples e uma frase dizendo o que fazer em seguida. O
  polling pausa com a janela oculta, durante gravação de firmware, durante
  a atualização do aplicativo e com a confirmação de gravação aberta.
  Sem jargão desnecessário.
- **Firmware atual do feed oficial** — o pacote mais recente é baixado de
  `update.astrogaming.com` (`mimas_a50.xml` no Gen 4, `europa_a50.xml` no
  Gen 3) e validado antes de qualquer gravação.
- **Recuperação (ACC instalado) (Gen 4)** — se o ASTRO Command Center
  clássico estiver instalado neste computador, o aplicativo lê o pacote
  de recuperação dele (base `35155.43` / headset `34843.43`) direto da
  instalação e o oferece como **Recuperação (ACC instalado)**. O projeto
  **não distribui firmware** da Astro/Logitech: sem o ACC instalado, esse
  pacote nem aparece. Sem ACC, a recuperação busca o firmware atual no
  servidor oficial; sem ACC e sem internet, a tela explica as opções —
  conectar-se à internet, instalar o ACC clássico ou escolher um arquivo
  `.afw` manual na tela Atualização.
- **Arquivo `.afw` manual** — escolha um pacote próprio; o aplicativo lê e
  mostra os alvos dele antes de gravar qualquer coisa.
- **Selo de pacote instalado/atualizado** — a tela de atualização marca o
  pacote que já está no aparelho ("Seu aparelho está atualizado com este"),
  para você não regravar à toa.
- **Componentes um a um** — base principal, rádio da base, headset principal
  e rádio do headset, cada um com `atual → alvo` e selo "(atualizado)"
  quando já está na versão do pacote. Por padrão, só os que diferem vêm
  marcados.
- **Sem headset, só a base** — com o headset desligado e fora da base, os
  componentes dele nem aparecem para gravar (Atualização e Recuperação): só
  a base pode ser atualizada ou recuperada, e o programa avisa o que falta
  do headset. Ligar ou encaixar o headset traz as opções de volta. No Gen 3
  essa trava não se aplica, porque o sinal de presença não foi validado
  nesse modelo.
- **Recuperação direta** — se o rádio estiver em `0`, a tela de Recuperação
  abre direto no problema e grava **só o(s) rádio(s)**, que é o que resolve
  o defeito clássico, com o firmware do ACC instalado neste computador
  (Gen 4) ou o atual do servidor oficial.
- **Confirmações de verdade** — gravar exige digitar **GRAVAR** numa tela que
  lista pacote, componentes e versões. No Gen 3 há ainda um modal extra de
  confirmação antes disso. Não existe gravação por clique distraído.
- **Trava modelo × pacote** — pacote de um modelo nunca é oferecido nem
  gravado no outro, com validação na interface e no backend.
- **Parada segura** — o botão de parar interrompe no próximo ponto seguro do
  protocolo, em vez de cortar no meio de uma transferência.
- **Log em arquivo** — cada gravação gera um arquivo de log completo, além do
  registro ao vivo na tela, para diagnóstico em caso de falha.
- **Uma tela, sem rolagem** — interface em português e inglês, pensada
  para caber inteira na janela: estado, atualização, recuperação e
  registro na barra lateral.
- **Português e inglês** — o idioma da interface (português do Brasil ou
  inglês) é detectado pelo sistema ao abrir e pode ser trocado a qualquer
  momento no seletor de idioma na barra lateral. A palavra de confirmação
  acompanha o idioma: **GRAVAR** em português, **WRITE** em inglês.
- **Atualização automática do aplicativo** — ele verifica sozinho se há
  versão nova e, com a sua confirmação, baixa, instala e reinicia. Veja
  [Atualização automática](#atualização-automática).

## Modelos suportados

| Modelo | Suporte |
| --- | --- |
| **Astro A50 Gen 4 (Mimas)** | ✅ Suportado e **validado em hardware real** — recuperação do rádio e atualização completa testadas no aparelho. |
| **Astro A50 Gen 3 (Europa)** | ⚠️ Habilitado, mas **não testado em hardware real**. Usa o protocolo compartilhado com o Gen 4; a tela mostra um aviso permanente e pede uma confirmação extra antes de gravar. Grave por sua conta e risco. |
| **Astro A50 Gen 5 / A50 X** | ❌ Não reconhecidos por este aplicativo. Para esses modelos, use o **Logitech G HUB**. |

## Como usar

1. **Prepare o aparelho.** Feche o ASTRO Command Center (ele disputa o acesso
   USB; o pacote de recuperação dele continua no computador e pode ser lido
   com o programa fechado), deixe o headset encaixado na base, ligado e com
   carga, e a chave da base em **PC**. Não desconecte cabos durante a
   gravação.
2. **Leia o estado.** O aplicativo lê o aparelho ao abrir. A tela inicial diz,
   em linguagem simples, se está tudo funcionando ou se algo precisa de
   recuperação. Se o rádio estiver em `0`, você é direcionado à Recuperação.
3. **Escolha o pacote** (tela Atualização):
   - **Atual (online)** — o firmware mais recente do servidor oficial da
     Astro, baixado e validado na hora;
   - **Recuperação (ACC instalado)** (só Gen 4, e só aparece se o ASTRO
     Command Center clássico estiver instalado neste computador) — o
     firmware de recuperação lido da instalação do ACC;
   - **Arquivo `.afw` próprio** — um pacote que você já tenha no computador.
4. **Confira os componentes.** Cada componente mostra `atual → alvo`; os que
   já estão na versão do pacote aparecem como "(atualizado)" e desmarcados.
   Para o defeito clássico, grave só o rádio do headset.
5. **Confirme.** A tela de confirmação lista exatamente o que será gravado.
   Digite **GRAVAR** para liberar o botão. No Gen 3, um modal extra aparece
   antes, reforçando que o suporte não foi testado em hardware.
6. **Acompanhe.** Progresso por componente e registro ao vivo na tela. Se
   precisar interromper, use **Parar com segurança** — nunca feche o
   aplicativo nem tire o headset da base no meio.
7. **Confira o resultado.** Ao terminar, o aplicativo relê o aparelho e
   mostra as versões finais. Se o headset não responder depois de uma falha,
   faça o **hard reset**: tire o headset da base, segure **Game + Dolby por
   30 segundos**, encaixe de novo e leia o estado outra vez.

## Atualização automática

O Astro A50 Updater se mantém atualizado sozinho:

- Ao abrir, e depois de hora em hora enquanto fica aberto, ele verifica
  em silêncio se existe uma versão mais nova publicada nas
  [releases do GitHub](https://github.com/wyrdwrks/astro-a50-updater/releases).
  Sem internet ou sem versão nova, nada aparece — a verificação nunca
  atrapalha o uso.
- Havendo versão nova, um aviso mostra qual é, com as notas da versão, e
  você escolhe **Atualizar agora** ou **Depois**. O aviso nunca aparece
  durante uma gravação de firmware: espera ela terminar. Escolher
  **Depois** silencia o aviso daquela versão até a próxima abertura do
  programa (o ponto âmbar no **Sobre** continua indicando a atualização
  pendente).
- Na tela **Sobre** há também um botão para verificar manualmente e um
  link para o repositório do projeto:
  <https://github.com/wyrdwrks/astro-a50-updater>.
- O aplicativo só baixa e instala depois da sua confirmação, com o
  progresso na tela. Ao terminar, ele reinicia já na versão nova.
- Todo instalador de atualização é **assinado** e o aplicativo confere
  essa assinatura antes de instalar: uma atualização que não venha da
  chave oficial do projeto é recusada.

Isso atualiza **o aplicativo**, não o firmware do headset — o firmware
continua sendo gravado só quando você confirma na tela de atualização,
como descrito em [Como usar](#como-usar). Se preferir, você também pode
baixar o instalador manualmente na página de releases e instalar por cima.

## Build a partir do código

O aplicativo é para **Windows** (é onde o A50 e o WebView2 estão). Os
pré-requisitos são os do [Tauri 2 para Windows](https://v2.tauri.app/pt-br/start/prerequisites/):

| Pré-requisito | Onde baixar | Observação |
| --- | --- | --- |
| Node.js LTS + npm | <https://nodejs.org/pt-br/download> | Feche e reabra o terminal depois de instalar |
| Rust via rustup (toolchain MSVC) | <https://rustup.rs/> | Aceite o padrão; a toolchain precisa ser a MSVC |
| Microsoft C++ Build Tools | <https://visualstudio.microsoft.com/pt-br/visual-cpp-build-tools/> | No instalador, marque **"Desenvolvimento para desktop com C++"** |
| Microsoft Edge WebView2 Runtime | <https://developer.microsoft.com/pt-br/microsoft-edge/webview2/> | "Evergreen Bootstrapper"; no Windows 11 costuma já vir instalado |

Com os pré-requisitos instalados, na pasta do projeto:

```powershell
npm install
npm run dev     # desenvolvimento: abre o aplicativo com recarga automática
npm run build   # gera os instaladores NSIS e MSI
```

Os instaladores ficam em `src-tauri\target\release\bundle\`
(`nsis\*.exe` e `msi\*.msi`). A primeira compilação do Rust pode demorar
vários minutos. Para gerar o MSI, o recurso opcional **VBSCRIPT** do Windows
precisa estar ativado (Configurações → Aplicativos → Recursos opcionais →
Mais recursos do Windows); ele vem ativado por padrão na maioria das
instalações.

> Como o aplicativo não tem assinatura de código, o Windows SmartScreen
> pode estranhar o instalador gerado — veja [Download](#download).

Como os instaladores também são os artefatos da atualização automática
(`bundle.createUpdaterArtifacts`), o `npm run build` exige a chave privada
de assinatura do updater no ambiente (`TAURI_SIGNING_PRIVATE_KEY` e,
se a chave tiver senha, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) — é assim
que o workflow de release compila. Quem não tem a chave oficial usa
`npm run dev` para desenvolver; o processo de release completo, incluindo
onde a chave fica guardada, está no [CONTRIBUTING.md](CONTRIBUTING.md).

## Contribuindo

Contribuições são bem-vindas — leia o [CONTRIBUTING.md](CONTRIBUTING.md)
antes de abrir uma issue ou um pull request. Em especial: **nunca teste
gravação de firmware sem um aparelho real e sem aprovação explícita do dono
do aparelho**.

## Licença

Este projeto é distribuído sob a **Commons Clause v1.0** combinada com a
**Apache License, Version 2.0** — veja o arquivo [LICENSE](LICENSE) para o
texto completo. Em resumo: você pode usar, estudar, modificar e redistribuir
o código, mas **não pode vender** o software nem oferecer um produto ou
serviço cujo valor derive dele.

## Aviso legal

Astro A50 Updater é um projeto independente da **WyrdWrks**, sem afiliação,
endosso ou suporte da ASTRO Gaming ou da Logitech. "ASTRO", "A50" e demais
marcas citadas pertencem aos seus respectivos donos e são usadas apenas para
identificar os aparelhos compatíveis. As fontes do firmware gravado são o
servidor oficial da Astro, o ASTRO Command Center instalado neste
computador (recuperação do Gen 4) ou arquivos `.afw` fornecidos por você.
Este projeto **não distribui firmware** da Astro/Logitech.

O software é fornecido "como está", sem garantias de qualquer tipo, conforme
a licença. Gravar firmware tem risco real de inutilizar o aparelho se algo
for interrompido no meio do processo — a decisão e as consequências são de
quem confirma a gravação.
