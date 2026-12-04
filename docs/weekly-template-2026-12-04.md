# Novo modelo padrão semanal

Base: arquivo fornecido pelo usuário em 04/12/2026. Após confirmar inicialmente preservação integral, o usuário esclareceu que o download deve ter os dados de preenchimento limpos, exceto fórmulas. Original local não alterado nem importado para qualquer semana.

Download semanal substituído por cópia limpa e pré-gerada, servida somente por server function autenticada com password gate, aprovação e perfis Planejamento/Administração. Não há arquivo estático público nem conteúdo do modelo nos assets JS do navegador. A versão com as tarefas originais não é incorporada ao repositório. O conteúdo do modelo fica somente no servidor, pré-processado, sem reconstrução a cada download.

Preservados Acompanhamento, Dados, Programação SAP e ATRE. Auxiliar StatUsuárOper. em V; Tipo de Liberação em W; LIBRA em X. Apenas campos de entrada de Acompanhamento/Programação SAP foram limpos abaixo do cabeçalho, com caches de resultados antigos removidos. Dados e ATRE mantêm as tabelas de apoio. Textos não usados foram retirados de sharedStrings para não reter descrições antigas ocultas. Fórmulas matriciais, validações, estilos, dimensões, vínculos externos, nomes e demais partes nativas foram preservados; configurações de recálculo do Excel ativadas. Referências externas das fórmulas foram mantidas por instrução do usuário, sem reparar a lógica.

SHA original: ef5a2060b21adb31a1ae5fa2d7f3598d469f13a81167f61a512ee4e9940d154a.
SHA da cópia limpa: 1686fa4af4df5ab18f138ccabd02b1229776b98573e2808482e95f7f057d5ed8.

Importação por cabeçalhos, sem depender da posição da coluna; linhas contendo somente fórmulas/auxiliares são ignoradas como tarefas. A aba ATRE não vira atividade nem campo de interface. Não houve escrita no banco ou importação da semana 50.

Verificação: leitura tipada, comparação de fórmulas e referências matriciais, tabelas de apoio e demais partes nativas antes/depois; 313 testes Node, TypeScript e build passaram. Verificado que o payload não está nos assets públicos. Tentativa de renderização pelo Artifact Tool não completou; não foi feita alteração de estilo. Não foi testado recálculo nativo no Excel, sobretudo dos vínculos externos fornecidos pelo usuário. XLSX é mantido na forma nativa para preservar esses recursos.

Alterações anteriores do RS e de atividades permanecem separadas desta publicação do modelo.
