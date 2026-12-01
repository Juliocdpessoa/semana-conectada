# Coluna de observações em Atividades

Implementação local ainda não publicada. Restrita à condição já existente isPlanning = session.roles inclui planning ou admin, independente da visualização estendida da Operação. Usa ActivityRow.observation já carregado; nenhuma consulta extra, migração, escrita, alteração de permissões ou mudança de edição/histórico.

Na tabela RPBC, coluna antes de Responsável, largura fixa de 15rem com conteúdo limitado a 14rem. Prévia limitada a duas linhas, altura máxima de 2,5rem e quebra de sequências longas. Popover acionado por botão acessível, largura limitada à viewport, texto integral com quebras preservadas e rolagem vertical em altura máxima de 16rem. Conteúdo em branco exibe travessão. Mesmo leitor limitado nos cartões móveis para os mesmos perfis.

React mantém texto escapado; sem HTML injetado, textarea ou edição em linha. O popover não modifica formulários ou dados. Não foi alterado o painel contínuo multiobra, cuja configuração de campos é distinta.

Validação: 291 testes Node e dois testes Bun de renderização passaram; TypeScript sem erros. Testes incluem campo ausente, whitespace, texto com dez mil caracteres, novas linhas e texto semelhante a script, preservado como texto escapado. diff --check passou. Build executado separadamente. Não alegar inspeção visual autenticada nem publicação a partir desses testes.
