// ---------------------------------------------------------------------------
// Internacionalização (pt-BR + en)
// ---------------------------------------------------------------------------
//
// Dicionários planos com chaves pontuadas; os dois idiomas têm exatamente
// as mesmas chaves (garantido por scripts/i18n.test.mjs e pelo tipo do
// dicionário en). Interpolação com {nome}; plural simples via tp(), que
// usa as chaves "<base>.one" / "<base>.other".
//
// Detecção inicial: escolha salva em localStorage ("a50-locale") >
// navigator.language pt-* => pt-BR, resto => en. setLocale persiste,
// atualiza o lang do documento e avisa quem registrou onLocaleChange
// (o main re-renderiza tudo sem perder seleções nem reiniciar o polling).
//
// Erros do backend chegam como "err:<codigo>" ou "err:<codigo>|<detalhe>"
// (translateBackendError). O detalhe pode vir em pt (log/diagnóstico) e
// entra como complemento técnico, sem duplicar a mensagem traduzida.

export type Locale = "pt-BR" | "en";

export const LOCALE_STORAGE_KEY = "a50-locale";

const ptBR = {
  "confirm.word": "GRAVAR",

  "meta.description":
    "Astro A50 Updater — atualização e recuperação de firmware do Astro A50 Gen 4 e Gen 3, alternativa ao ASTRO Command Center.",
  "skipLink": "Pular para o conteúdo",
  "sidebar.aria": "Astro A50 Updater — barra lateral",
  "nav.aria": "Seções do programa",
  "nav.estado": "Estado do aparelho",
  "nav.atualizacao": "Atualização",
  "nav.recuperacao": "Recuperação",
  "nav.registro": "Registro",
  "nav.sobre": "Sobre",
  "nav.writing": "gravando",
  "nav.versionAria": "Versão do Astro A50 Updater",
  "nav.sobreUpdateAria": "Sobre — atualização do aplicativo disponível",
  "collapse.collapse": "Recolher menu lateral",
  "collapse.expand": "Expandir menu lateral",
  "side.base": "base",
  "side.headset": "headset",
  "side.reading": "Lendo o aparelho…",
  "side.connected": "Aparelho conectado",
  "side.baseOnly": "Base conectada · headset desligado",
  "side.notFound": "Aparelho não encontrado",
  "side.writing": "Gravando firmware…",
  "side.preview": "Modo preview",
  "lang.label": "Idioma",
  "lang.aria": "Idioma do programa",

  "preview.banner":
    "<strong>Modo preview:</strong> o backend do Tauri não respondeu (provavelmente a página " +
    "está aberta no navegador). Dá para ver a interface, mas ler o aparelho e gravar " +
    "só funcionam no aplicativo compilado.",

  "state.title": "Estado do aparelho",
  "state.subtitle": "Veja o que está conectado e se está tudo certo.",
  "state.refresh": "Atualizar",
  "state.refreshTitle": "Ler o aparelho agora — esta tela já atualiza sozinha a cada segundo",
  "europa.banner":
    "<strong>Astro A50 Gen 3 (Europa) detectado — suporte não testado.</strong> " +
    "A gravação neste modelo foi habilitada, mas nunca foi exercitada num " +
    "Gen 3 real. Ela usa o protocolo compartilhado com o Gen 4. Gravar é " +
    "por sua conta e risco; o programa vai pedir uma confirmação extra antes.",
  "state.searching": "Procurando seu Astro A50",
  "state.unverified": "Aparelho não verificado",
  "state.checkingBaseHeadset": "Estamos verificando a base e o headset.",
  "state.cannotVerifyHere": "Não foi possível verificar o aparelho neste ambiente.",
  "state.fewMoments": "Isso leva só alguns instantes.",
  "state.openCompiled": "Abra o aplicativo compilado para ver as informações do aparelho.",
  "state.notFoundModel": "Nenhum aparelho encontrado",
  "state.noUsbTalk": "Não conseguimos falar com a base pelo USB.",
  "state.notFoundNext":
    "Confira se a base está ligada ao computador, se a chave está em PC e se o headset está encaixado e ligado. Esta tela confere de novo a cada segundo.",
  "state.baseOff": "A base está conectada, mas o headset está desligado ou fora de alcance.",
  "state.baseOffZero":
    "A base está conectada, mas o headset está desligado ou fora de alcance — e o rádio dele está em 0.",
  "state.headsetOffNext":
    "Ligue o headset ou encaixe na base para carregar. Esta tela confere de novo a cada segundo.",
  "state.headsetOffZeroNext":
    "Ligue o headset ou encaixe na base para recuperar o rádio dele. Sem o headset, só a base pode ser gravada.",
  "state.zeroProblemBase": "Encontramos um problema: o rádio da base está em 0.",
  "state.zeroProblemHeadset": "Encontramos um problema: o rádio do headset está em 0.",
  "state.zeroProblemBoth":
    "Encontramos um problema: o rádio da base e o rádio do headset estão em 0.",
  "state.zeroNext":
    "Isso pode impedir a parte sem fio de funcionar. Abra Recuperação para corrigir só a parte afetada.",
  "state.allGood": "Tudo certo por aqui.",
  "state.allGoodNext":
    "A base e o headset responderam. Você pode usar o aparelho ou verificar se há uma atualização.",
  "state.baseTitle": "Base",
  "state.baseDesc": "A estação onde o headset encaixa e carrega.",
  "state.headsetTitle": "Headset",
  "state.headsetDesc": "O fone que você usa para ouvir e falar.",
  "state.versionLabel": "Versão instalada",
  "state.versionHelp": "O número depois do ponto é a versão do rádio, a parte sem fio.",
  "state.batteryTitle": "Bateria do headset",
  "state.batteryChecking": "Verificando a carga.",
  "state.connectionTitle": "Conexão com o computador",
  "state.connectionChecking": "Verificando a conexão USB.",
  "state.technicalDetail": "Detalhe técnico:",
  "chip.checking": "Verificando",
  "chip.notFoundBase": "Não encontrada",
  "chip.notFoundHeadset": "Não encontrado",
  "chip.needsRecovery": "Precisa de recuperação",
  "chip.working": "Funcionando",
  "chip.disconnected": "Desconectado",
  "battery.notChecked": "Carga ainda não verificada.",
  "battery.disconnected":
    "Headset desconectado. Ligue o headset ou encaixe na base para ver a carga.",
  "battery.cannotCheck": "Não foi possível verificar a carga.",
  "battery.lowCharging": "Carga baixa, mas já está carregando na base.",
  "battery.low": "Carga baixa. Deixe o headset encaixado na base para carregar.",
  "battery.charging": "Carregando na base.",
  "battery.enough": "Carga suficiente para usar e atualizar.",
  "connection.notChecked": "Conexão ainda não verificada.",
  "connection.usbOk": "A base está conectada ao computador pelo USB.",
  "connection.usbFail": "A base não respondeu pelo USB.",
  "pill.connected": "Aparelho conectado",
  "pill.baseConnected": "Base conectada",
  "pill.notFound": "Aparelho não encontrado",
  "pill.checking": "Verificando",
  "pill.previewAccess": "Sem acesso ao aparelho neste ambiente (modo preview).",
  "pill.readFailed": "Falha ao ler o aparelho: {detail}",
  "pill.notFoundDetail": "Aparelho não encontrado: {detail}",
  "state.hintCheck":
    "Confira: base ligada no USB, chave da base em PC, headset encaixado e ligado, " +
    "e o ASTRO Command Center fechado. Esta tela confere de novo a cada segundo.",

  "update.title": "Atualização",
  "update.subtitle":
    "Veja se o aparelho já está atualizado e, se não estiver, grave só o que difere.",
  "update.packageTitle": "Pacote de firmware",
  "update.manualAfw": "Atualizar firmware manualmente",
  "update.manualAfwAria": "Atualizar firmware manualmente: escolher arquivo .afw",
  "update.packageListAria": "Pacote de firmware",
  "update.onlineSearching": "Buscando o firmware atual no servidor da Astro…",
  "rec.indicationBase":
    "<strong>Rádio da base em 0.</strong> A recuperação grava só o rádio afetado.",
  "rec.indicationHeadset":
    "<strong>Rádio do headset em 0.</strong> A recuperação grava só o rádio afetado.",
  "rec.indicationBoth":
    "<strong>Rádios da base e do headset em 0.</strong> A recuperação grava só os rádios afetados.",
  "rec.goto": "Ir para Recuperação",
  "comp.title": "Componentes a gravar",
  "comp.headsetDisconnectedNote":
    "Headset desconectado: só os componentes da base aparecem. Ligue o headset ou encaixe na base para atualizar o headset.",
  "comp.updated": "(atualizado)",
  "comp.current": "atual",
  "comp.target": "alvo",
  "comp.differsTag": "difere do alvo",
  "comp.unknown": "desconhecida",
  "component.tx_mcu": "Base — principal",
  "component.tx_radio": "Base — rádio",
  "component.rx_mcu": "Headset — principal",
  "component.rx_radio": "Headset — rádio",
  "write.title": "Gravar",
  "write.nothingSelected": "Nada selecionado para gravar.",
  "write.btn": "Gravar",
  "write.hintAfterConfirm":
    "Ao confirmar, a tela vai para o Registro e a navegação trava até terminar.",
  "write.summaryPreview": "Modo preview: a gravação só funciona no aplicativo compilado.",
  "write.summaryNotConnected":
    "Aparelho não conectado. Conecte a base, encaixe o headset e clique em “Atualizar”.",
  "write.summaryNone": "Nenhum componente marcado para gravar.",
  "write.summary.one": "Pacote {label} · {count} componente: {names}.",
  "write.summary.other": "Pacote {label} · {count} componentes: {names}.",
  "pkg.online.label": "Atual (online)",
  "pkg.acc.label": "Recuperação (ACC instalado)",
  "pkg.online.descMimas": "Firmware atual do Gen 4 (Mimas), do servidor oficial.",
  "pkg.online.descEuropa":
    "Firmware atual do Gen 3 (Europa), do servidor oficial. Não testado em hardware real.",
  "pkg.acc.desc":
    "Firmware de recuperação do ASTRO Command Center instalado neste computador.",
  "pkg.noneAvailable":
    "Nenhum pacote disponível agora. Conecte-se à internet para buscar o Atual (online), " +
    "instale o ASTRO Command Center clássico para a Recuperação (ACC instalado) aparecer, " +
    "ou escolha um arquivo .afw manual acima.",
  "pkg.custom.desc": "Arquivo .afw escolhido por você, lido e conferido pelo programa.",
  "pkg.targetsBase": "Base",
  "pkg.targetsHeadset": "Headset",
  "pkg.installedOnline": "✓ Seu aparelho está atualizado com este",
  "pkg.installed": "✓ Seu aparelho está com este pacote",
  "online.checkedAt":
    "Firmware atual conferido às {time} em update.astrogaming.com — base {base}, headset {headset}.",
  "online.remainingEuropa": "Resta um arquivo .afw Europa próprio.",
  "online.remainingMimasAcc":
    "Restam a Recuperação (ACC instalado) e um arquivo .afw próprio.",
  "online.remainingMimasNoAcc":
    "Resta um arquivo .afw próprio — ou instale o ASTRO Command Center clássico " +
    "para a Recuperação (ACC instalado) aparecer aqui.",
  "online.remainingPreview": "Nenhum pacote é oferecido neste ambiente.",
  "online.previewCannot":
    "Modo preview: o firmware atual não pôde ser conferido aqui. {remaining}",
  "online.noConnection":
    "Sem conexão com o servidor da Astro ({detail}): o firmware atual não pôde ser conferido. {remaining}",
  "model.gen3": "Gen 3 (Europa)",
  "model.gen4": "Gen 4 (Mimas)",
  "afw.modelMismatch":
    "Este .afw é do modelo {fileModel}, mas o aparelho conectado é {deviceModel}. " +
    "Pacote de outro modelo não é oferecido nem gravado.",
  "afw.previewCannot":
    "No modo preview não dá para conferir o arquivo. Abra o aplicativo compilado.",
  "afw.readFailed": "Não consegui ler esse .afw: {detail}",

  "sit.notVerified":
    "<strong>Aparelho não verificado.</strong> Abra o aplicativo compilado para saber se ele já está atualizado.",
  "sit.connectDevice":
    "<strong>Conecte o aparelho</strong> para saber se ele já está atualizado.",
  "sit.zero":
    "<strong>Seu aparelho não está atualizado:</strong> há rádio em 0. " +
    "Use a Recuperação para corrigir só o rádio afetado.",
  "sit.upToDate":
    "<strong>Seu aparelho já está no firmware atual.</strong> " +
    "Ele está com o pacote Atual (online); não precisa gravar nada para atualizar.",
  "sit.baseUpHeadsetUnread":
    "<strong>A base já está no firmware atual.</strong> " +
    "Não deu para ler a versão do headset para confirmar se ele também está.",
  "sit.baseUpHeadsetOff":
    "<strong>A base já está no firmware atual.</strong> " +
    "O headset está desconectado, então não dá para confirmar a versão dele; ligue o headset ou encaixe na base para conferir.",
  "sit.headsetZeroNote": " O rádio dele está em 0 e precisará da Recuperação quando ele conectar.",
  "sit.baseUpHeadsetPending":
    "<strong>A base já está no firmware atual. Falta o headset.</strong> " +
    "Ele está desconectado, então os componentes dele não aparecem para gravar. " +
    "Ligue o headset ou encaixe na base para atualizar o headset.",
  "sit.notUpToDateLead": "<strong>Seu aparelho ainda não está no firmware atual.</strong> ",
  "sit.diffCount.one": "{count} componente difere do Atual (online).",
  "sit.diffCount.other": "{count} componentes diferem do Atual (online).",
  "sit.diffAtLeast.one":
    "Pelo menos {count} componente difere do Atual (online); parte das versões não pôde ser lida.",
  "sit.diffAtLeast.other":
    "Pelo menos {count} componentes diferem do Atual (online); parte das versões não pôde ser lida.",
  "sit.nextWriteMarked": " Para atualizar, grave os componentes marcados abaixo.",
  "sit.nextSelectOnline":
    " Para ficar no firmware atual, selecione Atual (online) e grave os componentes marcados.",
  "sit.headsetPendingNote":
    " O headset está desconectado: só os componentes da base aparecem; ligue ou encaixe o headset para atualizar o dele também.",
  "sit.cannotConfirm":
    "<strong>Não deu para confirmar se está atualizado.</strong> " +
    "Parte das versões não pôde ser lida para comparar com o Atual (online).",
  "sit.checking": "<strong>Conferindo se seu aparelho já está atualizado…</strong>",
  "sit.installedPackage": "<strong>Seu aparelho está com o pacote {label}.</strong> ",
  "sit.noOnlineConfirm":
    "Sem o pacote atual online, não dá para confirmar se há uma versão mais nova.",
  "sit.cannotConfirmNoMatch":
    "<strong>Não deu para confirmar se está atualizado.</strong> " +
    "O aparelho não bate integralmente com nenhum pacote mostrado e o firmware atual online não pôde ser conferido.",
  "sit.selectedWritable.one":
    " Em relação ao pacote selecionado ({label}), {count} componente difere e pode ser gravado agora",
  "sit.selectedWritable.other":
    " Em relação ao pacote selecionado ({label}), {count} componentes diferem e podem ser gravados agora",
  "sit.selectedBaseOnly": ", só na base",
  "sit.selectedBlockedExtra.one":
    " {count} componente difere no headset, que está desconectado e fica para quando ele conectar.",
  "sit.selectedBlockedExtra.other":
    " {count} componentes diferem no headset, que está desconectado e fica para quando ele conectar.",
  "sit.selectedUnknownExtra": " Parte das versões não pôde ser lida para comparar.",
  "sit.selectedOnlyBlocked.one":
    " Em relação ao pacote selecionado ({label}), só {count} componente difere no headset, que está desconectado: ligue o headset ou encaixe na base para gravar o dele.",
  "sit.selectedOnlyBlocked.other":
    " Em relação ao pacote selecionado ({label}), só {count} componentes diferem no headset, que está desconectado: ligue o headset ou encaixe na base para gravar o dele.",
  "sit.selectedCannotCompare":
    " Não deu para comparar tudo com o pacote selecionado ({label}), porque parte das versões não pôde ser lida.",
  "sit.selectedMatches": " O pacote selecionado ({label}) também bate integralmente com o aparelho.",
  "sit.selectedAccOlder":
    " O selecionado é o pacote de recuperação (ACC instalado), mais antigo que o Atual (online).",

  "recovery.title": "Recuperação",
  "recovery.subtitle":
    "Para o defeito em que um rádio lê 0 e a atualização oficial trava em 75%.",
  "recovery.whatTitle": "O que será corrigido",
  "recovery.whatMimasAcc":
    "Ela grava <strong>só o(s) rádio(s) em 0</strong>, com o firmware do " +
    "ASTRO Command Center instalado neste computador. Os demais componentes não são tocados.",
  "recovery.whatMimasOnline":
    "Ela grava <strong>só o(s) rádio(s) em 0</strong>, com o firmware atual " +
    "do servidor oficial da Astro. Os demais componentes não são tocados.",
  "recovery.whatMimasUnavailable":
    "Não há firmware de recuperação disponível agora: o ASTRO Command Center " +
    "clássico não foi encontrado neste computador e o firmware atual não pôde " +
    "ser buscado online. Nada será gravado até uma das opções abaixo estar disponível.",
  "recovery.whatEuropa":
    "Ela grava <strong>só o(s) rádio(s) em 0</strong>, com o firmware oficial " +
    "Ozmo v42 do pacote Europa. Os demais componentes não são tocados. " +
    "Atenção: o suporte ao Gen 3 não foi testado em hardware real.",
  "recovery.howTitle": "Como fazer",
  "recovery.step1": "Headset encaixado na base, ligado e com carga; chave da base em PC.",
  "recovery.step2MimasAcc":
    "Toque no botão abaixo para gravar só o(s) rádio(s) em 0, com o pacote Recuperação (ACC instalado).",
  "recovery.step2MimasOnline":
    "Toque no botão abaixo para gravar só o(s) rádio(s) em 0, com o pacote Atual (online).",
  "recovery.step2MimasUnavailable":
    "Conecte-se à internet ou instale o ASTRO Command Center clássico neste " +
    "computador e toque em Tentar de novo — ou escolha um arquivo .afw manual " +
    "na tela Atualização e grave só o rádio em 0 por lá.",
  "recovery.step2Europa":
    "Toque no botão abaixo para gravar só o(s) rádio(s) em 0, com o pacote oficial Europa (Atual online).",
  "recovery.step3":
    "Confirme digitando {word}. A tela vai para o Registro; não mexa em nada até concluir.",
  "recovery.hardResetQuote":
    "<strong>Se o headset não responder</strong>, faça o <strong>hard reset</strong>: " +
    "tire o headset da base e segure <strong>Game + Dolby por 30 segundos</strong>. " +
    "Depois encaixe de novo, leia o estado e, se o rádio continuar em 0, repita a recuperação.",
  "recovery.purpose":
    "Esta tela é para quando uma atualização trava e um rádio passa a ler 0: " +
    "a recuperação grava <strong>só o rádio afetado</strong>, com o firmware " +
    "oficial — do ASTRO Command Center instalado neste computador ou do " +
    "servidor da Astro — sem tocar nos demais componentes.",
  "recovery.hardReset":
    "Se o headset não responder, faça o <strong>hard reset</strong>: tire o " +
    "headset da base e segure <strong>Game + Dolby por 30 segundos</strong>. " +
    "Depois encaixe de novo e confira o estado.",
  "recovery.btnBoth": "Gravar rádios da base e do headset",
  "recovery.btnBase": "Gravar rádio da base",
  "recovery.btnHeadset": "Gravar rádio do headset",
  "recovery.checking": "Verificando o aparelho…",
  "recovery.checkingPurpose":
    "Estamos lendo a base e o headset para saber se algum rádio está em 0.",
  "recovery.unverifiedTitle": "Aparelho não verificado",
  "recovery.unverifiedText":
    "Abra o aplicativo compilado e conecte o aparelho para verificar se algum rádio precisa de recuperação.",
  "recovery.notConnectedTitle": "Aparelho não conectado",
  "recovery.notConnectedText":
    "Conecte o aparelho para verificar se algum rádio precisa de recuperação. " +
    "Confira o cabo USB e a chave da base em PC.",
  "recovery.statusNotConnected":
    "Conecte o aparelho para verificar se algum rádio precisa de recuperação.",
  "recovery.writingTitle": "Gravando…",
  "recovery.writingText":
    "Acompanhe o progresso no Registro e não desconecte nada até terminar.",
  "recovery.statusWriting": "Gravando. Acompanhe no Registro.",
  "recovery.headsetZeroBlockedTitle":
    "O rádio do headset está em 0, mas o headset está desconectado.",
  "recovery.headsetZeroBlockedText":
    "Ligue o headset ou encaixe na base para recuperar o rádio dele; " +
    "sem o headset, só a base pode ser gravada.",
  "recovery.headsetZeroBlockedStatus":
    "O rádio do headset está em 0, mas o headset está desconectado. " +
    "Ligue o headset ou encaixe na base para recuperar; sem ele, só a base pode ser gravada.",
  "recovery.headsetDisconnectedTitle": "Headset desconectado",
  "recovery.headsetDisconnectedText":
    "A base está conectada, mas o headset está desligado ou fora de " +
    "alcance, então não dá para confirmar o rádio dele. Ligue o " +
    "headset ou encaixe na base e confira de novo.",
  "recovery.headsetDisconnectedStatus":
    "O headset está desconectado. Ligue o headset ou encaixe na base " +
    "para verificar o rádio dele.",
  "recovery.okTitle": "Nenhum rádio está em 0. Nada precisa de recuperação.",
  "recovery.okNextLead": "<strong>Agora você não precisa fazer nada.</strong> ",
  "recovery.statusNotReadyLoading": "Buscando o firmware de recuperação…",
  "recovery.statusNotReady":
    "O pacote oficial de recuperação ainda não foi conferido. Verifique a conexão e toque em Tentar de novo.",
  "recovery.statusUnavailable":
    "Para recuperar: conecte-se à internet e toque em Tentar de novo; ou instale " +
    "o ASTRO Command Center clássico neste computador e toque em Tentar de novo; " +
    "ou escolha um arquivo .afw manual na tela Atualização.",
  "recovery.retryBtn": "Tentar de novo",
  "recovery.statusWillWriteOne": "Será gravado só o rádio em 0, com o pacote {pkg}.",
  "recovery.statusWillWriteBoth": "Será gravado só os rádios em 0, com o pacote {pkg}.",
  "recovery.pkgEuropa": "oficial Europa (Atual online)",
  "recovery.pkgAcc": "Recuperação (ACC instalado)",
  "recovery.pkgOnline": "Atual (online)",
  "recovery.statusHeadsetZeroAlso":
    " O rádio do headset também está em 0, mas só poderá ser recuperado com o headset ligado ou encaixado.",

  "about.title": "Sobre",
  "about.subtitleAfterVersion":
    "— atualização e recuperação de firmware, sem o ASTRO Command Center.",
  "about.modelsTitle": "Modelos suportados",
  "about.gen5":
    "Gen 5 e A50 X atualizam pelo Logitech G HUB e não são reconhecidos aqui.",
  "about.sourcesTitle": "Fontes e segurança",
  "about.sourceFeed":
    "O firmware vem do servidor oficial da Astro " +
    "(<span class=\"mono\">update.astrogaming.com</span>), do ASTRO Command Center " +
    "instalado neste computador (recuperação do Gen 4) ou de um arquivo .afw seu; " +
    "este programa não distribui firmware da Astro/Logitech.",
  "about.sourceConfirm":
    "Nada grava sem você digitar <strong class=\"mono\">{word}</strong>; pacote de " +
    "outro modelo nunca é oferecido nem gravado.",
  "about.sourceLog": "Toda gravação gera registro em arquivo, com progresso por componente.",
  "about.sourceIndependent": "Ferramenta independente, sem afiliação com a Logitech/ASTRO.",
  "about.appTitle": "Aplicativo",
  "about.repoAria": "Abrir o repositório no GitHub: github.com/wyrdwrks/astro-a50-updater",
  "appUpdate.initial": "Verifique se há uma versão mais nova do Astro A50 Updater.",
  "appUpdate.checking": "Verificando se há uma versão mais nova do aplicativo…",
  "appUpdate.upToDate": "Você já está na versão mais recente do aplicativo.",
  "appUpdate.available": "Nova versão {version} disponível. ",
  "appUpdate.availableWriting": "Instale depois que a gravação de firmware terminar.",
  "appUpdate.availableInstall":
    "Instale quando puder reiniciar o programa para usar a nova versão.",
  "appUpdate.downloading":
    "Baixando e instalando a versão {version}… Não feche o programa durante a instalação.",
  "appUpdate.installed":
    "Atualização instalada. Feche e abra o Astro A50 Updater para usar a nova versão.",
  "appUpdate.idleWriting":
    "A verificação fica disponível depois que a gravação de firmware terminar.",
  "appUpdate.checkBtn": "Verificar atualização do aplicativo",
  "appUpdate.checkingBtn": "Verificando…",
  "appUpdate.installBtn": "Baixar e instalar",
  "appUpdate.retryBtn": "Tentar instalar de novo",
  "appUpdate.progressAria": "Progresso da atualização do aplicativo",
  "appUpdate.checkPreviewOnly": "A verificação de atualização só funciona no aplicativo compilado.",
  "appUpdate.checkFailed":
    "Não consegui verificar agora ({detail}). Confira a conexão e tente de novo.",
  "appUpdate.installIncomplete":
    "A instalação não foi concluída. Tente de novo; se persistir, baixe a nova versão pelo repositório.",
  "appUpdate.installFailed":
    "Não consegui instalar a atualização ({detail}). Tente de novo; se persistir, baixe a nova versão pelo repositório.",
  "appUpdate.preparing": "Preparando o download…",
  "appUpdate.repoOpenFailed":
    "Não consegui abrir o navegador. Acesse github.com/wyrdwrks/astro-a50-updater.",
  "appUpdate.notesFull": "Leia as notas de atualização na íntegra",
  "appUpdate.notesFullFailed":
    "Não consegui abrir o navegador. Acesse github.com/wyrdwrks/astro-a50-updater/releases.",
  "appUpdate.modal.title": "Atualização do aplicativo disponível",
  "appUpdate.modal.body":
    "A versão {version} do Astro A50 Updater está disponível. " +
    "Deseja baixar e instalar agora? O programa reinicia ao terminar.",
  "appUpdate.modal.later": "Depois",
  "appUpdate.modal.now": "Atualizar agora",

  "log.title": "Registro",
  "log.subtitle":
    "Progresso e registro da gravação, ao vivo. O arquivo completo fica na pasta de logs do programa.",
  "log.empty":
    "Nenhuma gravação nesta sessão ainda. O progresso aparece aqui quando você gravar.",
  "log.headTitle": "Registro da gravação",
  "log.copy": "Copiar registro",
  "log.copied": "Registro copiado",
  "log.copyFailed": "Não consegui copiar",
  "log.aria": "Registro da gravação",
  "log.stop": "Parar com segurança",
  "log.stopping": "Parando no próximo ponto seguro…",
  "log.waiting": "aguardando…",
  "log.progressAria": "Progresso de {name}",
  "log.chunk": "bloco {chunk}/{chunks}",
  "log.startLine": "Iniciando gravação do pacote {label}: {components}.",
  "log.stopRequestedLine": "Parada solicitada. Aguardando o próximo ponto seguro.",
  "log.stopFailedLine": "Falha ao pedir a parada: {detail}",
  "log.startErrorLine": "Erro ao iniciar: {detail}",
  "result.done": "Gravação concluída",
  "result.notDone": "Gravação não concluída",
  "result.hardReset":
    "Se o headset não responder ou não for detectado, faça o <strong>hard reset</strong>: " +
    "tire o headset da base e segure os botões <strong>Game + Dolby por 30 segundos</strong>. " +
    "Depois encaixe de novo na base, clique em “Atualizar” e, se o rádio continuar em 0, " +
    "repita a gravação só do rádio do headset (RX_RADIO).",
  "result.startFailed": "Não consegui iniciar a gravação",
  "result.writeComplete": "Componentes gravados: {components}.",
  "result.finalStateUnread": "Não deu para reler o estado final do aparelho; confira na tela Estado.",
  "stage.preparing": "preparando",
  "stage.preparing-dfu": "preparando (DFU)",
  "stage.initiate": "iniciando",
  "stage.transfer": "transferindo",
  "stage.finalize": "finalizando",
  "stage.reset": "reiniciando",
  "stage.done": "concluído",
  "stage.stopped": "parado",
  "stage.failed": "falhou",
  "appUpdate.progress.downloading": "Baixando…",
  "appUpdate.progress.downloadingVersion": "Baixando a versão {version}…",
  "appUpdate.progress.installing": "Instalando…",
  "appUpdate.progress.restarting": "Instalado. Reiniciando…",

  "modal.title": "Confirmar gravação",
  "modal.warn":
    "Gravar firmware sempre tem risco: se algo interromper o processo (cabo, energia, " +
    "fechar o programa), o componente pode ficar incompleto e precisar de recuperação. " +
    "Não desconecte nada até terminar.",
  "modal.confirmLabel": "Para confirmar, digite <strong class=\"mono\">{word}</strong>:",
  "modal.cancel": "Cancelar",
  "modal.confirmBtn": "Gravar agora",
  "modal.body":
    "Você vai gravar o pacote <strong>{label}</strong> " +
    "(base <span class=\"mono\">{base}</span>, headset <span class=\"mono\">{headset}</span>) " +
    "nos componentes:",
  "europaModal.title": "Gen 3 (Europa): suporte não testado",
  "europaModal.p1":
    "O suporte ao <strong>Astro A50 Gen 3 (Europa)</strong> deste programa " +
    "<strong>não foi testado em hardware real</strong>. Ele usa o protocolo " +
    "compartilhado com o Gen 4, que é o modelo validado.",
  "europaModal.p2":
    "Gravar firmware no Gen 3 é <strong>por sua conta e risco</strong>: se o " +
    "comportamento do aparelho diferir do esperado, um componente pode ficar " +
    "incompleto e o headset ou a base podem parar de responder.",
  "europaModal.p3": "<strong>Quer continuar mesmo assim?</strong>",
  "europaModal.cancel": "Cancelar",
  "europaModal.continue": "Continuar mesmo assim",

  "error.device-not-found":
    "Aparelho não encontrado. Confira o cabo USB e a chave da base em PC.",
  "error.device-busy": "O aparelho está ocupado com outra operação. Aguarde e tente de novo.",
  "error.write-in-progress": "Já há uma gravação em andamento.",
  "error.invalid-package": "Pacote de firmware inválido.",
  "error.package-model-mismatch":
    "O pacote é de outro modelo e não pode ser gravado neste aparelho.",
  "error.headset-not-connected":
    "Headset não conectado. Ligue o headset ou encaixe na base.",
  "error.europa-not-acknowledged":
    "É preciso confirmar o aviso do Gen 3 (Europa) antes de gravar.",
  "error.confirmation-mismatch": "A palavra de confirmação não confere.",
  "error.no-components": "Nenhum componente foi selecionado para gravar.",
  "error.unknown-component": "Componente desconhecido no pedido de gravação.",
  "error.feed-unreachable": "Não foi possível alcançar o servidor da Astro.",
  "error.feed-invalid": "O servidor da Astro respondeu com dados inválidos.",
  "error.download-failed": "O download do firmware falhou.",
  "error.afw-invalid": "Arquivo .afw inválido ou corrompido.",
  "error.afw-too-large": "Arquivo .afw grande demais.",
  "error.acc-package-not-found":
    "O pacote de recuperação do ASTRO Command Center não foi encontrado neste " +
    "computador. Instale o ASTRO Command Center clássico, ou use o firmware " +
    "atual online ou um arquivo .afw manual.",
  "error.acc-package-invalid":
    "O pacote de recuperação do ASTRO Command Center instalado neste " +
    "computador é inválido ou não pôde ser conferido.",
  "error.hid-open-failed": "Não foi possível abrir a conexão USB (HID) com a base.",
  "error.hid-io": "Falha de comunicação USB (HID) com o aparelho.",
  "error.write-failed": "A gravação do firmware falhou.",
  "error.verify-failed": "A conferência após a gravação falhou.",
  "error.stopped": "Gravação interrompida com segurança.",
  "error.update-check-failed": "Não foi possível verificar a atualização do aplicativo.",
  "error.update-install-failed": "Não foi possível instalar a atualização do aplicativo.",
  "error.no-pending-update": "Nenhuma atualização do aplicativo está pendente.",
  "error.open-repo-failed": "Não foi possível abrir o repositório no navegador.",
  "error.internal": "Erro interno do programa.",
} as const;

export type MessageKey = keyof typeof ptBR;

const en: Record<MessageKey, string> = {
  "confirm.word": "WRITE",

  "meta.description":
    "Astro A50 Updater — firmware updates and recovery for the Astro A50 Gen 4 and Gen 3, an alternative to ASTRO Command Center.",
  "skipLink": "Skip to content",
  "sidebar.aria": "Astro A50 Updater — sidebar",
  "nav.aria": "App sections",
  "nav.estado": "Device status",
  "nav.atualizacao": "Update",
  "nav.recuperacao": "Recovery",
  "nav.registro": "Log",
  "nav.sobre": "About",
  "nav.writing": "writing",
  "nav.versionAria": "Astro A50 Updater version",
  "nav.sobreUpdateAria": "About — app update available",
  "collapse.collapse": "Collapse side menu",
  "collapse.expand": "Expand side menu",
  "side.base": "base",
  "side.headset": "headset",
  "side.reading": "Reading the device…",
  "side.connected": "Device connected",
  "side.baseOnly": "Base station connected · headset off",
  "side.notFound": "Device not found",
  "side.writing": "Writing firmware…",
  "side.preview": "Preview mode",
  "lang.label": "Language",
  "lang.aria": "App language",

  "preview.banner":
    "<strong>Preview mode:</strong> the Tauri backend didn't respond (this page is " +
    "probably open in a browser). You can look around the interface, but reading " +
    "the device and writing only work in the compiled app.",

  "state.title": "Device status",
  "state.subtitle": "See what's connected and whether everything is OK.",
  "state.refresh": "Refresh",
  "state.refreshTitle": "Read the device now — this screen already refreshes itself every second",
  "europa.banner":
    "<strong>Astro A50 Gen 3 (Europa) detected — untested support.</strong> " +
    "Writing on this model is enabled, but it has never been exercised on a " +
    "real Gen 3. It uses the protocol shared with the Gen 4. Writing is at " +
    "your own risk; the app will ask for an extra confirmation first.",
  "state.searching": "Looking for your Astro A50",
  "state.unverified": "Device not verified",
  "state.checkingBaseHeadset": "We're checking the base station and the headset.",
  "state.cannotVerifyHere": "We couldn't verify the device in this environment.",
  "state.fewMoments": "This takes just a few moments.",
  "state.openCompiled": "Open the compiled app to see the device information.",
  "state.notFoundModel": "No device found",
  "state.noUsbTalk": "We couldn't talk to the base station over USB.",
  "state.notFoundNext":
    "Check that the base station is connected to the computer, the switch is set to PC, and the headset is docked and on. This screen checks again every second.",
  "state.baseOff": "The base station is connected, but the headset is off or out of range.",
  "state.baseOffZero":
    "The base station is connected, but the headset is off or out of range — and its radio is at 0.",
  "state.headsetOffNext":
    "Turn the headset on or dock it on the base station to charge. This screen checks again every second.",
  "state.headsetOffZeroNext":
    "Turn the headset on or dock it on the base station to recover its radio. Without the headset, only the base station can be written.",
  "state.zeroProblemBase": "We found a problem: the base station radio is at 0.",
  "state.zeroProblemHeadset": "We found a problem: the headset radio is at 0.",
  "state.zeroProblemBoth":
    "We found a problem: the base station and headset radios are at 0.",
  "state.zeroNext":
    "This can stop the wireless side from working. Open Recovery to fix only the affected part.",
  "state.allGood": "Everything looks good here.",
  "state.allGoodNext":
    "The base station and headset both responded. You can use the device or check for an update.",
  "state.baseTitle": "Base station",
  "state.baseDesc": "The station where the headset docks and charges.",
  "state.headsetTitle": "Headset",
  "state.headsetDesc": "The headset you wear to listen and talk.",
  "state.versionLabel": "Installed version",
  "state.versionHelp": "The number after the dot is the radio version, the wireless part.",
  "state.batteryTitle": "Headset battery",
  "state.batteryChecking": "Checking the charge.",
  "state.connectionTitle": "Computer connection",
  "state.connectionChecking": "Checking the USB connection.",
  "state.technicalDetail": "Technical detail:",
  "chip.checking": "Checking",
  "chip.notFoundBase": "Not found",
  "chip.notFoundHeadset": "Not found",
  "chip.needsRecovery": "Needs recovery",
  "chip.working": "Working",
  "chip.disconnected": "Disconnected",
  "battery.notChecked": "Charge not checked yet.",
  "battery.disconnected":
    "Headset disconnected. Turn it on or dock it on the base station to see the charge.",
  "battery.cannotCheck": "Couldn't check the charge.",
  "battery.lowCharging": "Low charge, but it's already charging on the base station.",
  "battery.low": "Low charge. Leave the headset docked on the base station to charge.",
  "battery.charging": "Charging on the base station.",
  "battery.enough": "Enough charge to use and update.",
  "connection.notChecked": "Connection not checked yet.",
  "connection.usbOk": "The base station is connected to the computer over USB.",
  "connection.usbFail": "The base station didn't respond over USB.",
  "pill.connected": "Device connected",
  "pill.baseConnected": "Base station connected",
  "pill.notFound": "Device not found",
  "pill.checking": "Checking",
  "pill.previewAccess": "No access to the device in this environment (preview mode).",
  "pill.readFailed": "Failed to read the device: {detail}",
  "pill.notFoundDetail": "Device not found: {detail}",
  "state.hintCheck":
    "Check: base station connected over USB, base switch set to PC, headset docked and on, " +
    "and ASTRO Command Center closed. This screen checks again every second.",

  "update.title": "Update",
  "update.subtitle":
    "See whether the device is already up to date and, if it isn't, write only what differs.",
  "update.packageTitle": "Firmware package",
  "update.manualAfw": "Update firmware manually",
  "update.manualAfwAria": "Update firmware manually: choose an .afw file",
  "update.packageListAria": "Firmware package",
  "update.onlineSearching": "Looking up the current firmware on the Astro server…",
  "rec.indicationBase":
    "<strong>Base station radio at 0.</strong> Recovery writes only the affected radio.",
  "rec.indicationHeadset":
    "<strong>Headset radio at 0.</strong> Recovery writes only the affected radio.",
  "rec.indicationBoth":
    "<strong>Base station and headset radios at 0.</strong> Recovery writes only the affected radios.",
  "rec.goto": "Go to Recovery",
  "comp.title": "Components to write",
  "comp.headsetDisconnectedNote":
    "Headset disconnected: only base station components are shown. Turn the headset on or dock it on the base station to update the headset.",
  "comp.updated": "(up to date)",
  "comp.current": "current",
  "comp.target": "target",
  "comp.differsTag": "differs from target",
  "comp.unknown": "unknown",
  "component.tx_mcu": "Base station — main",
  "component.tx_radio": "Base station — radio",
  "component.rx_mcu": "Headset — main",
  "component.rx_radio": "Headset — radio",
  "write.title": "Write",
  "write.nothingSelected": "Nothing selected to write.",
  "write.btn": "Write",
  "write.hintAfterConfirm":
    "After you confirm, the screen switches to the Log and navigation locks until it finishes.",
  "write.summaryPreview": "Preview mode: writing only works in the compiled app.",
  "write.summaryNotConnected":
    "Device not connected. Connect the base station, dock the headset, and click “Refresh”.",
  "write.summaryNone": "No components checked for writing.",
  "write.summary.one": "Package {label} · {count} component: {names}.",
  "write.summary.other": "Package {label} · {count} components: {names}.",
  "pkg.online.label": "Current (online)",
  "pkg.acc.label": "Recovery (installed ACC)",
  "pkg.online.descMimas": "Current Gen 4 (Mimas) firmware, from the official server.",
  "pkg.online.descEuropa":
    "Current Gen 3 (Europa) firmware, from the official server. Not tested on real hardware.",
  "pkg.acc.desc":
    "Recovery firmware from the ASTRO Command Center installed on this computer.",
  "pkg.noneAvailable":
    "No package is available right now. Connect to the internet to look up " +
    "Current (online), install the classic ASTRO Command Center for Recovery " +
    "(installed ACC) to appear, or choose a manual .afw file above.",
  "pkg.custom.desc": "An .afw file you chose, read and checked by the app.",
  "pkg.targetsBase": "Base station",
  "pkg.targetsHeadset": "Headset",
  "pkg.installedOnline": "✓ Your device is up to date with this one",
  "pkg.installed": "✓ Your device is on this package",
  "online.checkedAt":
    "Current firmware checked at {time} on update.astrogaming.com — base station {base}, headset {headset}.",
  "online.remainingEuropa": "Only your own Europa .afw file remains.",
  "online.remainingMimasAcc":
    "Recovery (installed ACC) and your own .afw file remain.",
  "online.remainingMimasNoAcc":
    "Only your own .afw file remains — or install the classic ASTRO Command " +
    "Center for Recovery (installed ACC) to appear here.",
  "online.remainingPreview": "No package is offered in this environment.",
  "online.previewCannot":
    "Preview mode: the current firmware couldn't be checked here. {remaining}",
  "online.noConnection":
    "No connection to the Astro server ({detail}): the current firmware couldn't be checked. {remaining}",
  "model.gen3": "Gen 3 (Europa)",
  "model.gen4": "Gen 4 (Mimas)",
  "afw.modelMismatch":
    "This .afw is for the {fileModel}, but the connected device is the {deviceModel}. " +
    "A package for another model is never offered or written.",
  "afw.previewCannot": "In preview mode the file can't be checked. Open the compiled app.",
  "afw.readFailed": "Couldn't read that .afw: {detail}",

  "sit.notVerified":
    "<strong>Device not verified.</strong> Open the compiled app to find out whether it's already up to date.",
  "sit.connectDevice":
    "<strong>Connect the device</strong> to find out whether it's already up to date.",
  "sit.zero":
    "<strong>Your device isn't up to date:</strong> a radio is at 0. " +
    "Use Recovery to fix only the affected radio.",
  "sit.upToDate":
    "<strong>Your device is already on the current firmware.</strong> " +
    "It's on the Current (online) package; you don't need to write anything to update.",
  "sit.baseUpHeadsetUnread":
    "<strong>The base station is already on the current firmware.</strong> " +
    "We couldn't read the headset version to confirm whether it is too.",
  "sit.baseUpHeadsetOff":
    "<strong>The base station is already on the current firmware.</strong> " +
    "The headset is disconnected, so its version can't be confirmed; turn the headset on or dock it on the base station to check.",
  "sit.headsetZeroNote": " Its radio is at 0 and will need Recovery when it connects.",
  "sit.baseUpHeadsetPending":
    "<strong>The base station is already on the current firmware. The headset still needs it.</strong> " +
    "It's disconnected, so its components don't show up for writing. " +
    "Turn the headset on or dock it on the base station to update the headset.",
  "sit.notUpToDateLead": "<strong>Your device isn't on the current firmware yet.</strong> ",
  "sit.diffCount.one": "{count} component differs from Current (online).",
  "sit.diffCount.other": "{count} components differ from Current (online).",
  "sit.diffAtLeast.one":
    "At least {count} component differs from Current (online); some versions couldn't be read.",
  "sit.diffAtLeast.other":
    "At least {count} components differ from Current (online); some versions couldn't be read.",
  "sit.nextWriteMarked": " To update, write the components checked below.",
  "sit.nextSelectOnline":
    " To get on the current firmware, select Current (online) and write the checked components.",
  "sit.headsetPendingNote":
    " The headset is disconnected: only base station components are shown; turn the headset on or dock it on the base station to update it too.",
  "sit.cannotConfirm":
    "<strong>We couldn't confirm whether it's up to date.</strong> " +
    "Some versions couldn't be read to compare with Current (online).",
  "sit.checking": "<strong>Checking whether your device is already up to date…</strong>",
  "sit.installedPackage": "<strong>Your device is on the {label} package.</strong> ",
  "sit.noOnlineConfirm":
    "Without the current online package, we can't confirm whether there's a newer version.",
  "sit.cannotConfirmNoMatch":
    "<strong>We couldn't confirm whether it's up to date.</strong> " +
    "The device doesn't fully match any package shown, and the current online firmware couldn't be checked.",
  "sit.selectedWritable.one":
    " Compared with the selected package ({label}), {count} component differs and can be written now",
  "sit.selectedWritable.other":
    " Compared with the selected package ({label}), {count} components differ and can be written now",
  "sit.selectedBaseOnly": ", on the base station only",
  "sit.selectedBlockedExtra.one":
    " {count} component differs on the headset, which is disconnected and will wait until it connects.",
  "sit.selectedBlockedExtra.other":
    " {count} components differ on the headset, which is disconnected and will wait until it connects.",
  "sit.selectedUnknownExtra": " Some versions couldn't be read for comparison.",
  "sit.selectedOnlyBlocked.one":
    " Compared with the selected package ({label}), only {count} component differs, on the headset, which is disconnected: turn the headset on or dock it on the base station to write it.",
  "sit.selectedOnlyBlocked.other":
    " Compared with the selected package ({label}), only {count} components differ, on the headset, which is disconnected: turn the headset on or dock it on the base station to write it.",
  "sit.selectedCannotCompare":
    " We couldn't compare everything with the selected package ({label}), because some versions couldn't be read.",
  "sit.selectedMatches": " The selected package ({label}) also matches the device in full.",
  "sit.selectedAccOlder":
    " The selected package is the recovery package (installed ACC), older than Current (online).",

  "recovery.title": "Recovery",
  "recovery.subtitle":
    "For the fault where a radio reads 0 and the official update stalls at 75%.",
  "recovery.whatTitle": "What will be fixed",
  "recovery.whatMimasAcc":
    "It writes <strong>only the radio(s) at 0</strong>, with the firmware from " +
    "the ASTRO Command Center installed on this computer. The other components are not touched.",
  "recovery.whatMimasOnline":
    "It writes <strong>only the radio(s) at 0</strong>, with the current firmware " +
    "from Astro's official server. The other components are not touched.",
  "recovery.whatMimasUnavailable":
    "No recovery firmware is available right now: the classic ASTRO Command " +
    "Center was not found on this computer and the current firmware couldn't " +
    "be looked up online. Nothing will be written until one of the options below is available.",
  "recovery.whatEuropa":
    "It writes <strong>only the radio(s) at 0</strong>, with the official " +
    "Ozmo v42 firmware from the Europa package. The other components are not touched. " +
    "Note: Gen 3 support has not been tested on real hardware.",
  "recovery.howTitle": "How to do it",
  "recovery.step1": "Headset docked on the base station, on, and charged; base switch set to PC.",
  "recovery.step2MimasAcc":
    "Tap the button below to write only the radio(s) at 0, using the Recovery (installed ACC) package.",
  "recovery.step2MimasOnline":
    "Tap the button below to write only the radio(s) at 0, using the Current (online) package.",
  "recovery.step2MimasUnavailable":
    "Connect to the internet or install the classic ASTRO Command Center on " +
    "this computer and tap Try again — or choose a manual .afw file on the " +
    "Update screen and write only the radio at 0 there.",
  "recovery.step2Europa":
    "Tap the button below to write only the radio(s) at 0, using the official Europa package (Current (online)).",
  "recovery.step3":
    "Confirm by typing {word}. The screen switches to the Log; don't touch anything until it finishes.",
  "recovery.hardResetQuote":
    "<strong>If the headset doesn't respond</strong>, do a <strong>hard reset</strong>: " +
    "take the headset off the base station and hold <strong>Game + Dolby for 30 seconds</strong>. " +
    "Then dock it again, read the status, and if the radio is still at 0, repeat the recovery.",
  "recovery.purpose":
    "This screen is for when an update stalls and a radio starts reading 0: " +
    "recovery writes <strong>only the affected radio</strong>, with the official " +
    "firmware — from the ASTRO Command Center installed on this computer or " +
    "from Astro's server — without touching the other components.",
  "recovery.hardReset":
    "If the headset doesn't respond, do a <strong>hard reset</strong>: take the " +
    "headset off the base station and hold <strong>Game + Dolby for 30 seconds</strong>. " +
    "Then dock it again and check the status.",
  "recovery.btnBoth": "Write base station and headset radios",
  "recovery.btnBase": "Write base station radio",
  "recovery.btnHeadset": "Write headset radio",
  "recovery.checking": "Checking the device…",
  "recovery.checkingPurpose":
    "We're reading the base station and headset to see whether any radio is at 0.",
  "recovery.unverifiedTitle": "Device not verified",
  "recovery.unverifiedText":
    "Open the compiled app and connect the device to check whether any radio needs recovery.",
  "recovery.notConnectedTitle": "Device not connected",
  "recovery.notConnectedText":
    "Connect the device to check whether any radio needs recovery. " +
    "Check the USB cable and set the base switch to PC.",
  "recovery.statusNotConnected":
    "Connect the device to check whether any radio needs recovery.",
  "recovery.writingTitle": "Writing…",
  "recovery.writingText":
    "Follow the progress in the Log and don't disconnect anything until it finishes.",
  "recovery.statusWriting": "Writing. Follow along in the Log.",
  "recovery.headsetZeroBlockedTitle":
    "The headset radio is at 0, but the headset is disconnected.",
  "recovery.headsetZeroBlockedText":
    "Turn the headset on or dock it on the base station to recover its radio; " +
    "without the headset, only the base station can be written.",
  "recovery.headsetZeroBlockedStatus":
    "The headset radio is at 0, but the headset is disconnected. " +
    "Turn the headset on or dock it on the base station to recover it; without it, only the base station can be written.",
  "recovery.headsetDisconnectedTitle": "Headset disconnected",
  "recovery.headsetDisconnectedText":
    "The base station is connected, but the headset is off or out of " +
    "range, so its radio can't be confirmed. Turn the headset on or " +
    "dock it on the base station and check again.",
  "recovery.headsetDisconnectedStatus":
    "The headset is disconnected. Turn it on or dock it on the base station " +
    "to check its radio.",
  "recovery.okTitle": "No radio is at 0. Nothing needs recovery.",
  "recovery.okNextLead": "<strong>You don't need to do anything right now.</strong> ",
  "recovery.statusNotReadyLoading": "Looking up the recovery firmware…",
  "recovery.statusNotReady":
    "The official recovery package hasn't been checked yet. Check your connection and tap Try again.",
  "recovery.statusUnavailable":
    "To recover: connect to the internet and tap Try again; or install the " +
    "classic ASTRO Command Center on this computer and tap Try again; or " +
    "choose a manual .afw file on the Update screen.",
  "recovery.retryBtn": "Try again",
  "recovery.statusWillWriteOne": "Only the radio at 0 will be written, using the {pkg}.",
  "recovery.statusWillWriteBoth": "Only the radios at 0 will be written, using the {pkg}.",
  "recovery.pkgEuropa": "official Europa package (Current (online))",
  "recovery.pkgAcc": "Recovery (installed ACC) package",
  "recovery.pkgOnline": "Current (online) package",
  "recovery.statusHeadsetZeroAlso":
    " The headset radio is also at 0, but it can only be recovered with the headset on or docked.",

  "about.title": "About",
  "about.subtitleAfterVersion":
    "— firmware updates and recovery, without ASTRO Command Center.",
  "about.modelsTitle": "Supported models",
  "about.gen5": "Gen 5 and A50 X update through Logitech G HUB and aren't recognized here.",
  "about.sourcesTitle": "Sources and safety",
  "about.sourceFeed":
    "Firmware comes from Astro's official server " +
    "(<span class=\"mono\">update.astrogaming.com</span>), from the ASTRO Command " +
    "Center installed on this computer (Gen 4 recovery), or from your own .afw " +
    "file; this app does not distribute Astro/Logitech firmware.",
  "about.sourceConfirm":
    "Nothing is written until you type <strong class=\"mono\">{word}</strong>; a package for " +
    "another model is never offered or written.",
  "about.sourceLog": "Every write produces a log file, with progress per component.",
  "about.sourceIndependent": "Independent tool, not affiliated with Logitech/ASTRO.",
  "about.appTitle": "App",
  "about.repoAria": "Open the repository on GitHub: github.com/wyrdwrks/astro-a50-updater",
  "appUpdate.initial": "Check whether there's a newer version of Astro A50 Updater.",
  "appUpdate.checking": "Checking for a newer version of the app…",
  "appUpdate.upToDate": "You're already on the latest version of the app.",
  "appUpdate.available": "New version {version} available. ",
  "appUpdate.availableWriting": "Install it after the firmware write finishes.",
  "appUpdate.availableInstall":
    "Install it when you can restart the app to use the new version.",
  "appUpdate.downloading":
    "Downloading and installing version {version}… Don't close the app during installation.",
  "appUpdate.installed":
    "Update installed. Close and reopen Astro A50 Updater to use the new version.",
  "appUpdate.idleWriting": "Checking becomes available after the firmware write finishes.",
  "appUpdate.checkBtn": "Check for app updates",
  "appUpdate.checkingBtn": "Checking…",
  "appUpdate.installBtn": "Download and install",
  "appUpdate.retryBtn": "Try installing again",
  "appUpdate.progressAria": "App update progress",
  "appUpdate.checkPreviewOnly": "Update checks only work in the compiled app.",
  "appUpdate.checkFailed":
    "Couldn't check right now ({detail}). Check your connection and try again.",
  "appUpdate.installIncomplete":
    "The installation didn't finish. Try again; if it persists, download the new version from the repository.",
  "appUpdate.installFailed":
    "Couldn't install the update ({detail}). Try again; if it persists, download the new version from the repository.",
  "appUpdate.preparing": "Preparing the download…",
  "appUpdate.repoOpenFailed":
    "Couldn't open the browser. Go to github.com/wyrdwrks/astro-a50-updater.",
  "appUpdate.notesFull": "Read the full update notes",
  "appUpdate.notesFullFailed":
    "Couldn't open the browser. Go to github.com/wyrdwrks/astro-a50-updater/releases.",
  "appUpdate.modal.title": "App update available",
  "appUpdate.modal.body":
    "Version {version} of Astro A50 Updater is available. " +
    "Download and install it now? The app restarts when it finishes.",
  "appUpdate.modal.later": "Later",
  "appUpdate.modal.now": "Update now",

  "log.title": "Log",
  "log.subtitle": "Live write progress and log. The full file is in the app's log folder.",
  "log.empty": "No writes in this session yet. Progress shows up here when you write.",
  "log.headTitle": "Write log",
  "log.copy": "Copy log",
  "log.copied": "Log copied",
  "log.copyFailed": "Couldn't copy",
  "log.aria": "Write log",
  "log.stop": "Stop safely",
  "log.stopping": "Stopping at the next safe point…",
  "log.waiting": "waiting…",
  "log.progressAria": "Progress of {name}",
  "log.chunk": "block {chunk}/{chunks}",
  "log.startLine": "Starting write of package {label}: {components}.",
  "log.stopRequestedLine": "Stop requested. Waiting for the next safe point.",
  "log.stopFailedLine": "Failed to request the stop: {detail}",
  "log.startErrorLine": "Error starting: {detail}",
  "result.done": "Write complete",
  "result.notDone": "Write not completed",
  "result.hardReset":
    "If the headset doesn't respond or isn't detected, do a <strong>hard reset</strong>: " +
    "take the headset off the base station and hold the <strong>Game + Dolby buttons for 30 seconds</strong>. " +
    "Then dock it on the base station again, click “Refresh”, and if the radio is still at 0, " +
    "repeat the write for the headset radio only (RX_RADIO).",
  "result.startFailed": "Couldn't start the write",
  "result.writeComplete": "Components written: {components}.",
  "result.finalStateUnread": "Couldn't re-read the device's final state; check the Status screen.",
  "stage.preparing": "preparing",
  "stage.preparing-dfu": "preparing (DFU)",
  "stage.initiate": "starting",
  "stage.transfer": "transferring",
  "stage.finalize": "finalizing",
  "stage.reset": "restarting",
  "stage.done": "done",
  "stage.stopped": "stopped",
  "stage.failed": "failed",
  "appUpdate.progress.downloading": "Downloading…",
  "appUpdate.progress.downloadingVersion": "Downloading version {version}…",
  "appUpdate.progress.installing": "Installing…",
  "appUpdate.progress.restarting": "Installed. Restarting…",

  "modal.title": "Confirm write",
  "modal.warn":
    "Writing firmware always carries risk: if something interrupts the process (cable, power, " +
    "closing the app), the component may be left incomplete and need recovery. " +
    "Don't disconnect anything until it finishes.",
  "modal.confirmLabel": "To confirm, type <strong class=\"mono\">{word}</strong>:",
  "modal.cancel": "Cancel",
  "modal.confirmBtn": "Write now",
  "modal.body":
    "You're about to write package <strong>{label}</strong> " +
    "(base station <span class=\"mono\">{base}</span>, headset <span class=\"mono\">{headset}</span>) " +
    "to these components:",
  "europaModal.title": "Gen 3 (Europa): untested support",
  "europaModal.p1":
    "This app's support for the <strong>Astro A50 Gen 3 (Europa)</strong> " +
    "<strong>has not been tested on real hardware</strong>. It uses the protocol " +
    "shared with the Gen 4, which is the validated model.",
  "europaModal.p2":
    "Writing firmware on the Gen 3 is <strong>at your own risk</strong>: if the " +
    "device behaves differently than expected, a component may be left " +
    "incomplete and the headset or base station may stop responding.",
  "europaModal.p3": "<strong>Do you want to continue anyway?</strong>",
  "europaModal.cancel": "Cancel",
  "europaModal.continue": "Continue anyway",

  "error.device-not-found":
    "Device not found. Check the USB cable and set the base station switch to PC.",
  "error.device-busy": "The device is busy with another operation. Wait and try again.",
  "error.write-in-progress": "A write is already in progress.",
  "error.invalid-package": "Invalid firmware package.",
  "error.package-model-mismatch":
    "This package is for a different model and can't be written to this device.",
  "error.headset-not-connected":
    "Headset not connected. Turn the headset on or dock it on the base station.",
  "error.europa-not-acknowledged":
    "You need to acknowledge the Gen 3 (Europa) warning before writing.",
  "error.confirmation-mismatch": "The confirmation word doesn't match.",
  "error.no-components": "No components were selected to write.",
  "error.unknown-component": "Unknown component in the write request.",
  "error.feed-unreachable": "Couldn't reach the Astro server.",
  "error.feed-invalid": "The Astro server returned invalid data.",
  "error.download-failed": "The firmware download failed.",
  "error.afw-invalid": "Invalid or corrupted .afw file.",
  "error.afw-too-large": "The .afw file is too large.",
  "error.acc-package-not-found":
    "The ASTRO Command Center recovery package was not found on this " +
    "computer. Install the classic ASTRO Command Center, or use the current " +
    "online firmware or a manual .afw file.",
  "error.acc-package-invalid":
    "The recovery package from the ASTRO Command Center installed on this " +
    "computer is invalid or couldn't be checked.",
  "error.hid-open-failed": "Couldn't open the USB (HID) connection to the base station.",
  "error.hid-io": "USB (HID) communication with the device failed.",
  "error.write-failed": "Writing the firmware failed.",
  "error.verify-failed": "Post-write verification failed.",
  "error.stopped": "Write stopped safely.",
  "error.update-check-failed": "Couldn't check for app updates.",
  "error.update-install-failed": "Couldn't install the app update.",
  "error.no-pending-update": "No app update is pending.",
  "error.open-repo-failed": "Couldn't open the repository in your browser.",
  "error.internal": "Internal app error.",
};

export const dictionaries: Record<Locale, Record<MessageKey, string>> = {
  "pt-BR": ptBR,
  en,
};

export type MessageParams = Record<string, string | number>;

function isLocale(value: string | null | undefined): value is Locale {
  return value === "pt-BR" || value === "en";
}

/** Detecção inicial: salvo > navigator.language pt-* => pt-BR, resto en. */
export function detectLocale(
  saved?: string | null,
  navigatorLanguage?: string | null,
): Locale {
  if (saved === undefined) {
    try {
      saved = globalThis.localStorage?.getItem(LOCALE_STORAGE_KEY);
    } catch {
      saved = null;
    }
  }
  if (isLocale(saved)) return saved;
  const language =
    navigatorLanguage ?? globalThis.navigator?.language ?? "";
  return language.toLowerCase().startsWith("pt") ? "pt-BR" : "en";
}

let currentLocale: Locale = detectLocale();
const listeners = new Set<(locale: Locale) => void>();

export function getLocale(): Locale {
  return currentLocale;
}

export function onLocaleChange(
  listener: (locale: Locale) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLocale(locale: Locale, persist = true): void {
  currentLocale = locale;
  if (persist) {
    try {
      globalThis.localStorage?.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // Sem storage (preview restrito): o idioma vale só nesta sessão.
    }
  }
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
  for (const listener of listeners) listener(locale);
}

/** Traduz com interpolação {nome}; parâmetro ausente fica visível. */
export function t(
  key: MessageKey,
  params?: MessageParams,
  locale: Locale = currentLocale,
): string {
  const template = dictionaries[locale][key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

/** Plural simples: usa "<base>.one" para 1 e "<base>.other" no resto. */
export function tp(
  base: string,
  count: number,
  params?: MessageParams,
  locale: Locale = currentLocale,
): string {
  const key = `${base}.${count === 1 ? "one" : "other"}` as MessageKey;
  return t(key, { count, ...params }, locale);
}

/** Palavra de confirmação digitada: GRAVAR (pt) / WRITE (en). */
export function confirmationWord(locale: Locale = currentLocale): string {
  return t("confirm.word", undefined, locale);
}

const BACKEND_ERROR_RE = /^err:([a-z0-9-]+)(?:\|([\s\S]*))?$/;

/**
 * Erro do backend "err:<codigo>|<detalhe>" -> mensagem do dicionário,
 * com o detalhe como complemento técnico quando ele acrescenta algo.
 * Código desconhecido: mostra o detalhe, ou o texto cru se não houver.
 * Texto fora do formato (ex.: mensagem antiga) passa como veio.
 */
export function translateBackendError(
  err: unknown,
  locale: Locale = currentLocale,
): string {
  const raw = err instanceof Error ? err.message : String(err);
  const match = BACKEND_ERROR_RE.exec(raw.trim());
  if (!match) return raw;
  const code = match[1];
  const detail = (match[2] ?? "").trim();
  const key = `error.${code}` as MessageKey;
  if (!(key in dictionaries[locale])) return detail || raw;
  const message = t(key, undefined, locale);
  if (!detail || detail === code) return message;
  // Sem duplicar: detalhe que já está na mensagem (ou a contém) não repete.
  if (message.includes(detail) || detail.includes(message)) return message;
  return `${message} — ${detail}`;
}

/**
 * Aplica o dicionário ao HTML estático: data-i18n (texto),
 * data-i18n-html (HTML), data-i18n-aria, data-i18n-title,
 * data-i18n-placeholder e data-i18n-content (meta). {word} já vem
 * preenchido com a palavra de confirmação do idioma ativo.
 */
export function applyStaticI18n(root: ParentNode = document): void {
  const params = { word: confirmationWord() };
  const apply = (
    selector: string,
    datasetKey: string,
    set: (node: Element, value: string) => void,
  ) => {
    root.querySelectorAll(selector).forEach((node) => {
      const key = (node as HTMLElement).dataset[datasetKey] as
        | MessageKey
        | undefined;
      if (key) set(node, t(key, params));
    });
  };
  apply("[data-i18n]", "i18n", (node, value) => {
    node.textContent = value;
  });
  apply("[data-i18n-html]", "i18nHtml", (node, value) => {
    node.innerHTML = value;
  });
  apply("[data-i18n-aria]", "i18nAria", (node, value) => {
    node.setAttribute("aria-label", value);
  });
  apply("[data-i18n-title]", "i18nTitle", (node, value) => {
    node.setAttribute("title", value);
  });
  apply("[data-i18n-placeholder]", "i18nPlaceholder", (node, value) => {
    node.setAttribute("placeholder", value);
  });
  apply("[data-i18n-content]", "i18nContent", (node, value) => {
    node.setAttribute("content", value);
  });
}

/** Tradutor preso a um locale (para módulos puros, ex.: package-situation). */
export interface Translator {
  t(key: MessageKey, params?: MessageParams): string;
  tp(base: string, count: number, params?: MessageParams): string;
}

export function translatorFor(locale: Locale = currentLocale): Translator {
  return {
    t: (key, params) => t(key, params, locale),
    tp: (base, count, params) => tp(base, count, params, locale),
  };
}
