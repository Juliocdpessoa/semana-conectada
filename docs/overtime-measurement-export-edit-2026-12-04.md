# Complementação na Exportação diária

O perfil measurement_control já tinha edição elevada de solicitações manuais, inclusive aprovadas e de terceiros da mesma obra, mas a edição das originadas de scale_change mostrava somente PT e o servidor ignorava ordem/serviço/justificativa.

Agora Medição e Controle e administradores podem completar ordem, PT, serviço e justificativa também nas horas extras de Mudança de Escala. Para elas, data, entrada/saída, lanche/transporte, solicitante, origem, vínculo à escala e decisão permanecem intactos. Outros perfis que já editavam a PT dessas solicitações continuam apenas com a PT; exclusão não foi ampliada. Solicitações manuais mantêm os campos anteriores.

Permissão e origem são determinadas no servidor, não pelo cliente. Identidade, troca obrigatória de senha, aprovação, obra e controle de versão são preservados. O guard de sessão usado em criação agora protege a edição antes do envio. Não há repetição automática de escrita, migração, edição de cadastros ou mudança de solicitações reais nesta entrega. O ator de PT e o trigger existente do seu histórico são mantidos; não foi criado histórico novo para os outros campos.

Validações mantidas: ordem opcional com exatamente 10 dígitos, PT opcional com 8 dígitos ou NA/ATRE. Testes de patches comprovam que campos da escala e da aprovação não são gravados pelo editor, mesmo enviados por cliente; testes anteriores de autorização/formatos também passaram. TypeScript aprovado e bateria Node com 330 testes aprovada antes do teste adicional de ligação UI/servidor. Ainda não publicado.
