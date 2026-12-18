//! Notas da atualização: texto da release publicada no GitHub, limpo
//! para leitura em texto puro na tela Sobre.
//!
//! O `latest.json` do updater carrega em `notes` o texto genérico que
//! o workflow grava ao criar o draft — não é o texto que o mantenedor
//! edita na release. Por isso, ao detectar uma versão nova, o backend
//! busca o corpo da release daquela tag na API pública do GitHub (sem
//! token, repositório público) e usa esse texto; qualquer falha cai de
//! volta para as notas do `latest.json` (ver `updater.rs`).
//!
//! Este módulo é puro (sem rede, sem Tauri) para a limpeza de markdown
//! e o parse serem testáveis isolados. A tela recebe texto puro e
//! continua usando `textContent`: nada aqui gera HTML.

/// URL da API pública para a release da tag `v{versão}`.
///
/// A versão vem do `latest.json` assinado, mas mesmo assim só aceita o
/// formato esperado de versão (`1.2.3`, com pré-release/build opcional):
/// qualquer outra coisa retorna `None` e o chamador usa o fallback, em
/// vez de montar uma URL com o que veio no JSON.
fn validated_version(version: &str) -> Option<&str> {
    let version = version.trim();
    let version = version
        .strip_prefix('v')
        .or_else(|| version.strip_prefix('V'))
        .unwrap_or(version);
    let valid = !version.is_empty()
        && version.chars().next().is_some_and(|c| c.is_ascii_digit())
        && !version.contains("..")
        && version
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'));
    valid.then_some(version)
}

pub(crate) fn release_api_url(version: &str) -> Option<String> {
    validated_version(version).map(|version| {
        format!("https://api.github.com/repos/wyrdwrks/astro-a50-updater/releases/tags/v{version}")
    })
}

/// Página pública da release da tag `v{versão}` (link "notas na
/// íntegra" quando o texto trunca na tela Sobre). Mesma validação de
/// versão da URL da API: nunca monta URL com texto livre.
pub(crate) fn release_page_url(version: &str) -> Option<String> {
    validated_version(version).map(|version| {
        format!("https://github.com/wyrdwrks/astro-a50-updater/releases/tag/v{version}")
    })
}

/// Extrai e limpa o `body` da resposta da API de releases.
///
/// `None` para JSON inválido, `body` ausente/nulo ou texto que some na
/// limpeza (vazio, só imagem etc.) — todos os casos em que o chamador
/// deve usar as notas do `latest.json`.
pub(crate) fn parse_release_notes(bytes: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let body = value.get("body")?.as_str()?;
    let cleaned = clean_markdown(body);
    (!cleaned.is_empty()).then_some(cleaned)
}

/// Escolhe as notas exibidas: o texto da release quando ele veio, senão
/// as notas do `latest.json` (`update.body`), também limpas — o texto
/// genérico do workflow tem crases de markdown que não precisam aparecer
/// na tela. Sem nenhum dos dois, `None` e a tela não mostra notas.
pub(crate) fn resolve_notes(
    release_notes: Option<String>,
    fallback: Option<&str>,
) -> Option<String> {
    if let Some(notes) = release_notes.filter(|notes| !notes.trim().is_empty()) {
        return Some(notes);
    }
    let cleaned = clean_markdown(fallback?);
    (!cleaned.is_empty()).then_some(cleaned)
}

// ------------------------------------------------- limpeza de markdown ---

/// Converte markdown de release em texto puro legível: títulos sem
/// `#`, ênfase e código sem marcadores, links só com o texto, imagens
/// fora, bullets como `•`, quebras de linha preservadas (linhas em
/// branco repetidas viram uma só).
pub(crate) fn clean_markdown(input: &str) -> String {
    let normalized = input.replace("\r\n", "\n").replace('\r', "\n");
    let mut lines: Vec<String> = Vec::new();
    let mut in_fence = false;
    let mut prev_heading = false;

    for raw in normalized.lines() {
        let trimmed = raw.trim();

        // Cerca de código: some a cerca, fica o conteúdo como está.
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            lines.push(raw.trim_end().to_string());
            continue;
        }
        if is_rule(trimmed) || is_table_separator(trimmed) || is_reference_definition(trimmed) {
            continue;
        }

        // Citação: tira o `>` (repetido, se aninhada) e segue o fluxo.
        let mut content = raw.trim_start();
        while let Some(rest) = content.strip_prefix('>') {
            content = rest.strip_prefix(' ').unwrap_or(rest).trim_start();
        }
        if let Some(alert) = github_alert(content.trim()) {
            lines.push(alert.to_string());
            continue;
        }

        let indent_len = raw.len() - raw.trim_start_matches([' ', '\t']).len();
        let indent = " ".repeat(indent_len.min(6));

        // Linha em branco logo depois de título some: na tela as notas
        // são cortadas em poucas linhas e o branco gastaria uma delas.
        if trimmed.is_empty() && prev_heading {
            continue;
        }
        prev_heading = strip_heading(content).is_some();

        let line = if let Some(heading) = strip_heading(content) {
            clean_inline(heading, 0)
        } else if let Some(item) = strip_bullet(content) {
            let (mark, item) = strip_checkbox(item);
            format!("{indent}• {mark}{}", clean_inline(item, 0))
        } else if let Some(cells) = table_cells(trimmed) {
            cells
                .iter()
                .map(|cell| clean_inline(cell, 0))
                .collect::<Vec<_>>()
                .join(" · ")
        } else {
            format!("{indent}{}", clean_inline(content, 0))
        };
        lines.push(line.trim_end().to_string());
    }

    // No máximo uma linha em branco seguida; sem branco nas pontas.
    let mut out: Vec<&str> = Vec::new();
    for line in &lines {
        if line.is_empty() && (out.is_empty() || out.last() == Some(&"")) {
            continue;
        }
        out.push(line);
    }
    while out.last() == Some(&"") {
        out.pop();
    }
    out.join("\n").trim().to_string()
}

/// `---`, `***`, `___`, `===` (sublinhado de título) e variantes com
/// espaços: separador visual, sem texto para a tela.
fn is_rule(trimmed: &str) -> bool {
    let mut chars = trimmed.chars().filter(|c| !c.is_whitespace());
    let Some(first) = chars.next() else {
        return false;
    };
    matches!(first, '-' | '*' | '_' | '=')
        && trimmed.chars().filter(|c| *c == first).count() >= 3
        && chars.all(|c| c == first)
}

/// Linha separadora de tabela (`| --- | :---: |`).
fn is_table_separator(trimmed: &str) -> bool {
    trimmed.contains('|')
        && trimmed.contains('-')
        && trimmed
            .chars()
            .all(|c| matches!(c, '|' | '-' | ':' | ' ' | '\t'))
}

/// Definição de link de referência (`[ref]: https://…`): o texto do
/// link já ficou na linha onde ele é usado; a definição some.
fn is_reference_definition(trimmed: &str) -> bool {
    let Some(rest) = trimmed.strip_prefix('[') else {
        return false;
    };
    let Some((_, target)) = rest.split_once("]:") else {
        return false;
    };
    let target = target.trim().trim_start_matches('<');
    target.contains("://") || target.starts_with("www.")
}

/// Alertas do GitHub (`> [!NOTE]`) viram o rótulo em português.
fn github_alert(trimmed: &str) -> Option<&'static str> {
    match trimmed {
        "[!NOTE]" => Some("Nota:"),
        "[!TIP]" => Some("Dica:"),
        "[!IMPORTANT]" => Some("Importante:"),
        "[!WARNING]" => Some("Aviso:"),
        "[!CAUTION]" => Some("Cuidado:"),
        _ => None,
    }
}

/// `# Título` → `Título` (1–6 `#`, com os `#` de fechamento fora).
fn strip_heading(content: &str) -> Option<&str> {
    let hashes = content.chars().take_while(|c| *c == '#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let rest = &content[hashes..];
    if !rest.is_empty() && !rest.starts_with([' ', '\t']) {
        return None;
    }
    Some(rest.trim().trim_end_matches('#').trim_end())
}

/// `- item`, `* item`, `+ item` → `item`.
fn strip_bullet(content: &str) -> Option<&str> {
    let mut chars = content.chars();
    let first = chars.next()?;
    if !matches!(first, '-' | '*' | '+') {
        return None;
    }
    let rest = chars.as_str();
    if !rest.starts_with([' ', '\t']) {
        return None;
    }
    Some(rest.trim_start())
}

/// `- [ ] tarefa` / `- [x] feita` → marca de caixa + texto.
fn strip_checkbox(item: &str) -> (&'static str, &str) {
    if let Some(rest) = item.strip_prefix("[ ] ") {
        ("☐ ", rest)
    } else if let Some(rest) = item
        .strip_prefix("[x] ")
        .or_else(|| item.strip_prefix("[X] "))
    {
        ("☑ ", rest)
    } else {
        ("", item)
    }
}

/// Linha de tabela (`| a | b |`) → células, para juntar com `·`.
fn table_cells(trimmed: &str) -> Option<Vec<&str>> {
    if !trimmed.starts_with('|') || !trimmed.ends_with('|') || trimmed.matches('|').count() < 2 {
        return None;
    }
    Some(
        trimmed
            .trim_matches('|')
            .split('|')
            .map(str::trim)
            .collect(),
    )
}

/// Limpeza dentro da linha: ênfase, código, links, imagens, HTML e
/// entidades. `depth` limita a recursão de texto de link/ênfase
/// aninhada vinda de markdown malformado.
fn clean_inline(text: &str, depth: usize) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            // Escape de markdown: fica o caractere literal.
            '\\' if i + 1 < chars.len() && chars[i + 1].is_ascii_punctuation() => {
                out.push(chars[i + 1]);
                i += 2;
            }
            // Imagem: fora inteira (alt e URL não ajudam na tela).
            '!' if chars.get(i + 1) == Some(&'[') => match parse_link(&chars, i + 1) {
                Some((_, end)) => i = end,
                None => {
                    out.push(c);
                    i += 1;
                }
            },
            // Link: fica só o texto, limpo por dentro também.
            '[' => match parse_link(&chars, i) {
                Some((label, end)) => {
                    if depth < 4 {
                        out.push_str(&clean_inline(&label, depth + 1));
                    } else {
                        out.push_str(&label);
                    }
                    i = end;
                }
                None => {
                    out.push(c);
                    i += 1;
                }
            },
            // Código inline: some as crases, fica o conteúdo literal.
            '`' => {
                let run = count_run(&chars, i, '`');
                match find_run(&chars, i + run, '`', run) {
                    Some(close) => {
                        out.extend(&chars[i + run..close]);
                        i = close + run;
                    }
                    None => i += run,
                }
            }
            // Ênfase/tachado: **, __, ~~, *…*. `_` sozinho fica, para
            // não quebrar nomes como `latest_json` no texto.
            '*' | '_' | '~' => {
                let double = chars.get(i + 1) == Some(&c);
                let marker_len = if double { 2 } else { 1 };
                let applicable = double || c == '*';
                let close = applicable.then(|| find_marker(&chars, i + marker_len, c, marker_len));
                match close.flatten() {
                    Some(close) if close > i + marker_len => {
                        let inner: String = chars[i + marker_len..close].iter().collect();
                        // `2 * 3 * 4` não é itálico: ênfase de verdade
                        // não começa nem termina com espaço.
                        if marker_len == 1 && (inner.starts_with(' ') || inner.ends_with(' ')) {
                            out.push(c);
                            i += 1;
                        } else {
                            if depth < 4 {
                                out.push_str(&clean_inline(&inner, depth + 1));
                            } else {
                                out.push_str(&inner);
                            }
                            i = close + marker_len;
                        }
                    }
                    _ => {
                        out.push(c);
                        i += 1;
                    }
                }
            }
            // HTML: tag some, texto fica; autolink fica a URL; `<br>`
            // vira quebra de linha.
            '<' => match chars[i..].iter().position(|ch| *ch == '>') {
                Some(offset) => {
                    let inner: String = chars[i + 1..i + offset].iter().collect();
                    let inner = inner.trim();
                    if inner.starts_with("http://")
                        || inner.starts_with("https://")
                        || inner.starts_with("mailto:")
                    {
                        out.push_str(inner);
                    } else if matches!(inner, "br" | "br/" | "br /") {
                        out.push('\n');
                    } else if inner
                        .chars()
                        .next()
                        .is_some_and(|ch| ch.is_ascii_alphabetic() || ch == '/' || ch == '!')
                    {
                        // Tag de verdade: descarta só a marcação.
                    } else {
                        out.push(c);
                        i += 1;
                        continue;
                    }
                    i += offset + 1;
                }
                None => {
                    out.push(c);
                    i += 1;
                }
            },
            '&' => match parse_entity(&chars, i) {
                Some((decoded, end)) => {
                    out.push(decoded);
                    i = end;
                }
                None => {
                    out.push(c);
                    i += 1;
                }
            },
            _ => {
                out.push(c);
                i += 1;
            }
        }
    }
    out
}

/// `[texto](url)` ou `[texto][ref]` a partir do `[`: devolve o texto e
/// o índice logo depois do fechamento. `[texto]` sozinho não é link
/// (ex.: `[GRAVAR]` nas notas fica como está).
fn parse_link(chars: &[char], start: usize) -> Option<(String, usize)> {
    let close = chars[start + 1..]
        .iter()
        .position(|c| *c == ']')
        .map(|offset| start + 1 + offset)?;
    let label: String = chars[start + 1..close].iter().collect();
    match chars.get(close + 1) {
        Some('(') => {
            // URL pode ter parênteses aninhados; conta a profundidade.
            let mut depth = 0usize;
            for (offset, ch) in chars[close + 1..].iter().enumerate() {
                match ch {
                    '(' => depth += 1,
                    ')' => {
                        depth -= 1;
                        if depth == 0 {
                            return Some((label, close + 1 + offset + 1));
                        }
                    }
                    _ => {}
                }
            }
            None
        }
        Some('[') => {
            let ref_close = chars[close + 2..]
                .iter()
                .position(|c| *c == ']')
                .map(|offset| close + 2 + offset)?;
            Some((label, ref_close + 1))
        }
        _ => None,
    }
}

fn count_run(chars: &[char], start: usize, marker: char) -> usize {
    chars[start..].iter().take_while(|c| **c == marker).count()
}

/// Próxima sequência de pelo menos `len` marcadores seguidos.
fn find_run(chars: &[char], from: usize, marker: char, len: usize) -> Option<usize> {
    (from..chars.len()).find(|&i| chars[i] == marker && count_run(chars, i, marker) >= len)
}

/// Fechamento de ênfase: para `**`, dois seguidos; para `*`, um que não
/// faça parte de um `**` de abertura/fechamento maior.
fn find_marker(chars: &[char], from: usize, marker: char, len: usize) -> Option<usize> {
    if len == 2 {
        return find_run(chars, from, marker, 2);
    }
    (from..chars.len()).find(|&i| {
        chars[i] == marker
            && chars.get(i + 1) != Some(&marker)
            && (i == 0 || chars[i - 1] != marker)
    })
}

/// Entidades HTML comuns em notas de release (`&amp;`, `&nbsp;`…).
fn parse_entity(chars: &[char], start: usize) -> Option<(char, usize)> {
    let semi = chars[start + 1..]
        .iter()
        .take(10)
        .position(|c| *c == ';')
        .map(|offset| start + 1 + offset)?;
    let name: String = chars[start + 1..semi].iter().collect();
    let decoded = match name.as_str() {
        "amp" => '&',
        "lt" => '<',
        "gt" => '>',
        "quot" => '"',
        "apos" | "#39" | "#x27" => '\'',
        "nbsp" => ' ',
        _ => return None,
    };
    Some((decoded, semi + 1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_da_release_usa_a_tag_da_versao() {
        assert_eq!(
            release_api_url("1.1.0").as_deref(),
            Some("https://api.github.com/repos/wyrdwrks/astro-a50-updater/releases/tags/v1.1.0")
        );
        // Versão já com `v` não duplica o prefixo.
        assert!(release_api_url("v1.1.0").unwrap().ends_with("/tags/v1.1.0"));
        assert!(release_api_url("1.2.0-beta.1").is_some());
        assert_eq!(
            release_page_url("1.1.0").as_deref(),
            Some("https://github.com/wyrdwrks/astro-a50-updater/releases/tag/v1.1.0")
        );
        assert!(release_page_url("v1.1.0").unwrap().ends_with("/tag/v1.1.0"));
    }

    #[test]
    fn url_recusa_versao_fora_do_formato() {
        for version in [
            "",
            " ",
            "v",
            "../latest",
            "1.0/extra",
            "1.0 0",
            "abc",
            "1..0",
        ] {
            assert_eq!(release_api_url(version), None, "versão: {version:?}");
            assert_eq!(release_page_url(version), None, "versão: {version:?}");
        }
    }

    #[test]
    fn parse_extrai_e_limpa_o_body() {
        let json = br###"{"tag_name":"v1.1.0","body":"## Novidades\n\n- **Estado** em tempo real\n- Veja [o guia](https://example.com/guia)"}"###;
        assert_eq!(
            parse_release_notes(json).as_deref(),
            Some("Novidades\n• Estado em tempo real\n• Veja o guia")
        );
    }

    #[test]
    fn parse_sem_body_util_e_none() {
        for json in [
            &br#"{}"#[..],
            br#"{"body":null}"#,
            br#"{"body":""}"#,
            br#"{"body":"   \n\n"}"#,
            br#"{"body":"![captura](https://example.com/a.png)"}"#,
            br#"nao e json"#,
            br#"{"body":42}"#,
        ] {
            assert_eq!(parse_release_notes(json), None);
        }
    }

    #[test]
    fn limpeza_de_markdown_completa() {
        let markdown = "\
# Astro A50 Updater 1.1.0\r\n\
\r\n\
## O que mudou\r\n\
\r\n\
- **Estado em tempo real**: bateria e presença do headset\r\n\
* Correção no `latest.json` e no nome `rx_radio`\r\n\
+ [x] Recuperação mais clara\r\n\
  - item aninhado com [link](https://example.com/a_(b)) e ~~texto velho~~\r\n\
\r\n\
![captura da tela](https://example.com/captura.png)\r\n\
\r\n\
> [!NOTE]\r\n\
> Reinicie o aplicativo depois de atualizar.\r\n\
\r\n\
---\r\n\
\r\n\
Detalhes em <https://github.com/wyrdwrks/astro-a50-updater> &amp; no [repositório][repo].\r\n\
\r\n\
[repo]: https://github.com/wyrdwrks/astro-a50-updater\r\n";
        assert_eq!(
            clean_markdown(markdown),
            "\
Astro A50 Updater 1.1.0
O que mudou
• Estado em tempo real: bateria e presença do headset
• Correção no latest.json e no nome rx_radio
• ☑ Recuperação mais clara
• item aninhado com link e texto velho

Nota:
Reinicie o aplicativo depois de atualizar.

Detalhes em https://github.com/wyrdwrks/astro-a50-updater & no repositório."
        );
    }

    #[test]
    fn limpeza_preserva_texto_comum() {
        // Sem marcadores de verdade, nada muda: colchetes, multiplicação
        // com espaços e snake_case continuam legíveis como escritos.
        assert_eq!(
            clean_markdown("Digite [GRAVAR] para confirmar.\n2 * 3 * 4 não é itálico.\nO campo latest_json continua."),
            "Digite [GRAVAR] para confirmar.\n2 * 3 * 4 não é itálico.\nO campo latest_json continua."
        );
        // Bullet aninhado mantém a indentação (limitada a 6 espaços).
        assert_eq!(
            clean_markdown("- pai\n  - filho\n        - neto"),
            "• pai\n  • filho\n      • neto"
        );
        assert_eq!(clean_markdown("## Título\n\n\n- item"), "Título\n• item");
        assert_eq!(clean_markdown(""), "");
        assert_eq!(clean_markdown("  \n\n\n"), "");
    }

    #[test]
    fn limpeza_de_tabela_codigo_e_html() {
        let markdown = "\
| Componente | Versão |\n\
| --- | --- |\n\
| Base | 40372.43 |\n\
\n\
```text\n\
**literal** dentro do código\n\
```\n\
\n\
Texto com <strong>HTML</strong> e quebra<br>no meio.";
        assert_eq!(
            clean_markdown(markdown),
            "\
Componente · Versão
Base · 40372.43

**literal** dentro do código

Texto com HTML e quebra
no meio."
        );
    }

    #[test]
    fn resolve_prefere_release_e_cai_para_o_latest_json() {
        let fallback = Some("Baixe o instalador (`.exe`) abaixo.");
        assert_eq!(
            resolve_notes(Some("Notas da release".into()), fallback).as_deref(),
            Some("Notas da release")
        );
        // Falha/vazio na API: fallback do latest.json, também limpo.
        assert_eq!(
            resolve_notes(None, fallback).as_deref(),
            Some("Baixe o instalador (.exe) abaixo.")
        );
        assert_eq!(
            resolve_notes(Some("  ".into()), fallback).as_deref(),
            Some("Baixe o instalador (.exe) abaixo.")
        );
        assert_eq!(resolve_notes(None, None), None);
        assert_eq!(resolve_notes(None, Some("  ")), None);
    }
}
